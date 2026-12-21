"""Lossless near-bright inverse depth from the matching captured physical Z buffers."""
import gzip,hashlib,json,subprocess
from pathlib import Path
import numpy as np
from concurrent.futures import ThreadPoolExecutor
PACK=np.array([255/256,255/256**2,255/256**3,1/256**3],np.float64)/255

def sha(p):
 with Path(p).open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def prepare(render,out,clips):
    render=Path(render);out=Path(out);out.mkdir(parents=True,exist_ok=True)
    cap=render/'capture';meta=json.loads((cap/'capture.json').read_text());records={r['frame']:r for r in meta['records']};h,w=meta['height'],meta['width'];results=[]
    for clip in clips:
        target=out/clip['id'];target.mkdir(exist_ok=True);path=target/'depth.mkv'
        assert not path.exists(),'Use a fresh input directory'
        def read(i):
            global_i=clip['start']+i;name=f'frames/{global_i:04d}.gbuffer.bin.gz';raw=(cap/name).read_bytes();assert hashlib.sha256(raw).hexdigest()==meta['files'][name]['sha256']
            a=np.frombuffer(gzip.decompress(raw),np.uint8).reshape(5,h,w,4)[:,::-1]
            valid=np.any(a[0,:,:,:3]!=0,axis=-1)
            z=(a[4]@PACK*records[global_i]['camera']['far']).astype(np.float32);z[~valid]=np.nan
            return z
        with ThreadPoolExecutor(max_workers=4) as ex:z=np.stack(list(ex.map(read,range(124))))
        samples=z[:,::4,::4];low,high=map(float,np.percentile(samples[np.isfinite(samples)],[1,99]));assert 0<low<high
        command=['ffmpeg','-hide_banner','-loglevel','error','-f','rawvideo','-pix_fmt','rgb24','-s',f'{w}x{h}','-r','24','-i','pipe:0','-an','-c:v','ffv1','-level','3','-pix_fmt','bgr0','-threads','4',str(path)]
        process=subprocess.Popen(command,stdin=subprocess.PIPE)
        for plane in z:
            valid=np.isfinite(plane);metric=np.clip(np.nan_to_num(plane,nan=high),low,high)
            values=(1/metric-1/high)/(1/low-1/high);values[~valid]=0
            rgb=np.repeat(np.rint(np.clip(values,0,1)*255).astype(np.uint8)[...,None],3,axis=-1)
            process.stdin.write(rgb.tobytes())
        process.stdin.close();assert process.wait()==0
        subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-i',str(path),'-c:v','libx264','-crf','18','-pix_fmt','yuv420p','-threads','4',str(target/'depth.mp4')],check=True)
        probe=json.loads(subprocess.check_output(['ffprobe','-v','error','-count_frames','-select_streams','v:0','-show_entries','stream=width,height,r_frame_rate,nb_read_frames','-of','json',str(path)]))['streams'][0]
        assert int(probe['nb_read_frames'])==124 and probe['width']==w and probe['height']==h and probe['r_frame_rate']=='24/1'
        result=dict(clip_id=clip['id'],start=clip['start'],depth=str(path),sha256=sha(path),metric='positive camera-space Z; captured packed depth multiplied by actual camera far',mapping='clip-wide 1st/99th percentile on 4-pixel lattice; inverse depth; near bright/far dark; background black',range_meters=[low,high],frames=124,width=w,height=h,fps=24,probe=probe,capture_sha256=sha(cap/'capture.json'),source_raster_sha256={str(clip['start']+i):meta['files'][f"frames/{clip['start']+i:04d}.gbuffer.bin.gz"]['sha256'] for i in range(124)})
        (target/'depth.json').write_text(json.dumps(result,indent=2)+'\n');results.append(result);print(clip['id'],low,high,flush=True)
    return results
if __name__=='__main__':
    import argparse
    p=argparse.ArgumentParser();p.add_argument('--source-spec',required=True);p.add_argument('--out',required=True);a=p.parse_args();spec=json.loads(Path(a.source_spec).read_text());prepare(spec['render'],a.out,spec['clips'])
