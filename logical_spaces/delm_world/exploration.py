"""Exploration-driven, append-only world revisions built by background DeLM jobs."""
import datetime
import fcntl
import hashlib
import json
import math
from pathlib import Path
import secrets
import shutil
import signal
import subprocess
import threading
import time

from .artifacts import write_json,run_validation,freeze_framework
from .growth_modules import HUB,hub_source,region_id
from .runner import configured_model,codex_binary,environment_check
from .server import make_server
from .upstream import ROOT,ProtectedBoard

DEFAULT_DIRECTION='Continue the town style, progressively adding explorable blocks, buildings, green spaces, and continuously evolving or interactive systems, with roads connecting to neighboring regions.'


class Exploration:
    def __init__(self,args,theme):
        self.args=args;self.lock=threading.RLock();self.condition=threading.Condition(self.lock)
        self.stopping=False;self.child=None;self.active=None;self.pending=[];self.failures={};self.error=None
        self.enabled=True;self.theme=theme;self.model=args.model or configured_model()
        if not args.demo:environment_check(codex_binary(args.codex_bin))
        if args.resume_world:
            self.folder=args.resume_world.expanduser().resolve();stored=json.loads((self.folder/'growth.json').read_text())
            self.artifact=(self.folder/stored['artifact']).resolve()
            if not self.artifact.is_relative_to(self.folder):raise ValueError('Invalid saved world path')
            self.manifest=json.loads((self.artifact/'manifest.json').read_text())
            self.theme=stored['theme'];self.enabled=stored['enabled']
            self.failures={tuple(item['cell']):item['error'] for item in stored.get('failures',[])}
            self.validation=json.loads((self.artifact/'validation.json').read_text())
            if not self.validation['passed']:raise ValueError('Saved exploration world did not pass validation')
        else:
            root=args.output.expanduser().resolve();root.mkdir(parents=True,exist_ok=True)
            self.folder=root/('explore-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+secrets.token_hex(3))
            self.artifact=self.folder/'versions/v0';self.artifact.parent.mkdir(parents=True)
            base=(args.base_world or ROOT/'examples/generated-town').expanduser().resolve()
            original=json.loads((base/'manifest.json').read_text())
            identity=freeze_framework(self.artifact);(self.artifact/'spaces').mkdir()
            write_json(self.folder/'framework-source.json',identity)
            self.manifest=dict(original);self.manifest.pop('extension',None);self.manifest.pop('runtime_hotfix',None)
            self.manifest['framework_sha256']=identity['sha256']
            self.manifest['modules']=list(original['modules']);self.manifest['run_id']=self.folder.name
            for name in original['modules']:
                relative=Path(name);source=(base/relative).resolve()
                if len(relative.parts)!=2 or relative.parts[0]!='spaces' or relative.suffix!='.mjs' or not source.is_relative_to(base):
                    raise ValueError('Invalid initial world module path')
                shutil.copy2(source,self.artifact/relative)
            if 'spaces/'+HUB+'.mjs' in original['modules']:raise ValueError('Initial world already has an exploration hub; use --resume-world')
            write_json(self.artifact/'manifest.json',self.manifest)
            report=run_validation(self.artifact)
            if not report['passed']:raise ValueError('Initial world failed validation')
            x0,z0,x1,z1=report['world']['bounds'];origin=[(x0+x1)/2,(z0+z1)/2]
            size=max(args.region_size,math.ceil(max(x1-x0,z1-z0)+32))
            (self.artifact/'spaces'/f'{HUB}.mjs').write_text(hub_source(origin,size))
            self.manifest['modules'].append('spaces/'+HUB+'.mjs')
            initial_sources={item['path']:item for item in original.get('sources',[])}
            self.manifest['sources']=[dict(initial_sources.get(name,dict(path=name,author='harness' if name.endswith('/'+HUB+'.mjs') else 'initial-world')),
                sha256=hashlib.sha256((self.artifact/name).read_bytes()).hexdigest()) for name in self.manifest['modules']]
            self.manifest['growth']=dict(revision=0,origin=origin,regionSize=size,prefetchDistance=min(args.prefetch_distance,size*.4),loadedCells=[[0,0]])
            write_json(self.artifact/'manifest.json',self.manifest)
            self.validation=run_validation(self.artifact)
            if not self.validation['passed']:raise ValueError('Exploration hub failed validation')
        self.started=time.monotonic()
        self.lease=(self.folder/'exploration.lock').open('a+')
        try:fcntl.flock(self.lease,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            self.lease.close();raise ValueError('Exploration run is already active; use its existing preview service')
        self.board=ProtectedBoard(self.folder/'context.sqlite',['exploration'])
        self.board.session_state('exploration','running')
        self.save()
        self.thread=threading.Thread(target=self._loop,name='world-expansion',daemon=True);self.thread.start()

    def save(self):
        write_json(self.folder/'growth.json',dict(schema='logical-spaces.exploration.v1',theme=self.theme,enabled=self.enabled,
            artifact=str(self.artifact.relative_to(self.folder)),failures=[dict(cell=list(k),error=v) for k,v in self.failures.items()]))
        write_json(self.folder/'run.json',self.public())
        write_json(self.folder.parent/'latest.json',dict(run_dir=str(self.folder),artifact=str(self.artifact),run_id=self.folder.name))

    def growth_status(self):
        with self.lock:
            return dict(enabled=self.enabled,active=list(self.active) if self.active else None,pending=[list(c) for c in self.pending],
                failures=[dict(cell=list(c),error=e) for c,e in self.failures.items()],error=self.error,manifest=self.manifest)

    def public(self):
        with self.lock:
            workers=[dict(actor=f'agent-{i+1}',state='idle',message='Waiting for exploration near a boundary',usage={}) for i in range(self.args.workers)]
            if self.active:
                for p in sorted((self.folder/'jobs'/region_id(*self.active)).glob('*/run.json')):
                    try:workers=json.loads(p.read_text())['workers']
                    except (ValueError,OSError):pass
            return dict(schema='delm-world.run.v1',run_id=self.folder.name,run_dir=str(self.folder),stage='completed',
                stage_label='Expanding in the background; you can keep exploring the current world' if self.active else 'Continuous exploration mode; adjacent regions build automatically near boundaries',
                elapsed_seconds=round(time.monotonic()-getattr(self,'started',time.monotonic()),2),prompt=self.theme,demo=self.args.demo,
                model=self.model,effort=self.args.effort,workers=workers,validation=self.validation,ready=True,artifact=str(self.artifact),
                error=self.error,growth=self.growth_status())

    def visit(self,payload):
        with self.condition:
            if 'enabled' in payload:
                if not isinstance(payload['enabled'],bool):raise ValueError('enabled must be boolean')
                self.enabled=payload['enabled']
            if payload.get('retry') is True:self.failures={};self.error=None
            travelers=payload.get('travelers',[])
            if not isinstance(travelers,list) or len(travelers)>2:raise ValueError('Expected at most two Travelers')
            growth=self.manifest['growth'];size=growth['regionSize'];ox,oz=growth['origin'];distance=growth['prefetchDistance']
            loaded={tuple(c) for c in growth['loadedCells']};wanted=[]
            for traveler in travelers:
                position=traveler.get('position') if isinstance(traveler,dict) else None
                if not isinstance(position,list) or len(position)!=3 or not all(isinstance(v,(int,float)) and not isinstance(v,bool) and math.isfinite(v) and abs(v)<1e8 for v in position):
                    raise ValueError('Traveler position must contain three finite coordinates')
                x,_,z=position;cx,cz=math.floor((x-ox)/size+.5),math.floor((z-oz)/size+.5)
                if (cx,cz) not in loaded:continue
                centerx,centerz=ox+cx*size,oz+cz*size
                for cell,margin in [((cx-1,cz),x-(centerx-size/2)),((cx+1,cz),centerx+size/2-x),
                                    ((cx,cz-1),z-(centerz-size/2)),((cx,cz+1),centerz+size/2-z)]:
                    if margin<distance and cell not in loaded and cell not in self.failures and cell!=self.active:wanted.append((margin,cell))
            self.pending=list(dict.fromkeys(cell for _,cell in sorted(wanted)))[:4] if self.enabled else []
            self.save();self.condition.notify_all();return self.growth_status()

    def _loop(self):
        while True:
            with self.condition:
                self.condition.wait_for(lambda:self.stopping or (self.enabled and self.pending))
                if self.stopping:return
                cell=self.pending.pop(0);self.active=cell
            try:self._build(cell)
            except Exception as error:
                with self.condition:
                    if not self.stopping:self.failures[cell]=str(error);self.error=str(error);self.save()
                    self.condition.notify_all()
            finally:
                with self.condition:self.active=None;self.child=None;self.condition.notify_all()

    def _build(self,cell):
        with self.lock:
            previous=self.artifact;manifest=self.manifest;growth=manifest['growth'];size=growth['regionSize'];ox,oz=growth['origin']
        x,z=cell;cx,cz=ox+x*size,oz+z*size
        job=self.folder/'jobs'/region_id(x,z);job.mkdir(parents=True,exist_ok=True)
        request=job/('request-'+secrets.token_hex(4)+'.json')
        write_json(request,dict(base_world=str(previous),cell=list(cell),bounds=[cx-size/2,cz-size/2,cx+size/2,cz+size/2],theme=self.theme))
        command=['bash',str(ROOT/'run.sh'),'--extension-request',str(request),'--workers',str(self.args.workers),
            '--model',self.model,'--effort',self.args.effort,'--timeout',str(self.args.timeout),'--repair-rounds',str(self.args.repair_rounds),
            '--sandbox',self.args.sandbox,'--output',str(job),'--no-serve']
        if self.args.demo:command.append('--demo')
        if self.args.codex_bin:command+=['--codex-bin',self.args.codex_bin]
        with (job/'console.log').open('a') as log:
            with self.lock:
                if self.stopping:return
                self.child=subprocess.Popen(command,cwd=ROOT,stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
                process=self.child
            code=process.wait()
        if self.stopping:return
        if code:raise RuntimeError(f'Region {cell} build failed; log: {job}/console.log')
        latest=json.loads((job/'latest.json').read_text());candidate=Path(latest['artifact'])
        report=json.loads((candidate/'validation.json').read_text())
        if not report['passed']:raise ValueError('Expansion candidate did not pass validation')
        candidate_manifest=json.loads((candidate/'manifest.json').read_text())
        for name in manifest['modules']:
            if (candidate/name).read_bytes()!=(previous/name).read_bytes():raise ValueError('Expansion modified existing module '+name)
        revision=growth['revision']+1;destination=self.folder/'versions'/f'v{revision}'
        while destination.exists():revision+=1;destination=self.folder/'versions'/f'v{revision}'
        staging=destination.with_name('.'+destination.name+'-'+secrets.token_hex(4)+'.pending')
        candidate_manifest['run_id']=self.folder.name
        old_sources={item['path']:item for item in manifest.get('sources',[])}
        candidate_manifest['sources']=[old_sources.get(item['path'],dict(item,author='harness') if item['path']=='spaces/'+region_id(*cell)+'.mjs' else item)
                                      for item in candidate_manifest.get('sources',[])]
        candidate_manifest['growth']=dict(growth,revision=revision,loadedCells=growth['loadedCells']+[list(cell)])
        try:
            shutil.copytree(candidate,staging);write_json(staging/'manifest.json',candidate_manifest);staging.rename(destination)
        except BaseException:
            shutil.rmtree(staging,ignore_errors=True);raise
        with self.condition:
            self.manifest=candidate_manifest;self.artifact=destination;self.validation=report;self.error=None
            self.save()
            self.board.note('exploration','FACT',f'Attached region {cell}, revision {revision}','online expansion','Validated append-only modules')
            self.condition.notify_all()
        print(f'Attached region {cell}, world revision {revision}, modules {len(candidate_manifest["modules"])}',flush=True)

    def close(self):
        with self.condition:
            self.stopping=True;self.condition.notify_all();process=self.child
        if process and process.poll() is None:
            process.send_signal(signal.SIGTERM)
            try:process.wait(timeout=15)
            except subprocess.TimeoutExpired:process.kill();process.wait(timeout=5)
        self.thread.join(timeout=20)
        try:self.save();self.board.stop()
        finally:self.lease.close()


def explore(args,theme):
    state=Exploration(args,theme)
    try:
        server=make_server('127.0.0.1',args.port,state.board,{},state)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        print(f'Continuous exploration mode: http://127.0.0.1:{server.server_port}/world/\nWorld records: {state.folder}\nAdjacent regions expand automatically near boundaries; press Ctrl+C to stop.',flush=True)
        try:
            while True:time.sleep(.5)
        except KeyboardInterrupt:pass
        finally:server.shutdown();server.server_close();thread.join(timeout=5)
    finally:state.close()
    return 0
