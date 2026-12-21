"""Native-process DeLM workers, one integrated world and bounded repair turns."""
import concurrent.futures
import datetime
import hashlib
import json
import os
from pathlib import Path
import secrets
import shlex
import shutil
import signal
import subprocess
import sys
import threading
import time
import tomllib
from .upstream import ROOT,ProtectedBoard,verify_vendor
from .artifacts import write_json,seed_workspace,assemble,freeze_framework
from .server import make_server
from .world_task import worker_prompt

LABELS={'starting':'Preparing run','generating':'DeLM workers are building modules','validating':'Integrating and validating',
        'repairing':'Repairing integration issues','completed':'Build and validation complete','failed':'Build failed; logs preserved','interrupted':'Interrupted'}


def codex_binary(explicit=None):
    if explicit:
        candidate=Path(explicit).expanduser().resolve()
        if candidate.is_file() and os.access(candidate,os.X_OK):return str(candidate)
        raise ValueError(f'Codex executable not found: {candidate}')
    if os.environ.get('DELM_CODEX_BIN'):return codex_binary(os.environ['DELM_CODEX_BIN'])
    found=shutil.which('codex')
    if found:return found
    packages=Path.home()/'.codex/packages/standalone/releases'
    choices=list(packages.glob('*/bin/codex'))
    if choices:
        def version(path):
            text=path.parents[1].name.split('-',1)[0]
            return tuple(int(p) if p.isdigit() else 0 for p in text.split('.'))
        return str(max(choices,key=version))
    raise ValueError('Codex CLI not found. Set DELM_CODEX_BIN or install with: npm install -g @openai/codex')


def configured_model():
    home=Path(os.environ.get('CODEX_HOME',str(Path.home()/'.codex')))
    try:return tomllib.loads((home/'config.toml').read_text()).get('model') or os.environ.get('DELM_MODEL') or 'gpt-5'
    except (OSError,ValueError):return os.environ.get('DELM_MODEL') or 'gpt-5'


class RunState:
    def __init__(self,folder,task,roster,demo,model,effort):
        self.folder=folder;self.started=time.monotonic();self.stage='starting';self.prompt=task
        self.demo=demo;self.model=model;self.effort=effort;self.artifact=None;self.validation=None;self.error=None
        self.workers=[dict(actor=a,state='starting',message='',session_id=None,usage={}) for a in roster]
        self.lock=threading.RLock();self.last_saved=0
    def public(self):
        with self.lock:
            return dict(schema='delm-world.run.v1',run_id=self.folder.name,run_dir=str(self.folder),stage=self.stage,
                stage_label=LABELS[self.stage],elapsed_seconds=round(time.monotonic()-self.started,2),
                prompt=self.prompt,demo=self.demo,model=self.model,effort=self.effort,
                workers=json.loads(json.dumps(self.workers)),validation=self.validation,
                ready=self.stage=='completed',artifact=str(self.artifact) if self.artifact else None,error=self.error)
    def save(self,force=False):
        with self.lock:
            if force or time.monotonic()-self.last_saved>.5:
                write_json(self.folder/'run.json',self.public());self.last_saved=time.monotonic()
    def phase(self,stage,**fields):
        with self.lock:
            self.stage=stage
            for key,value in fields.items():setattr(self,key,value)
            self.save(True)
        print(f'[{time.strftime("%H:%M:%S")}] {LABELS[stage]}',flush=True)
    def worker(self,actor,**fields):
        with self.lock:
            entry=next(w for w in self.workers if w['actor']==actor);entry.update(fields);self.save()


