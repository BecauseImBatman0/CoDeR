"""Rank-zero native sampler, collective FSDP/SP transformer calls on every rank."""
import torch
import torch.distributed as dist
from hybrid import MiniMaxH3RefDepthTransformer

def exchange(value=None):
    tensors=[]
    def pack(x):
        if isinstance(x,torch.Tensor):
            i=len(tensors);tensors.append(x.contiguous().to(torch.cuda.current_device()))
            return {'__tensor__':i,'shape':list(x.shape),'dtype':str(x.dtype).split('.')[-1]}
        if isinstance(x,dict):return {k:pack(v) for k,v in x.items()}
        if isinstance(x,(list,tuple)):return {'__sequence__':[pack(v) for v in x],'tuple':isinstance(x,tuple)}
        assert x is None or isinstance(x,(str,int,float,bool)),type(x)
        return x
    metadata=[pack(value) if dist.get_rank()==0 else None]
    dist.broadcast_object_list(metadata,src=0)
    def unpack(x):
        if isinstance(x,dict) and '__tensor__' in x:
            t=tensors[x['__tensor__']] if dist.get_rank()==0 else torch.empty(x['shape'],dtype=getattr(torch,x['dtype']),device='cuda')
            dist.broadcast(t,src=0);return t
        if isinstance(x,dict) and '__sequence__' in x:
            seq=[unpack(v) for v in x['__sequence__']];return tuple(seq) if x['tuple'] else seq
        if isinstance(x,dict):return {k:unpack(v) for k,v in x.items()}
        return x
    return unpack(metadata[0])

class CollectiveTransformer(MiniMaxH3RefDepthTransformer):
    def __init__(self,model):
        torch.nn.Module.__init__(self)
        self.register_to_config(**dict(model.config))
        self.register_buffer('_device_anchor',torch.empty(0,device='cuda'),persistent=False)
        from types import SimpleNamespace
        self.control_proj_in=SimpleNamespace(in_features=model.control_proj_in.in_features)
        object.__setattr__(self,'_collective_model',model)
    @property
    def dtype(self):return self._collective_model.dtype
    @property
    def device(self):return self._device_anchor.device
    def forward(self,*args,**kwargs):
        assert not args
        request=exchange(dict(op='forward',kwargs=kwargs))
        return self._collective_model(**request['kwargs'])

def serve(model,vae_tiles=None):
    while True:
        request=exchange()
        if request['op']=='done':return
        if request['op']=='failed':raise RuntimeError(request['error'])
        if request['op']=='vae_tiles':
            assert vae_tiles is not None,'Distributed VAE was not initialized on this rank'
            vae_tiles.compute(request);continue
        assert request['op']=='forward'
        with torch.no_grad():model(**request['kwargs'])
