"""Deformation-aware surface-address reprojection. Independent of the legacy 124-frame queue.

Canonical address = (world, part, persistent triangle, barycentric weights).
Only explicitly selected source images provide appearance. No optical flow, hole filling,
or geometry modification. Unknown pixels retain the decoded original white frame.
"""
import os
os.environ.setdefault('OPENBLAS_NUM_THREADS','1')
os.environ.setdefault('OMP_NUM_THREADS','1')
import argparse,gzip,hashlib,json,subprocess
from pathlib import Path
import cv2
import numpy as np
cv2.setNumThreads(1)
PACK_WEIGHTS=np.array([255/256,255/256**2,255/256**3,1/256**3],np.float64)/255

def sha(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def write_json(path,value):Path(path).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n')

class Capture:
 def __init__(self,directory,verify_hashes=False):
  self.root=Path(directory).resolve();self.meta=json.loads((self.root/'capture.json').read_text());self.geo=json.loads((self.root/'geometry.json').read_text())
  assert sha(self.root/'geometry.json')==self.meta['geometrySha256']
  self.width=self.meta['width'];self.height=self.meta['height'];self.records={r['frame']:r for r in self.meta['records']};self.parts=self.geo['parts'];self.geometries=self.geo['geometries'];self.n=self.geo['triangleCount']
  self.owner=np.zeros(self.n+1,np.int32);self.semantic=np.zeros(self.n+1,np.uint8);self.rest=np.zeros((self.n+1,3,3),np.float32)
  for p in self.parts:
   sl=slice(p['firstTriangle'],p['firstTriangle']+p['triangleCount']);self.owner[sl]=p['id'];self.semantic[sl]=p['semantic'];g=self.geometries[p['geometry']];self.rest[sl]=np.asarray(g['positions'],np.float32).reshape(-1,3)[np.asarray(g['indices']).reshape(-1,3)]
  self.appearance_groups=np.arange(len(self.parts)+1,dtype=np.int32);skin_groups={}
  for part in self.parts:
   if part['semantic'] in [2,3]:
    side='right' if 'right' in part['key'] else 'left' if 'left' in part['key'] else None
    if side:
     skin_groups.setdefault(side,part['id']);self.appearance_groups[part['id']]=skin_groups[side]
  if verify_hashes:
   for path,entry in self.meta['files'].items():assert sha(self.root/path)==entry['sha256'],path
  self.source=(self.root/self.meta['source']['directory']).resolve()
  assert sha(self.source/'trajectory.json')==self.meta['source']['trajectorySha256']
 def frame(self,index):
  if index not in self.records:raise ValueError(f'Frame {index} was not captured')
  a=np.frombuffer(gzip.decompress((self.root/'frames'/f'{index:04d}.gbuffer.bin.gz').read_bytes()),np.uint8).reshape(5,self.height,self.width,4)[:,::-1]
  ids=(a[0,:,:,0].astype(np.uint32)<<16)|(a[0,:,:,1].astype(np.uint32)<<8)|a[0,:,:,2].astype(np.uint32);assert ids.max()<=self.n
  u=np.ascontiguousarray(a[1]).view('<f4').reshape(self.height,self.width);v=np.ascontiguousarray(a[2]).view('<f4').reshape(self.height,self.width)
  z=(a[4]@PACK_WEIGHTS*self.records[index]['camera']['far']).astype(np.float32);z[ids==0]=0
  raster_bary=np.stack([u,v,1-u-v],-1)
  # Large clipped triangles in software rasterizers can interpolate varyings at
  # a slightly displaced pixel. Recover the exact surface address from the
  # recorded triangle and pixel-centre ray, without changing raster depth or IDs.
  tri,_=self.triangles(index);view,k=self.camera(index);tri=tri.astype(np.float64)@view[:3,:3].T+view[:3,3]
  bary=np.zeros_like(raster_bary);valid=np.zeros(ids.shape,bool);pixels=np.flatnonzero(ids)
  for start in range(0,len(pixels),65536):
   p=pixels[start:start+65536];yy,xx=np.divmod(p,self.width);t=tri[ids.ravel()[p]];e0=t[:,1]-t[:,0];e1=t[:,2]-t[:,0];n=np.cross(e0,e1);r=np.stack([(xx+.5-k['cx'])/k['fx'],-(yy+.5-k['cy'])/k['fy'],-np.ones(len(p))],1)
   denominator=np.einsum('ni,ni->n',n,r);zz=np.divide(np.einsum('ni,ni->n',n,t[:,0]),denominator,out=np.zeros(len(p)),where=abs(denominator)>1e-20);d=r*zz[:,None]-t[:,0]
   d00=np.einsum('ni,ni->n',e0,e0);d01=np.einsum('ni,ni->n',e0,e1);d11=np.einsum('ni,ni->n',e1,e1);d20=np.einsum('ni,ni->n',d,e0);d21=np.einsum('ni,ni->n',d,e1);den=d00*d11-d01*d01
   b1=np.divide(d11*d20-d01*d21,den,out=np.zeros(len(p)),where=abs(den)>1e-25);b2=np.divide(d00*d21-d01*d20,den,out=np.zeros(len(p)),where=abs(den)>1e-25);b=np.stack([1-b1-b2,b1,b2],1)
   delta=abs(n[:,0])/k['fx']+abs(n[:,1])/k['fy'];num=np.einsum('ni,ni->n',n,t[:,0]);za=num/(denominator+delta+1e-30);zb=num/(denominator-delta+1e-30);lo=np.minimum(za,zb);hi=np.maximum(za,zb)
   ok=(b.min(1)>=-1e-7)&(b.max(1)<=1+1e-7)&(zz>k['near'])&(zz<k['far'])&(z.ravel()[p]>=lo-.002)&(z.ravel()[p]<=hi+.002)&(abs(den)>1e-25)
   bary.reshape(-1,3)[p]=b;valid.ravel()[p]=ok
  return {'ids':ids,'bary':bary,'raster_bary':raster_bary,'valid':valid,'depth':z,'normal':a[3,:,:,:3].astype(np.float32)/127.5-1,'semantic':a[3,:,:,3],'entity':self.owner[ids]}
 def state(self,index):return np.frombuffer(gzip.decompress((self.root/'frames'/f'{index:04d}.state.bin.gz').read_bytes()),'<f4')
 def triangles(self,index):
  a=self.state(index);assert len(a)==self.geo['stateFloats'];out=np.zeros((self.n+1,3,3),np.float32);visible=np.zeros(self.n+1,bool)
  for p in self.parts:
   i=p['id']-1;matrix=a[i*17:i*17+16].reshape(4,4,order='F');enabled=bool(a[i*17+16]);g=self.geometries[p['geometry']]
   if g['dynamic']:
    start=self.geo['dynamicBase']+g['stateOffset'];pos=a[start:start+len(g['positions'])].reshape(-1,3)[np.asarray(g['indices']).reshape(-1,3)]
   else:pos=self.rest[p['firstTriangle']:p['firstTriangle']+p['triangleCount']]
   sl=slice(p['firstTriangle'],p['firstTriangle']+p['triangleCount']);out[sl]=pos@matrix[:3,:3].T+matrix[:3,3];visible[sl]=enabled
  return out,visible
 def camera(self,index):
  c=self.records[index]['camera'];return np.asarray(c['view'],np.float64).reshape(4,4,order='F'),c['intrinsics']

def diagnostic_rgb(capture,frame):
 """Explicit synthetic appearance: continuous rest-coordinate checker, never H3 output."""
 ids=frame['ids'];pos=np.einsum('...ij,...i->...j',capture.rest[ids],frame['bary']);sem=capture.semantic[ids]
 palette=np.array([[232,232,232],[132,169,191],[213,153,115],[190,133,109],[60,123,177],[86,150,108],[177,160,125],[150,122,172],[100,149,167]],np.float32)
 frequency=np.where((sem==2)|(sem==3),90.,np.where(sem>=4,25.,2.5))
 wave=(np.sin(pos[:,:,0]*frequency)*np.sin(pos[:,:,1]*frequency)*np.sin(pos[:,:,2]*frequency))
 rgb=np.clip(palette[sem]+wave[:,:,None]*30,0,255).astype(np.uint8);rgb[ids==0]=232;return rgb

def source_observation(cap,index,rgb):
 f=cap.frame(index);tri,visible=cap.triangles(index);view,intr=cap.camera(index)
 camtri=tri@view[:3,:3].T+view[:3,3];norm=np.cross(camtri[:,1]-camtri[:,0],camtri[:,2]-camtri[:,0]);norm/=np.maximum(np.linalg.norm(norm,axis=1,keepdims=True),1e-15)
 # Visibility boundaries are physical part silhouettes, not every triangulation edge.
 ent=cap.appearance_groups[f['entity']];edge=np.zeros(ent.shape,bool);edge[0,:]=edge[-1,:]=True;edge[:,0]=edge[:,-1]=True;edge[1:]|=ent[1:]!=ent[:-1];edge[:-1]|=ent[:-1]!=ent[1:];edge[:,1:]|=ent[:,1:]!=ent[:,:-1];edge[:,:-1]|=ent[:,:-1]!=ent[:,1:]
 distance=cv2.distanceTransform((~edge&(ent>0)).astype(np.uint8),cv2.DIST_L2,5)
 counts=np.bincount(np.where(f['valid'],ent,0).ravel(),minlength=len(cap.parts)+1)[cap.appearance_groups]
 return {'index':index,'frame':f,'triangles':camtri.astype(np.float32),'normals':norm.astype(np.float32),'visible':visible,'intr':intr,'rgb':rgb,'distance':distance,'partCoverage':counts}

def sample_observation(source,ids,bary,*,feather_pixels=12.):
 """Strict nearest-owner + per-tap triangle and metric-depth gate; normalized valid taps."""
 tr=source['triangles'][ids];cp=np.einsum('nij,ni->nj',tr,bary);normal=source['normals'][ids];z=-cp[:,2];intr=source['intr'];h,w=source['frame']['ids'].shape
 safe=np.maximum(z,1e-12);x=intr['fx']*cp[:,0]/safe+intr['cx']-.5;y=-intr['fy']*cp[:,1]/safe+intr['cy']-.5
 cosine=np.abs(np.einsum('ni,ni->n',normal,-cp))/np.maximum(np.linalg.norm(cp,axis=1),1e-12)
 xx=np.floor(np.clip(x,-1e6,1e6)).astype(np.int32);yy=np.floor(np.clip(y,-1e6,1e6)).astype(np.int32);dx=x-xx;dy=y-yy
 tx=xx[:,None]+[0,1,0,1];ty=yy[:,None]+[0,0,1,1];sx=np.clip(tx,0,w-1);sy=np.clip(ty,0,h-1)
 weights=np.stack([(1-dx)*(1-dy),dx*(1-dy),(1-dx)*dy,dx*dy],axis=1)
 rays=np.stack([(tx+.5-intr['cx'])/intr['fx'],-(ty+.5-intr['cy'])/intr['fy'],-np.ones_like(tx)],axis=2)
 denominator=np.einsum('ni,nki->nk',normal,rays);numerator=np.einsum('ni,ni->n',normal,cp)
 predicted=np.divide(numerator[:,None],denominator,out=np.full(denominator.shape,np.nan),where=np.abs(denominator)>1e-12)
 # Exact triangle-plane depth interval over a one-pixel raster neighbourhood,
 # plus 2 mm numeric tolerance (same software-raster convention as RGBD capture).
 delta=abs(normal[:,0])/intr['fx']+abs(normal[:,1])/intr['fy'];za=numerator[:,None]/(denominator+delta[:,None]+1e-30);zb=numerator[:,None]/(denominator-delta[:,None]+1e-30)
 lo=np.minimum(za,zb);hi=np.maximum(za,zb);observed=source['frame']['depth'][sy,sx]
 valid=(tx>=0)&(tx<w)&(ty>=0)&(ty<h)&source['frame']['valid'][sy,sx]&(source['frame']['ids'][sy,sx]==ids[:,None])&(observed>=lo-.002)&(observed<=hi+.002)
 valid&=(predicted>intr['near'])&(predicted<intr['far'])
 nearest=(dx>=.5).astype(np.int32)+2*(dy>=.5).astype(np.int32)
 supported=valid[np.arange(len(ids)),nearest]&(z>intr['near'])&(z<intr['far'])&(cosine>.075)&source['visible'][ids]
 weights*=valid;total=weights.sum(1);supported&=total>1e-10;weights/=np.maximum(total[:,None],1e-15);weights[~supported]=0
 color=np.einsum('nk,nkc->nc',weights,source['rgb'][sy,sx].astype(np.float32))
 distance=np.einsum('nk,nk->n',weights,source['distance'][sy,sx]);a=np.clip(distance/max(feather_pixels,1e-6),0,1);opacity=a*a*(3-2*a);opacity[~supported]=0
 tapmask=np.sum(valid.astype(np.uint8)*np.array([1,2,4,8],np.uint8),axis=1).astype(np.uint8);tapmask[~supported]=0
 return {'valid':supported,'color':color,'opacity':opacity,'tapmask':tapmask,'xy':np.stack([x,y],1).astype(np.float32),'tapWeights':weights.astype(np.float32)}

def project_frame(cap,target,sources,white,chunk=65536,target_frame=None):
 f=target_frame if target_frame is not None else cap.frame(target);flat=f['ids'].ravel();active=np.flatnonzero((flat>0)&f['valid'].ravel());result=white.reshape(-1,3).copy();k=len(sources);n=len(flat)
 coverage=np.zeros(n,bool);source_frames=np.full((n,k),-1,np.int32);contributions=np.zeros((n,k),np.float32);tap_masks=np.zeros((n,k),np.uint8)
 # Coherent, geometry-only reference ranking per stable physical part, with chronological ties.
 rankings=np.argsort(-np.stack([s['partCoverage'] for s in sources],axis=1),axis=1,kind='stable')
 for start in range(0,len(active),chunk):
  pixels=active[start:start+chunk];ids=flat[pixels];bary=f['bary'].reshape(-1,3)[pixels];owner=cap.owner[ids]
  obs=[sample_observation(s,ids,bary) for s in sources];valid=np.stack([o['valid'] for o in obs],1);opacity=np.stack([o['opacity'] for o in obs],1);color=np.stack([o['color'] for o in obs],1);order=rankings[owner]
  residual=np.ones(len(pixels),np.float32);weights=np.zeros_like(opacity);first=np.full(len(pixels),-1,np.int32)
  rows=np.arange(len(pixels))
  for rank in range(k):
   col=order[:,rank];ok=valid[rows,col];first[(first<0)&ok]=col[(first<0)&ok];a=opacity[rows,col]*ok;weights[rows,col]+=residual*a;residual*=1-a
  known=first>=0;weights[rows[known],first[known]]+=residual[known]
  # Single-source pixels remain exactly single-source, including the boundary band.
  total=weights.sum(1);weights/=np.maximum(total[:,None],1e-15);rgb=np.clip(np.rint(np.einsum('nk,nkc->nc',weights,color)),0,255).astype(np.uint8)
  result[pixels[known]]=rgb[known];coverage[pixels]=known
  for j,s in enumerate(sources):
   used=weights[:,j]>0;source_frames[pixels[used],j]=s['index'];contributions[pixels,j]=weights[:,j];tap_masks[pixels[used],j]=obs[j]['tapmask'][used]
 return result.reshape(white.shape),coverage.reshape(f['ids'].shape),{'source_frames':source_frames.reshape(cap.height,cap.width,k),'weights':contributions.reshape(cap.height,cap.width,k),'tap_masks':tap_masks.reshape(cap.height,cap.width,k)}

def video_writer(path,width,height,fps,gray=False):
 return subprocess.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','gray' if gray else 'rgb24','-s',f'{width}x{height}','-r',str(fps),'-i','pipe:0','-an','-c:v','libx264','-threads','2','-preset','fast','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart',str(path)],stdin=subprocess.PIPE)

def run(capture_dir,out_dir,observations,source_video=None,source_images=None,diagnostic=False,frame_map=None,prepare_only=False):
 cap=Capture(capture_dir);out=Path(out_dir);out.mkdir(parents=True,exist_ok=False);(out/'frames').mkdir();(out/'coverage').mkdir();(out/'provenance').mkdir();(out/'sources').mkdir()
 import fcntl
 lockstream=(out/'completion.lock').open('a');fcntl.flock(lockstream,fcntl.LOCK_EX|fcntl.LOCK_NB)
 selected=sorted(set(observations));assert selected and len(selected)<=16 and all(i in cap.records for i in selected)
 if sum([source_video is not None,source_images is not None,diagnostic])!=1:raise ValueError('Exactly one appearance source required')
 if frame_map is not None:assert all(isinstance(frame_map[str(i)],int) and not isinstance(frame_map[str(i)],bool) for i in selected),'Frame mapping must contain integer indices'
 mapping={i:i for i in selected} if frame_map is None else {i:frame_map[str(i)] for i in selected}
 assert all(i>=0 for i in mapping.values()),'Negative appearance frame index'
 images={};source_manifest=[]
 if source_video:
  reader=cv2.VideoCapture(str(source_video));assert reader.isOpened();assert int(reader.get(cv2.CAP_PROP_FRAME_WIDTH))==cap.width and int(reader.get(cv2.CAP_PROP_FRAME_HEIGHT))==cap.height,'Explicit spatial alignment required'
  if frame_map is None:assert int(reader.get(cv2.CAP_PROP_FRAME_COUNT))==cap.meta['sourceFrameCount'] and abs(reader.get(cv2.CAP_PROP_FPS)-cap.meta['fps'])<1e-6,'Provide explicit frame map for retimed videos'
  for i in selected:
   reader.set(cv2.CAP_PROP_POS_FRAMES,mapping[i]);ok,bgr=reader.read();assert ok;images[i]=cv2.cvtColor(bgr,cv2.COLOR_BGR2RGB)
  reader.release()
 elif source_images:
  for i in selected:
   p=Path(source_images)/f'{mapping[i]:04d}.png';im=cv2.imread(str(p));assert im is not None;images[i]=cv2.cvtColor(im,cv2.COLOR_BGR2RGB)
 else:
  for i in selected:images[i]=diagnostic_rgb(cap,cap.frame(i))
 sources=[]
 for i in selected:
  assert images[i].shape==(cap.height,cap.width,3);p=out/'sources'/f'{i:04d}.png';cv2.imwrite(str(p),cv2.cvtColor(images[i],cv2.COLOR_RGB2BGR));source_manifest.append({'geometryFrame':i,'appearanceFrame':mapping[i],'seconds':cap.records[i]['seconds'],'sha256':sha(p)});sources.append(source_observation(cap,i,images[i]))
 plan={'schema':'smplh-ego-world.surface-reprojection.v1','capture':str(cap.root),'captureSha256':sha(cap.root/'capture.json'),'geometrySha256':cap.meta['geometrySha256'],'appearance':'synthetic canonical-coordinate diagnostic; NOT generated video' if diagnostic else 'supplied source appearance','sourceVideo':str(source_video) if source_video else None,'sourceVideoSha256':sha(source_video) if source_video else None,'observations':source_manifest,'selectedFrames':selected,'mode':'within-clip surface reconstruction; sources may include future frames','causal':False,'algorithm':'persistent-triangle-barycentric-deformation-part-reference-boundary-feather-v1','featherSourcePixels':12,'depthGate':{'rasterNeighborhoodRadiusPixels':1,'numericToleranceMeters':.002,'sameTriangleRequiredForEveryTap':True},'surfaceAddress':'exact pixel-centre ray / current triangle; raw GPU barycentrics retained as diagnostics','unobserved':'exact decoded original white RGB in lossless frames; lossy MP4 is preview only','generatedAlignment':'not-applicable synthetic' if diagnostic else 'unassessed; geometry validation does not validate generated content','implementationSha256':sha(__file__)};write_json(out/'plan.json',plan)
 (out/'ego_reprojection.py').write_bytes(Path(__file__).read_bytes())
 np.savez_compressed(out/'reference-order.npz',part_ids=np.arange(len(cap.parts)+1),source_frames=np.array(selected),order=np.argsort(-np.stack([s['partCoverage'] for s in sources],1),axis=1,kind='stable'))
 if prepare_only:
  print(json.dumps({'prepared':str(out),'observations':selected}),flush=True);return
 video=cv2.VideoCapture(str(cap.source/'white.mp4'));assert video.isOpened();movie=video_writer(out/'reprojected.mp4',cap.width,cap.height,cap.meta['fps']);maskvideo=video_writer(out/'coverage.mp4',cap.width,cap.height,cap.meta['fps'],True);reports=[]
 try:
  previous=-2
  for index in sorted(cap.records):
   if index!=previous+1:video.set(cv2.CAP_PROP_POS_FRAMES,index)
   ok,bgr=video.read();assert ok;white=cv2.cvtColor(bgr,cv2.COLOR_BGR2RGB);previous=index
   target_frame=next((s['frame'] for s in sources if s['index']==index),None)
   if target_frame is None:target_frame=cap.frame(index)
   rgb,coverage,provenance=project_frame(cap,index,sources,white,target_frame=target_frame)
   assert np.array_equal(rgb[~coverage],white[~coverage]);weights=provenance['weights'];assert np.max(np.abs(weights.sum(2)[coverage]-1),initial=0)<1e-5;assert np.all(weights[~coverage]==0)
   cv2.imwrite(str(out/'frames'/f'{index:04d}.png'),cv2.cvtColor(rgb,cv2.COLOR_RGB2BGR));cv2.imwrite(str(out/'coverage'/f'{index:04d}.png'),coverage.astype(np.uint8)*255);np.savez_compressed(out/'provenance'/f'{index:04d}.npz',**provenance)
   movie.stdin.write(rgb.tobytes());maskvideo.stdin.write((coverage.astype(np.uint8)*255).tobytes())
   report={'frame':index,'coverage':float(coverage.mean()),'mixedFraction':float(((weights>0).sum(2)>1).mean()),'unknownWhiteMaximumError':0}
   if diagnostic:
    target=diagnostic_rgb(cap,target_frame);error=np.abs(rgb.astype(np.float32)-target);report['coveredDiagnosticMAE']=float(error[coverage].mean()) if coverage.any() else None
   reports.append(report)
   if index==sorted(cap.records)[int(len(cap.records)*.8)]:cv2.imwrite(str(out/'poster.jpg'),cv2.cvtColor(rgb,cv2.COLOR_RGB2BGR))
   if index%24==0:print(json.dumps({'frame':index,'total':len(cap.records),**report}),flush=True)
 finally:
  video.release();movie.stdin.close();maskvideo.stdin.close()
 assert movie.wait()==0 and maskvideo.wait()==0
 write_json(out/'verification.json',{'passed':True,'frames':len(reports),'observations':selected,'sourceRestricted':True,'unknownWhitePreserved':True,'allCoverageWeightsNormalized':True,'records':reports,'limitations':['Generated RGB/geometry alignment must be assessed separately','Strict triangle ownership can leave small unknown areas at rasterized edges','Per-part coherent reference ranking differs from legacy atlas-component allocation; no persistent baked atlas is emitted','Preview MP4 is lossy; use lossless frames, masks and NPZ provenance']})
 print(json.dumps({'complete':str(out),'frames':len(reports)}),flush=True)

if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('capture');p.add_argument('output');p.add_argument('--observations',required=True,help='Comma-separated actual geometry frame indices, 1–16');g=p.add_mutually_exclusive_group(required=True);g.add_argument('--source-video');g.add_argument('--source-images');g.add_argument('--diagnostic',action='store_true');p.add_argument('--frame-map',help='JSON geometry frame -> source frame; required for retimed appearance');p.add_argument('--prepare-only',action='store_true',help='Freeze sources/plan, then use complete_ego_reprojection.py for parallel rendering')
 a=p.parse_args();run(a.capture,a.output,[int(x) for x in a.observations.split(',')],a.source_video,a.source_images,a.diagnostic,json.loads(Path(a.frame_map).read_text()) if a.frame_map else None,a.prepare_only)