class Worker:
    def __init__(self,actor,workspace,records,state,bin_path,model,effort,sandbox,timeout,context_url,token):
        self.actor=actor;self.workspace=workspace;self.records=records;self.state=state;self.bin=bin_path
        self.model=model;self.effort=effort;self.sandbox=sandbox;self.timeout=timeout
        self.url=context_url;self.token=token;self.process=None;self.session=None;self.timed_out=False
        self.command=str(workspace/'tools/context')
    def stop(self):
        p=self.process
        if p is None or p.poll() is not None:return
        try:os.killpg(p.pid,signal.SIGTERM)
        except ProcessLookupError:return
        try:p.wait(timeout=3)
        except subprocess.TimeoutExpired:
            try:os.killpg(p.pid,signal.SIGKILL)
            except ProcessLookupError:pass
            p.wait(timeout=5)
    def turn(self,prompt,round_index=0):
        self.timed_out=False
        prompt_path=self.records/('prompt.txt' if round_index==0 else f'prompt-{round_index}.txt')
        prompt_path.write_text(prompt)
        settings=[
            '-c','approval_policy="never"','-c','model_reasoning_effort='+json.dumps(self.effort),
            '-c','sandbox_mode='+json.dumps(self.sandbox),'-c','sandbox_workspace_write.network_access=true',
            '-c','features.multi_agent=false','-c','shell_environment_policy.inherit="all"',
            '-c','shell_environment_policy.ignore_default_excludes=true',
            '-c','shell_environment_policy.include_only='+json.dumps(['PATH','HOME','LANG','TERM','TASK_WORKSPACE','CONTEXT_URL','CONTEXT_TOKEN','DELM_RECORDS_DIR']),
        ]
        command=[self.bin,'exec']
        if round_index and self.session:command+=['resume',self.session]
        command+=['--json','--skip-git-repo-check','--ignore-user-config','-m',self.model,*settings,
                  '-o',str(self.records/f'answer-{round_index}.txt'),'-']
        environment=dict(os.environ,TASK_WORKSPACE=str(self.workspace),DELM_RECORDS_DIR=str(self.records),
            CONTEXT_URL=self.url,CONTEXT_TOKEN=self.token,PYTHONDONTWRITEBYTECODE='1',NO_PROXY='127.0.0.1,localhost',no_proxy='127.0.0.1,localhost')
        self.state.worker(self.actor,state='running',message=f'Build round {round_index+1}')
        stderr=(self.records/f'stderr-{round_index}.log').open('w')
        events=(self.records/f'events-{round_index}.jsonl').open('w',buffering=1)
        def timeout():self.timed_out=True;self.stop()
        timer=None
        try:
            self.process=subprocess.Popen(command,cwd=self.workspace,env=environment,stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,stderr=stderr,text=True,encoding='utf-8',errors='replace',start_new_session=True)
            timer=threading.Timer(self.timeout,timeout);timer.daemon=True;timer.start()
            self.process.stdin.write(prompt);self.process.stdin.close()
            for line in self.process.stdout:
                events.write(line)
                try:event=json.loads(line)
                except ValueError:continue
                kind=event.get('type')
                if kind=='thread.started':
                    self.session=event.get('thread_id');self.state.worker(self.actor,session_id=self.session)
                elif kind in ('item.started','item.completed'):
                    item=event.get('item',{})
                    if item.get('type')=='agent_message':
                        message=item.get('text','')[-450:];self.state.worker(self.actor,message=message)
                        if message:print(f'[{self.actor}] {message[:180]}',flush=True)
                    elif item.get('type')=='command_execution':self.state.worker(self.actor,message=item.get('command','')[:240])
                elif kind=='turn.completed':self.state.worker(self.actor,usage=event.get('usage',{}))
                elif kind in ('error','turn.failed'):self.state.worker(self.actor,message=str(event.get('message') or event.get('error'))[:450])
            code=self.process.wait()
            if self.timed_out:raise RuntimeError(f'{self.actor} exceeded the {self.timeout}s timeout; subprocess terminated')
            if code:
                error=(self.records/f'stderr-{round_index}.log').read_text()[-2500:]
                raise RuntimeError(f'{self.actor} / Codex exited with code {code}. {error}')
            self.state.worker(self.actor,state='awaiting_integration',message='Modules published; awaiting integration checks')
            return code
        finally:
            if timer:timer.cancel()
            self.stop();stderr.close();events.close()


def environment_check(bin_path):
    if not shutil.which('node'):raise ValueError('Node.js 22+ is required; node was not found in PATH')
    version=subprocess.check_output(['node','--version'],text=True).strip()
    if int(version.lstrip('v').split('.')[0])<22:raise ValueError('Node.js 22+ is required to run runtime validation')
    cli_version=subprocess.check_output([bin_path,'--version'],text=True,timeout=20).strip()
    auth=subprocess.run([bin_path,'login','status'],capture_output=True,text=True,timeout=20)
    if auth.returncode:raise ValueError('Codex is not logged in. Run: '+shlex.quote(bin_path)+' login')
    return dict(node=version,codex=cli_version,codex_bin=bin_path,authenticated=True)


