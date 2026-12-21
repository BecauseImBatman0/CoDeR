#!/usr/bin/env python3
"""Prepare memory from explicitly supplied H3 outputs, or assemble a trajectory video.
Does not submit inference jobs. All frame numbers are zero based.
"""
import argparse,hashlib,importlib.util,json,subprocess
from pathlib import Path
import cv2
import numpy as np
cv2.setNumThreads(1)
def read(p):return json.loads(Path(p).read_text())
def write(p,obj):Path(p).write_text(json.dumps(obj,ensure_ascii=False,indent=2)+'\n')
def sha(p):
 h=hashlib.sha256()
 with Path(p).open('rb') as f:
  for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
 return h.hexdigest()
def video(path,expected):
 r=cv2.VideoCapture(str(path))
 if not r.isOpened():raise ValueError('Cannot open '+str(path))
 info=json.loads(subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0','-count_frames','-show_entries','stream=nb_read_frames','-of','json',str(path)]))['streams'][0]
 if (int(r.get(3)),int(r.get(4)),int(info['nb_read_frames']))!=(1280,704,expected) or abs(r.get(5)-24)>.001:
  r.release();raise ValueError('Video must have 1280×704, 24 fps, '+str(expected)+' frames: '+str(path))
 return r
def frame(reader,index):
 reader.set(cv2.CAP_PROP_POS_FRAMES,index);ok,bgr=reader.read()
 if not ok:raise ValueError('Missing frame '+str(index))
 return cv2.cvtColor(bgr,cv2.COLOR_BGR2RGB)
def writer(path,gray=False,preview=False):
 cmd=['ffmpeg','-v','error','-n','-f','rawvideo','-pix_fmt','gray' if gray else 'rgb24','-s','1280x704','-r','24','-i','pipe:0','-an']
 cmd+=['-c:v','libx264','-preset','fast','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart'] if preview else ['-c:v','ffv1','-level','3','-pix_fmt','gray' if gray else 'bgr0']
 return subprocess.Popen(cmd+['-threads','2',str(path)],stdin=subprocess.PIPE)
def finish(w):
 w.stdin.close()
 if w.wait()!=0:raise RuntimeError('FFmpeg failed')
def projector(run):
 p=run/'source/experiments/reprojection-local/control/ego_reprojection.py'
 spec=importlib.util.spec_from_file_location('frozen_projector',p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m

def reproject(a,run,bundle,clips):
 if not 1<=len(a.source)<=16:raise ValueError('Use 1–16 explicitly selected source frames')
 target=clips[a.target];out=Path(a.out).resolve();out.mkdir(parents=True,exist_ok=False);(out/'provenance').mkdir();(out/'sources').mkdir()
 module=projector(run);cap=module.Capture(run/'capture',verify_hashes=True);observations=[];manifest=[];readers={};selected=set()
 try:
  for item in a.source:
   key,filename=item.split('=',1);clip_id,local=key.rsplit(':',1);local=int(local);clip=clips[clip_id]
   if not 0<=local<clip['validFrames']:raise ValueError('Source must be a real, unpadded clip frame')
   index=clip['frameIndices'][local]
   if index in selected:raise ValueError('Select each global geometry frame only once')
   selected.add(index);path=Path(filename).resolve()
   if path not in readers:readers[path]=video(path,124)
   rgb=frame(readers[path],local);observations.append(module.source_observation(cap,index,rgb));cv2.imwrite(str(out/'sources'/f'{index:06d}.png'),cv2.cvtColor(rgb,cv2.COLOR_RGB2BGR))
   manifest.append({'clip':clip_id,'clipFrame':local,'geometryFrame':index,'video':str(path),'sha256':sha(path)})
  white=video(run/'white.mkv',bundle['frames']);memory=writer(out/'memory.mkv');coverage=writer(out/'coverage.mkv',gray=True);stats=[];last=None
  try:
   for j,index in enumerate(target['frameIndices']):
    if last is None or last[0]!=index:
     rgb,known,provenance=module.project_frame(cap,index,observations,frame(white,index));last=(index,rgb,known,provenance)
     np.savez_compressed(out/'provenance'/f'{index:06d}.npz',**provenance)
    _,rgb,known,_=last;memory.stdin.write(rgb.tobytes());coverage.stdin.write((known.astype(np.uint8)*255).tobytes());stats.append(float(known.mean()));print(f'{j+1}/124 coverage={stats[-1]:.4f}',flush=True)
  finally:white.release();finish(memory);finish(coverage)
  request={**target,'inputs':{'white':str(run/target['inputs']['white']),'memory':str(out/'memory.mkv'),'coverage':str(out/'coverage.mkv')},'sources':manifest,'coverageFraction':stats,'memoryState':'reprojected explicit generated source frames','inferenceSubmitted':False}
  write(out/'request.json',request);write(out/'complete.json',{'passed':True,'frames':124,'files':{n:sha(out/n) for n in ['memory.mkv','coverage.mkv','request.json']}})
 finally:
  for r in readers.values():r.release()

def assemble(a,run,bundle,clips):
 supplied=dict(x.split('=',1) for x in a.video)
 if set(supplied)!=set(clips):raise ValueError('Supply exactly one generated video for every clip')
 out=Path(a.out).resolve()
 if out.exists():raise FileExistsError(out)
 out.parent.mkdir(parents=True,exist_ok=True);sink=writer(out,preview=True);count=0;sources=[]
 try:
  for clip in bundle['clips']:
   path=Path(supplied[clip['id']]).resolve();r=video(path,124)
   try:
    for i in range(clip['overlapPrevious'],clip['validFrames']):sink.stdin.write(frame(r,i).tobytes());count+=1
   finally:r.release()
   sources.append({'clip':clip['id'],'video':str(path),'sha256':sha(path)})
 finally:finish(sink)
 if count!=bundle['frames']:raise ValueError('Trajectory frame count mismatch')
 write(out.with_suffix(out.suffix+'.json'),{'frames':count,'fps':24,'sourceRecording':bundle['id'],'sources':sources,'sha256':sha(out),'audio':False})

if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--run',required=True);subs=p.add_subparsers(dest='command',required=True)
 r=subs.add_parser('reproject');r.add_argument('--source',action='append',required=True,help='clip-0000:123=/path/to/H3-video.mp4');r.add_argument('--target',required=True);r.add_argument('--out',required=True)
 s=subs.add_parser('assemble');s.add_argument('--video',action='append',required=True,help='clip-0000=/path/to/H3-video.mp4');s.add_argument('--out',required=True)
 a=p.parse_args();run=Path(a.run).resolve();bundle=read(run/'bundle.json');clips={c['id']:c for c in bundle['clips']};globals()[a.command](a,run,bundle,clips)
