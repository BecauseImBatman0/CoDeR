"""Durable compact recording; automatically export V4 after recording finishes."""
import gzip,json,math,re,shutil,subprocess,uuid
from datetime import datetime,timezone
from pathlib import Path
from .api import ROOT,WORLD,HERE,PREFIX,LOCK,WORKERS,write,read,sha,folder,freeze,recording_url,recording_runs
PROFILES={'legacy-white':1.0,'v4-ego90-white':1.02}
AUTO_RENDER_SETTINGS={'backend':'auto','profile':'v4-ego90-white','exposure':1.02,'hemisphereIntensity':2.0,'sunIntensity':2.1}

def snapshot(run,resources):
 freeze(run)
 hashes=read(run/'source-hashes.json')
 paths=set(resources)|{'experiments/MainWorld/worldsystem/index.html','experiments/MainWorld/worldsystem/styles.css'}
 paths.update('experiments/smplh-ego-world/world/experiments/egocentric-lab/music/salamander/'+n+'.mp3' for n in ['Fs3','A3','C4','Ds4','Fs4'])
 for rel in paths:
  source=(ROOT/rel).resolve()
  if not source.is_relative_to(ROOT) or not source.is_file() or source.suffix not in {'.mjs','.js','.json','.bin','.txt','.html','.css','.wav','.mp3'}:raise ValueError('Invalid runtime resource '+rel)
  # Preserve the request path, including the donor's Three.js alias, so relative imports resolve.
  write(run/'source'/rel,source.read_bytes());hashes[rel]=sha(source.read_bytes())
 write(run/'source-hashes.json',hashes)

def offline(run,derived,settings,port):
 def state(value,error=None):
  with LOCK:
   status=read(run/'status.json');row=next(x for x in status['renders'] if x['id']==derived.name);row['state']=value
   if error:row['error']=error
   write(run/'status.json',status)
 state('preparing')
 try:
  engine=derived/'engine';engine.mkdir(exist_ok=True)
  hashes={}
  for name in ['bake.mjs','prepare.mjs','binary-bridge.mjs','depth-cache.mjs','replay.mjs','gbuffer.mjs','browser.mjs','nvidia-vulkan.json','nvidia-egl.json']:
   data=(HERE/name).read_bytes();write(engine/name,data);hashes[name]=sha(data)
  write(derived/'engine-hashes.json',{'schema':'mainworld.offline-engine.v2','files':hashes})
  script=engine/'bake.mjs'
  with (derived/'prepare.log').open('ab') as log:
   subprocess.run(['node',str(script),'--trajectory',str(run),'--run',str(derived),'--port',str(port),'--project',str(ROOT),'--backend',settings.get('backend','auto'),'--profile',settings['profile'],'--exposure',str(settings['exposure']),'--hemisphere',str(settings['hemisphereIntensity']),'--sun',str(settings['sunIntensity'])],cwd=ROOT,stdout=log,stderr=subprocess.STDOUT,check=True)
  state('complete')
 except Exception as e:state('failed',str(e))

def queue_render(run,status,settings,port,*,automatic=False):
 # Caller holds LOCK. Persist the saved trajectory and its automatic render ID
 # together: a retried finish (including Worker recovery) cannot enqueue twice.
 key=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S-')+uuid.uuid4().hex[:6]
 derived=run/'renders'/key;derived.mkdir(parents=True)
 settings={**settings,'trajectory':status['id']};write(derived/'settings.json',settings)
 row={'id':key,'state':'queued','backend':settings['backend'],'profile':settings['profile'],'exposure':settings['exposure'],'hemisphereIntensity':settings['hemisphereIntensity'],'sunIntensity':settings['sunIntensity'],'url':'renders/'+key+'/','trigger':'recording-finished' if automatic else 'manual'}
 status['renders'].append(row)
 if automatic:status['autoRenderId']=key
 write(run/'status.json',status)
 try:WORKERS.submit(offline,run,derived,settings,port)
 except Exception as error:
  row.update(state='failed',error=str(error));write(run/'status.json',status)
 return row

