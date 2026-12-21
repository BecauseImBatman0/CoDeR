"""Distribute native spatial VAE tiles, retaining native temporal and blend order."""
import math,time,types
import torch
import torch.distributed as dist

class ParallelVAE:
    def __init__(self,vae,exchange):
        self.vae,self.exchange=vae,exchange
        self.rank,self.world=dist.get_rank(),dist.get_world_size()
        self.timings=[]

    @torch.no_grad()
    def compute(self,request):
        vae=self.vae;x=request['tensor'];kind=request['kind'];ratio=vae.spatial_compression_ratio
        assert vae.use_tiling and x.ndim==5 and kind in ('encode','decode')
        height,width=x.shape[-2:]
        if kind=='decode':height*=ratio;width*=ratio
        ys,ylen,yover=vae._split_tiles(height,vae.tile_sample_min_height,vae.tile_sample_min_overlap_height)
        xs,xlen,xover=vae._split_tiles(width,vae.tile_sample_min_width,vae.tile_sample_min_overlap_width)
        jobs=[(y,yl,x0,xl) for y,yl in zip(ys,ylen) for x0,xl in zip(xs,xlen)]
        results=[]
        with torch.autocast('cuda',enabled=request['autocast'],dtype=getattr(torch,request['autocast_dtype'])):
            for index in range(self.rank,len(jobs),self.world):
                y,yl,x0,xl=jobs[index]
                if kind=='encode':
                    tile=x[...,y:y+yl,x0:x0+xl]
                    result=vae.quant_conv(vae.encoder(tile))
                else:
                    tile=x[...,y//ratio:(y+yl)//ratio,x0//ratio:(x0+xl)//ratio]
                    result=vae.decoder(vae.post_quant_conv(tile))
                results.append(result)
        # All native tiles have equal geometry, including canvases smaller than a tile.
        metadata=[dict(shape=list(results[0].shape),dtype=str(results[0].dtype).split('.')[-1]) if self.rank==0 else None]
        dist.broadcast_object_list(metadata,src=0)
        shape=metadata[0]['shape'];dtype=getattr(torch,metadata[0]['dtype']);slots=math.ceil(len(jobs)/self.world)
        local=torch.zeros((slots,*shape),device=x.device,dtype=dtype)
        for i,result in enumerate(results):
            assert list(result.shape)==shape
            local[i].copy_(result)
        del results
        gathered=torch.empty((self.world*slots,*shape),device=x.device,dtype=dtype)
        dist.all_gather_into_tensor(gathered,local.contiguous())
        if self.rank!=0:return None
        tiles=[gathered[(i%self.world)*slots+i//self.world] for i in range(len(jobs))]
        rows=[tiles[i:i+len(xs)] for i in range(0,len(tiles),len(xs))]
        if kind=='encode':yover=[v//ratio for v in yover];xover=[v//ratio for v in xover]
        output=vae._stitch_tiles(rows,yover,xover)
        return output

    def call(self,kind,x):
        assert self.rank==0
        started=time.monotonic()
        request=self.exchange(dict(op='vae_tiles',kind=kind,tensor=x,
            autocast=torch.is_autocast_enabled('cuda'),autocast_dtype=str(torch.get_autocast_dtype('cuda')).split('.')[-1]))
        result=self.compute(request)
        torch.cuda.synchronize()
        self.timings.append(dict(kind=kind,input_shape=list(x.shape),seconds=time.monotonic()-started,world=self.world,autocast=request['autocast']))
        return result

    def install(self):
        assert self.rank==0
        self.original_encode=self.vae._encode_clip;self.original_decode=self.vae._decode_clip
        self.vae._encode_clip=types.MethodType(lambda vae,x:self.call('encode',x),self.vae)
        self.vae._decode_clip=types.MethodType(lambda vae,z:self.call('decode',z),self.vae)

    def uninstall(self):
        self.vae._encode_clip=self.original_encode;self.vae._decode_clip=self.original_decode

    @torch.no_grad()
    def startup_check(self):
        """Real-weight equality check on the actual deployment, including idle ranks."""
        assert self.rank==0
        device=next(self.vae.parameters()).device
        x=torch.linspace(-1,1,3*128*128,device=device).reshape(1,3,1,128,128)
        expected=self.original_encode(x);actual=self.vae._encode_clip(x)
        torch.testing.assert_close(actual,expected,atol=0,rtol=0)
        z=torch.zeros(1,24,7,8,8,device=device)
        with torch.autocast('cuda',dtype=torch.float16):
            expected=self.original_decode(z);actual=self.vae._decode_clip(z)
        torch.testing.assert_close(actual,expected,atol=0,rtol=0)
        return dict(passed=True,world=self.world,idle_ranks_checked=True,encode_exact=True,decode_exact=True,
                    resident_weight_bytes=sum(p.numel()*p.element_size() for p in self.vae.parameters()))

def load_vae(root,device):
    from videox_fun.models import AutoencoderKLMiniMaxH3
    vae=AutoencoderKLMiniMaxH3.from_pretrained(root,subfolder='vae',low_cpu_mem_usage=True)
    return vae.eval().requires_grad_(False).to(device)