def original_bytes(path):
    given=Path(path)
    if given.is_absolute() or '..' in given.parts:return None
    source=ROOT/'world'/given
    return source.read_bytes() if source.is_file() else None


def publish_demo(board,roster):
    names=['town.mjs','pool.mjs','vehicles.mjs','cockpit.mjs']
    quotient,remainder=divmod(len(names),len(roster))
    assignments={};offset=0
    for index,actor in enumerate(roster):
        count=quotient+(index<remainder)
        assignments[actor]=names[offset:offset+count];offset+=count
    for actor,names in assignments.items():
        if not names:continue
        item=board.reserve(actor,'Fixture modules '+actor,'Offline deterministic demonstration of module sharing')['item']
        files=[dict(path='spaces/'+name,content=(ROOT/'fixtures/spaces'/name).read_text(),mode='-') for name in names]
        board.done(actor,item,'Published offline demo fixture modules (not model-generated)',files)


def run(args,task):
    source=verify_vendor();roster=[f'agent-{i+1}' for i in range(args.workers)]
    seeds=getattr(args,'_seed_modules',{});extension=getattr(args,'_extension',None)
    bin_path=None if args.demo else codex_binary(args.codex_bin)
    model=args.model or configured_model()
    check={'node':subprocess.check_output(['node','--version'],text=True).strip()} if args.demo else environment_check(bin_path)
    root=Path(args.output).expanduser().resolve();root.mkdir(parents=True,exist_ok=True)
    run_id=datetime.datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+secrets.token_hex(3)
    folder=root/run_id;folder.mkdir()
    framework=folder/'framework';framework_source=freeze_framework(framework,getattr(args,'framework',None))
    write_json(folder/'framework-source.json',framework_source)
    state=RunState(folder,task,roster,args.demo,model,args.effort)
    write_json(folder/'task.json',dict(prompt=task,workers=args.workers,model=model,effort=args.effort,sandbox=args.sandbox,
        timeout_seconds=args.timeout,repair_rounds=args.repair_rounds,demo=args.demo,environment=check,
        upstream_commit=source['commit'],framework_sha256=framework_source['sha256'],extension=extension))
    def frozen_original(path):
        given=Path(path)
        if given.is_absolute() or '..' in given.parts:return None
        if str(given) in seeds:return seeds[str(given)].encode()
        candidate=framework/given
        return candidate.read_bytes() if candidate.is_file() else None
    board=ProtectedBoard(folder/'context.sqlite',roster+(['world-seed'] if seeds else []),frozen_original)
    for name,content in seeds.items():
        board.note('world-seed','FACT','Read-only existing module '+name,'existing world','Frozen source',
            [dict(path=name,content=content,mode='-')])
    if seeds:board.session_state('world-seed','ended')
    tokens={secrets.token_hex(20):a for a in roster}
    server=make_server('127.0.0.1',args.port if not args.no_serve else 0,board,tokens,state)
    server_thread=threading.Thread(target=server.serve_forever,daemon=True);server_thread.start()
    base=f'http://127.0.0.1:{server.server_port}'
    state.save(True);workers=[];exit_code=0
    print(f'Run directory: {folder}\nProgress & preview: {base}/',flush=True)
    if args.demo:print('Offline demo: using built-in fixture modules without model calls.',flush=True)
    try:
        for actor in roster:
            workspace=folder/'workers'/actor/'workspace';seed_workspace(workspace,framework)
            for name,content in seeds.items():(workspace/name).write_text(content)
            if extension:write_json(workspace/'manifest.json',dict(modules=list(seeds),extension=extension))
            records=workspace/'.delm';records.mkdir();(workspace/'tools').mkdir()
            wrapper=workspace/'tools/context'
            wrapper.write_text('#!/usr/bin/env bash\nset -euo pipefail\nexec '+shlex.quote(sys.executable)+' -B '+shlex.quote(str(ROOT/'delm_world/context_cli.py'))+' "$@"\n');wrapper.chmod(0o755)
            if not args.demo:
                token=next(t for t,a in tokens.items() if a==actor)
                workers.append(Worker(actor,workspace,records,state,bin_path,model,args.effort,args.sandbox,args.timeout,base+'/context',token))
            board.session_state(actor,'running')
        state.phase('generating')
        if args.demo:
            if extension:
                from .growth_modules import publish_demo as publish_extension_demo
                publish_extension_demo(board,roster,extension)
            else:publish_demo(board,roster)
        for round_index in range(args.repair_rounds+1):
            if not args.demo:
                state.phase('generating' if round_index==0 else 'repairing')
                with concurrent.futures.ThreadPoolExecutor(max_workers=len(workers)) as executor:
                    futures=[]
                    for worker in workers:
                        if round_index==0:prompt=worker_prompt(task,worker.actor,roster,worker.workspace,worker.command)
                        else:
                            prompt='''The integrated world failed its programmatic checks. Read the board and this report.
Repair modules you own, or publish actionable repair work for the module owner. Preserve correct peer code.
Use your original API and board command. Publish every final change with --attach. Do not edit framework files.
This is an implementation repair turn, not a request to write new tests. One integrated world is the product.
Integration report:\n'''+json.dumps(state.validation,ensure_ascii=False)
                        futures.append(executor.submit(worker.turn,prompt,round_index))
                    try:
                        for future in concurrent.futures.as_completed(futures):future.result()
                    except BaseException:
                        for worker in workers:worker.stop()
                        raise
            state.phase('validating')
            candidate=folder/'candidates'/f'round-{round_index}'
            try:
                manifest,validation=assemble(board,candidate,run_id,framework,framework_source['sha256'],extension)
            except (ValueError,OSError,subprocess.SubprocessError) as error:
                validation=dict(schema='delm-world.validation.v1',passed=False,error=str(error));write_json(folder/f'integration-error-{round_index}.json',validation)
            state.validation=validation;state.save(True)
            if validation['passed']:
                state.phase('completed',artifact=candidate)
                write_json(root/'latest.json',dict(run_dir=str(folder),artifact=str(candidate),run_id=run_id))
                print(f'World modules: {len(validation["modules"])}, bindings: {len(validation["world"]["bindings"])}\nPreview: {base}/world/\nValidation report: {candidate/"validation.json"}',flush=True)
                break
            if args.demo or round_index==args.repair_rounds:raise RuntimeError('Integration validation failed: '+json.dumps(validation,ensure_ascii=False)[:2500])
            print('Integration checks found issues; resuming the same DeLM worker sessions to repair.',flush=True)
        for actor in roster:board.session_state(actor,'ended');state.worker(actor,state='ended')
        write_json(folder/'context-events.json',board.export());write_json(folder/'context-bodies.json',board.export_bodies())
        state.save(True)
        if not args.no_serve:
            print('Preview server is running; press Ctrl+C to exit.',flush=True)
            while True:time.sleep(.5)
    except KeyboardInterrupt:
        if state.stage!='completed':state.phase('interrupted',error='Interrupted by user');exit_code=130
    except BaseException as error:
        state.phase('failed',error=str(error));print(str(error),file=sys.stderr,flush=True);exit_code=1
    finally:
        for worker in workers:worker.stop()
        for actor in roster:
            try:board.session_state(actor,'ended')
            except Exception:pass
        write_json(folder/'context-events.json',board.export());write_json(folder/'context-bodies.json',board.export_bodies())
        state.save(True);board.stop();server.shutdown();server.server_close();server_thread.join(timeout=5)
    return exit_code


def view_latest(args):
    root=Path(args.output).expanduser().resolve()
    latest=json.loads((root/'latest.json').read_text())
    artifact=Path(latest['artifact']).resolve();folder=Path(latest['run_dir']).resolve()
    report=json.loads((artifact/'validation.json').read_text())
    if not report.get('passed'):raise ValueError('The latest run did not pass validation and cannot be opened as a valid world')
    data=json.loads((folder/'run.json').read_text())
    data.update(stage='completed',stage_label=LABELS['completed'],ready=True,artifact=str(artifact),validation=report,error=None)
    class PreviewState:
        def public(self):return data
    state=PreviewState();state.artifact=artifact
    roster=[w['actor'] for w in data['workers']]
    board=ProtectedBoard(folder/'context.sqlite',roster,original_bytes)
    server=make_server('127.0.0.1',args.port,board,{},state)
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    print(f'Opening existing build (no model calls):\nhttp://127.0.0.1:{server.server_port}/world/\n{artifact}\nPress Ctrl+C to exit.',flush=True)
    try:
        while True:time.sleep(.5)
    except KeyboardInterrupt:pass
    finally:board.stop();server.shutdown();server.server_close();thread.join(timeout=5)
    return 0