def handle(h,path):
 parts=path[len(PREFIX):].strip('/').split('/')
 if h.command!='POST' or not(parts==['start-compact'] or len(parts)==2 and parts[1] in ['chunks','finish-compact','render']):return False
 def reply(data,code=200):
  b=json.dumps(data,ensure_ascii=False).encode();h.send_response(code);h.send_header('Content-Type','application/json');h.send_header('Content-Length',str(len(b)));h.end_headers();h.wfile.write(b)
 try:
  size=int(h.headers.get('Content-Length',0))
  if not 0<size<16*1024**2:raise ValueError('Invalid compact upload length')
  b=h.rfile.read(size)
  if h.headers.get('Content-Type')=='application/gzip':b=gzip.decompress(b)
  if len(b)>32*1024**2:raise ValueError('Compact chunk too large')
  value=json.loads(b)
  with LOCK:
   if parts==['start-compact']:
    if value['schema']!='mainworld.compact-trajectory.v2':raise ValueError('Invalid compact schema')
    from .paired_storage import pair_directory,register_view
    key=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S-')+uuid.uuid4().hex[:8];paired=pair_directory(value,key);run=paired or recording_runs(value.get('worldId'))/key
    if paired and (run/'status.json').is_file():
     previous=read(run/'recording.json')
     if previous['catalog']!=value['catalog']:raise ValueError('Changed duplicate recording view')
     reply(read(run/'status.json'));return True
    run.mkdir(parents=True)
    write(run/'recording.json',{**value,'autoRender':AUTO_RENDER_SETTINGS});snapshot(run,value['resources'])
    status={'id':key,'schema':value['schema'],'state':'recording','frames':0,'duration':0,'chunks':0,'bytes':0,'renders':[],'directory':str(run),'url':recording_url(run),'created':datetime.now(timezone.utc).isoformat()};write(run/'status.json',status)
    if paired:register_view(run,status,value['catalog']['recordingPlayerId'])
    reply(status);return True
   run=folder(parts[0]);s=read(run/'status.json')
   if s.get('schema')!='mainworld.compact-trajectory.v2':raise ValueError('This operation requires a compact trajectory')
   if parts[1]=='chunks':
    samples=value['samples']
    if not samples or len(samples)>256:raise ValueError('Invalid chunk samples')
    start=samples[0]['frame'];dest=run/'chunks'/f'{start:09d}.json.gz'
    if dest.exists():
     if json.loads(gzip.decompress(dest.read_bytes()))!=samples:raise ValueError('Changed duplicate chunk')
     reply({'saved':True,'duplicate':True});return True
    if s['state']!='recording' or start!=s['frames']:raise ValueError('Nonsequential chunk')
    previous=s['duration']
    for i,sample in enumerate(samples):
     if sample['frame']!=start+i or not math.isfinite(sample['seconds']) or sample['seconds']<previous:raise ValueError('Invalid sample timing')
     previous=sample['seconds']
    data=gzip.compress(json.dumps(samples,separators=(',',':')).encode());write(dest,data)
    s.update(frames=start+len(samples),duration=previous,chunks=s['chunks']+1,bytes=s['bytes']+len(data));write(run/'status.json',s);reply({'saved':True,'frames':s['frames']});return True
   if parts[1]=='finish-compact':
    if s['frames']!=value['frames'] or s['frames']<1:raise ValueError('Unacknowledged trajectory samples')
    if s['state']=='recording':
     s.update(state='saved',metrics=value.get('metrics'))
     from . import live_api
     if live_api.complete(run):live_api.queue_render(run,s,AUTO_RENDER_SETTINGS)
     else:queue_render(run,s,AUTO_RENDER_SETTINGS,h.server.server_port,automatic=True)
    reply(s);return True
   if s['state']!='saved':raise ValueError('Stop and save the trajectory first')
   profile=value.get('profile','v4-ego90-white');exposure=float(value.get('exposure',PROFILES.get(profile,1)))
   if profile not in PROFILES or not math.isfinite(exposure) or not .1<=exposure<=4:raise ValueError('Invalid lighting profile or exposure')
   # Additional lighting comparisons remain available after the automatic export.
   settings={'profile':profile,'exposure':exposure,'trajectory':s['id'],'hemisphereIntensity':float(value.get('hemisphereIntensity',.75 if profile=='legacy-white' else 2)),'sunIntensity':float(value.get('sunIntensity',1.2 if profile=='legacy-white' else 2.1))}
   settings['backend']=value.get('backend','auto')
   if settings['backend'] not in ['auto','software','gpu']:raise ValueError('Invalid render backend')
   if any(not math.isfinite(settings[k]) or not 0<=settings[k]<=10 for k in ['hemisphereIntensity','sunIntensity']):raise ValueError('Invalid light intensity')
   reply(queue_render(run,s,settings,h.server.server_port))
 except Exception as e:reply({'error':str(e)},400)
 return True
