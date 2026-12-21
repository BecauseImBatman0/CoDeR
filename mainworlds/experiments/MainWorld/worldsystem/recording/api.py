"""Durable local trajectory uploads. Local recording and export only."""
import concurrent.futures,gzip,hashlib,json,os,re,shutil,struct,subprocess,threading,uuid
from datetime import datetime,timezone
from pathlib import Path
HERE=Path(__file__).resolve().parent
WORLD=HERE.parent
ROOT=WORLD.parents[2]
RECORDINGS=WORLD/'runs/recordings'
RUNS=RECORDINGS/'real_interaction'
PREFIX='/experiments/MainWorld/worldsystem/api/recordings'
WORLD_RECORDINGS={
 'mainworld4-crossfire-v1':ROOT/'experiments/MainWorld4/worldsystem/runs/recordings',
 'silverhaven-v2-dragon':ROOT/'experiments/MainWorld2/worldsystem/runs/recordings',
 'mainworld3-small-solar-system-v1':ROOT/'experiments/MainWorld3/worldsystem/runs/recordings',
}
API_PREFIXES=(PREFIX,'/experiments/MainWorld2/worldsystem/api/recordings','/experiments/MainWorld3/worldsystem/api/recordings','/experiments/MainWorld4/worldsystem/api/recordings')
LOCK=threading.RLock()
WORKERS=concurrent.futures.ThreadPoolExecutor(max_workers=1,thread_name_prefix='recording-prepare')
def sha(b):return hashlib.sha256(b).hexdigest()
def write(p,value):
 p.parent.mkdir(parents=True,exist_ok=True);tmp=p.with_suffix(p.suffix+'.pending');data=value if isinstance(value,bytes) else (json.dumps(value,ensure_ascii=False)+'\n').encode()
 with tmp.open('wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
 tmp.replace(p)
def read(p):return json.loads(p.read_text())
def recording_runs(world_id):return WORLD_RECORDINGS.get(world_id,RECORDINGS)/'real_interaction'
def recording_bases():
 return [RUNS,RECORDINGS,*[p for root in WORLD_RECORDINGS.values() for p in (root/'real_interaction',root)]]
# Clients resolve against the shared recorder URL; preserve reverse proxy prefixes.
def recording_url(run):return './'+Path(os.path.relpath(run,WORLD)).as_posix()+'/'
def folder(key):
 if not re.fullmatch(r'\d{8}T\d{6}-[0-9a-f]{8}',key):raise ValueError('Invalid recording ID')
 for base in recording_bases():
  indexed=base/'.views'/key
  if indexed.is_dir():return indexed.resolve()
  p=base/key
  if (p/'session.json').is_file() and (p/'player-1/status.json').is_file():return p/'player-1'
  if p.is_dir():return p.resolve() if p.is_symlink() else p
 raise ValueError('Unknown recording')

def freeze(run):
 files=[WORLD/'app.mjs',WORLD/'white-profile.mjs',WORLD/'world.mjs',WORLD/'home-space.mjs',WORLD/'home-site.mjs',WORLD/'cabin-steering.mjs',WORLD/'cabin-driver.mjs',WORLD/'ego-interactions.mjs',WORLD/'ego-primitives.mjs',*HERE.glob('*.mjs'),*HERE.glob('*.json'),*HERE.glob('*.py'),*HERE.glob('*.html'),*HERE.glob('*.md'),*(WORLD.parent/'home-interior').glob('*.mjs')]
 files += [ROOT/'experiments/reprojection-local/control/ego_reprojection.py']
 hashes={}
 for p in files:
  rel=p.relative_to(ROOT);data=p.read_bytes();write(run/'source'/rel,data);hashes[str(rel)]=sha(data)
 replay=run/'replay';replay.mkdir()
 shutil.copy2(HERE/'result.html',run/'index.html')
 for name in ['replay.html','replay.mjs','gbuffer.mjs']:
  shutil.copy2(HERE/name,replay/name)
 for name in ['three.module.js','three.core.js']:
  source=ROOT/'experiments/creator-world/vendor/three/build'/name
  shutil.copy2(source,replay/name);hashes[str(source.relative_to(ROOT))]=sha(source.read_bytes())
 write(run/'source-hashes.json',hashes)

def prepare(run,port):
 status=read(run/'status.json');status.update(state='preparing');write(run/'status.json',status)
 try:
  script=run/'source/experiments/MainWorld/worldsystem/recording/prepare.mjs'
  with (run/'prepare.log').open('ab') as log:
   subprocess.run(['node',str(script),'--run',str(run),'--port',str(port),'--project',str(ROOT)],cwd=ROOT,stdout=log,stderr=subprocess.STDOUT,check=True)
  status.update(state='complete',result='bundle.json')
 except Exception as error:status.update(state='prepare-failed',error=str(error),raw_preserved=True)
 write(run/'status.json',status)

def handle(handler,path):
 prefix=next((p for p in API_PREFIXES if path==p or path.startswith(p+'/')),None)
 if prefix is None:return False
 path=PREFIX+path[len(prefix):]
 from .compact_api import handle as compact_handle
 if compact_handle(handler,path):return True
 def reply(value,code=200):
  data=json.dumps(value,ensure_ascii=False).encode();handler.send_response(code);handler.send_header('Content-Type','application/json');handler.send_header('Content-Length',str(len(data)));handler.end_headers();handler.wfile.write(data)
 try:
  suffix=path[len(PREFIX):].strip('/').split('/')
  if handler.command=='GET':
   if suffix==['']:
    rows=[]
    seen=set()
    for base in recording_bases():
     for f in [*base.glob('*/status.json'),*base.glob('*/player-*/status.json')]:
      resolved=f.resolve()
      if resolved in seen:continue
      seen.add(resolved);rows.append(read(f))
    rows.sort(key=lambda row:row['id'],reverse=True)
    reply({'recordings':rows});return True
   run=folder(suffix[0]);reply(read(run/'status.json'));return True
  if handler.command!='POST':reply({'error':'Method not allowed'},405);return True
  size=int(handler.headers.get('Content-Length','0'))
  if not 0<size<=192*1024**2:raise ValueError('Invalid upload length')
  body=handler.rfile.read(size)
  if len(body)!=size:raise ValueError('Incomplete upload')
  decoded=gzip.decompress(body) if handler.headers.get('Content-Type')=='application/gzip' else body
  if len(decoded)>384*1024**2:raise ValueError('Expanded upload too large')
  with LOCK:
   if suffix==['start']:
    payload=json.loads(decoded);geometry=payload['geometry'];assert geometry['recordingSchema']=='mainworld.recording.v1';assert geometry['width']==1280 and geometry['height']==704
    key=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S')+'-'+uuid.uuid4().hex[:8];run=recording_runs(geometry.get('worldId'))/key;run.mkdir(parents=True)
    write(run/'geometry.json',geometry);write(run/'world.json',payload['world']);write(run/'initial.json',payload['initial']);freeze(run)
    status={'id':key,'state':'recording','frames':0,'fps':24,'width':1280,'height':704,'stateFloats':geometry['stateFloats'],'created':datetime.now(timezone.utc).isoformat(),'directory':str(run),'url':recording_url(run)};write(run/'status.json',status);reply(status);return True
   run=folder(suffix[0]);status=read(run/'status.json')
   if len(suffix)==3 and suffix[1]=='frames':
    index=int(suffix[2]);length=struct.unpack('<I',decoded[:4])[0];record=json.loads(decoded[4:4+length]);assert record['frame']==index
    assert len(decoded)==4+length+status['stateFloats']*4
    target=run/'packets'/f'{index:06d}.packet.gz'
    if target.exists():
     if sha(target.read_bytes())!=sha(body):raise ValueError('Frame already saved with different content')
     reply({'frame':index,'saved':True,'duplicate':True});return True
    if status['state']!='recording' or index!=status['frames']:raise ValueError('Out-of-order frame or closed recording')
    write(target,body if handler.headers.get('Content-Type')=='application/gzip' else gzip.compress(body));write(run/'records'/f'{index:06d}.json',record)
    status['frames']+=1;status['seconds']=status['frames']/24;write(run/'status.json',status);reply({'frame':index,'saved':True});return True
   if len(suffix)==2 and suffix[1]=='finish':
    expected=json.loads(decoded)['frames']
    if status['frames']!=expected or expected<1:raise ValueError('Unacknowledged or empty recording')
    if status['state'] not in ['recording','prepare-failed']:reply(status);return True
    status['state']='queued';write(run/'status.json',status);WORKERS.submit(prepare,run,handler.server.server_port);reply(status);return True
   raise ValueError('Unknown recording operation')
 except Exception as error:reply({'error':str(error)},400)
 return True
