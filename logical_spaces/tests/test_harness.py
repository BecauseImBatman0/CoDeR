"""Integration checks for real DeLM transport and artifact collection boundaries."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from urllib.request import Request,urlopen
from delm_world.upstream import ProtectedBoard,ROOT
from delm_world.runner import RunState,original_bytes,Worker
from delm_world.server import make_server
from delm_world.artifacts import seed_workspace,collect_modules,assemble,freeze_framework
from delm_world.world_task import worker_prompt


class BoardTransport(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name)
        self.board=ProtectedBoard(self.root/'context.sqlite',['agent-1','agent-2'],original_bytes)
        self.state=RunState(self.root,'test',['agent-1','agent-2'],True,'test','medium')
        self.server=make_server('127.0.0.1',0,self.board,{'token-1':'agent-1','token-2':'agent-2'},self.state)
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True);self.thread.start()
        self.workspaces={}
        for actor in ('agent-1','agent-2'):
            workspace=self.root/actor;seed_workspace(workspace);(workspace/'.delm').mkdir();self.workspaces[actor]=workspace
    def tearDown(self):
        self.board.stop();self.server.shutdown();self.server.server_close();self.thread.join(timeout=5);self.temp.cleanup()
    def cli(self,actor,*arguments,ok=True):
        env=dict(os.environ,TASK_WORKSPACE=str(self.workspaces[actor]),DELM_RECORDS_DIR=str(self.workspaces[actor]/'.delm'),
            CONTEXT_URL=f'http://127.0.0.1:{self.server.server_port}/context',CONTEXT_TOKEN='token-'+actor[-1],NO_PROXY='127.0.0.1')
        p=subprocess.run([sys.executable,'-B',str(ROOT/'delm_world/context_cli.py'),*arguments],cwd=self.workspaces[actor],env=env,capture_output=True,text=True,timeout=15)
        if ok:self.assertEqual(p.returncode,0,p.stderr+p.stdout)
        return p
    def test_exclusive_claim_and_published_code_transfer(self):
        a=json.loads(self.cli('agent-1','reserve','--subject','Vehicle module','--detail','Export shared pose').stdout)
        item=a['item'];lost=json.loads(self.cli('agent-2','claim','--item',item).stdout)
        self.assertFalse(lost['won']);self.assertEqual(lost['owner'],'agent-1')
        path=self.workspaces['agent-1']/'spaces/vehicle.mjs';path.write_text('export const value=42;\n')
        done=json.loads(self.cli('agent-1','done','--item',item,'--summary','Published vehicle','--attach','spaces/vehicle.mjs').stdout)
        self.cli('agent-2','apply','--id',done['publication_id'])
        self.assertEqual((self.workspaces['agent-2']/'spaces/vehicle.mjs').read_text(),path.read_text())
        self.assertTrue((self.workspaces['agent-2']/'.delm/client-files.json').exists())
    def test_apply_preserves_unknown_local_edits(self):
        source=self.workspaces['agent-1']/'spaces/module.mjs';source.write_text('export const a=1;')
        note=json.loads(self.cli('agent-1','note','--type','FACT','--text','module','--scope','test','--basis','source','--attach','spaces/module.mjs').stdout)
        target=self.workspaces['agent-2']/'spaces/module.mjs';target.write_text('important local edits')
        result=self.cli('agent-2','apply','--id',note['id'],ok=False)
        self.assertNotEqual(result.returncode,0);self.assertEqual(target.read_text(),'important local edits')
    def test_assembly_ignores_unpublished_files(self):
        (self.workspaces['agent-1']/'spaces/private.mjs').write_text('should never be collected')
        with self.assertRaisesRegex(ValueError,'Only 0 module'):collect_modules(self.board)
    def test_assembly_rejects_conflicting_owners(self):
        for actor,value in [('agent-1','one'),('agent-2','two')]:
            self.board.note(actor,'FACT','module','test','source',[dict(path='spaces/module.mjs',content=value,mode='-')])
        with self.assertRaisesRegex(ValueError,'Conflicting publishing owners'):collect_modules(self.board)
    def test_unchanged_republication_does_not_steal_module_ownership(self):
        source=(ROOT/'fixtures/spaces/town.mjs').read_text()
        for actor,content in [('agent-1',source),('agent-2',source),('agent-1',source+'\n// Updated by original owner\n')]:
            self.board.note(actor,'FACT','module','test','source',[dict(path='spaces/town.mjs',content=content,mode='-')])
        self.board.note('agent-2','FACT','module','test','source',[dict(path='spaces/pool.mjs',content=(ROOT/'fixtures/spaces/pool.mjs').read_text(),mode='-')])
        modules=collect_modules(self.board);town=next(m for m in modules if m['path']=='spaces/town.mjs')
        self.assertEqual(town['author'],'agent-1');self.assertIn('Updated by original owner',town['content'])
    def test_run_uses_a_frozen_framework_snapshot(self):
        framework=self.root/'framework';identity=freeze_framework(framework)
        workspace=self.root/'frozen-workspace';seed_workspace(workspace,framework)
        self.assertEqual((workspace/'engine.mjs').read_bytes(),(framework/'engine.mjs').read_bytes())
        self.assertTrue(identity['sha256']);self.assertIn('engine.mjs',identity['files'])
    def test_custom_framework_keeps_node_asset_dependencies(self):
        source=self.root/'custom';shutil.copytree(ROOT/'world',source)
        (source/'asset-adapters').mkdir();(source/'asset-adapters/index.mjs').write_text('export const assetVersion=1;\n')
        frozen=self.root/'custom-frozen';identity=freeze_framework(frozen,source)
        workspace=self.root/'custom-workspace';seed_workspace(workspace,frozen)
        self.assertEqual((workspace/'asset-adapters/index.mjs').read_bytes(),(source/'asset-adapters/index.mjs').read_bytes())
        self.assertIn('asset-adapters/index.mjs',identity['files'])
        (source/'engine.mjs').unlink()
        with self.assertRaisesRegex(ValueError,'Framework missing required file'):
            freeze_framework(self.root/'invalid-custom',source)
    def test_artifact_validation_and_invalid_binding(self):
        for actor,files in [('agent-1',['town.mjs','pool.mjs']),('agent-2',['vehicles.mjs','cockpit.mjs'])]:
            self.board.note(actor,'FACT','demo modules','integration','fixture',
                [dict(path='spaces/'+name,content=(ROOT/'fixtures/spaces'/name).read_text(),mode='-') for name in files])
        manifest,report=assemble(self.board,self.root/'candidate','test')
        self.assertTrue(report['passed'],report);self.assertEqual(len(manifest['modules']),4)
        self.assertEqual(len(report['world']['bindings']),3)
        self.board.note('agent-1','FACT','bad replacement','integration','fixture',
            [dict(path='spaces/pool.mjs',content=(ROOT/'fixtures/spaces/pool.mjs').read_text().replace('town.spawn','missing.spawn'),mode='-')])
        _,report=assemble(self.board,self.root/'bad-candidate','test')
        self.assertFalse(report['passed']);self.assertIn('missing or incompatible binding',report['error'])
    def test_preview_path_cannot_escape_artifact(self):
        self.state.artifact=self.root/'artifact';self.state.artifact.mkdir();(self.root/'private.txt').write_text('private')
        from urllib.error import HTTPError
        with self.assertRaises(HTTPError) as context:urlopen(f'http://127.0.0.1:{self.server.server_port}/world/%2e%2e/private.txt')
        self.assertEqual(context.exception.code,403)


class ChildCleanup(unittest.TestCase):
    def test_only_owned_process_group_is_terminated(self):
        sibling=subprocess.Popen([sys.executable,'-c','import time;time.sleep(30)'],start_new_session=True)
        child=subprocess.Popen([sys.executable,'-c','import time;time.sleep(30)'],start_new_session=True)
        try:
            worker=Worker.__new__(Worker);worker.process=child;worker.stop()
            self.assertIsNotNone(child.poll());self.assertIsNone(sibling.poll())
        finally:
            sibling.terminate();sibling.wait(timeout=5)
            if child.poll() is None:child.kill();child.wait(timeout=5)


class RepairFlow(unittest.TestCase):
    def fixture_codex(self,root):
        path=root/'fixture-codex'
        path.write_text('#!'+sys.executable+'\n'+'''import json,os,sys
from pathlib import Path
from urllib.request import Request,urlopen
if '--version' in sys.argv:print('codex-test-fixture');raise SystemExit(0)
if sys.argv[1:3]==['login','status']:raise SystemExit(0)
sys.stdin.read()
actor=Path(os.environ['TASK_WORKSPACE']).parent.name
repair='resume' in sys.argv
print(json.dumps({'type':'thread.started','thread_id':'fixture-session-'+actor}),flush=True)
names=['town.mjs','pool.mjs','vehicles.mjs','cockpit.mjs']
count=int(os.environ.get('DELM_TEST_WORKERS','2'))
index=int(actor.removeprefix('agent-'))-1
quotient,remainder=divmod(len(names),count)
start=index*quotient+min(index,remainder)
names=names[start:start+quotient+(index<remainder)]
files=[]
for name in names:
 content=(Path(os.environ['DELM_TEST_FIXTURES'])/name).read_text()
 if name=='pool.mjs' and not repair:content=content.replace('town.spawn','unimplemented.spawn')
 files.append({'path':'spaces/'+name,'content':content,'mode':'-'})
payload={'action':'note','type':'FACT','text':'Test fixture module','scope':'fault injection','basis':'Synthetic LLM adapter, not a real model','files':files}
request=Request(os.environ['CONTEXT_URL']+'/'+os.environ['CONTEXT_TOKEN'],data=json.dumps(payload).encode(),headers={'Content-Type':'application/json'})
with urlopen(request,timeout=10) as response:json.load(response)
(Path(os.environ['DELM_RECORDS_DIR'])/('fixture-resume.json' if repair else 'fixture-initial.json')).write_text(json.dumps({'resume':repair,'argv':sys.argv[1:]}))
print(json.dumps({'type':'turn.completed','usage':{'input_tokens':0,'output_tokens':0}}),flush=True)
''');path.chmod(0o755);return path
    def invoke(self,rounds,workers=2,effort='medium',effort_option='--effort'):
        temporary=tempfile.TemporaryDirectory();self.addCleanup(temporary.cleanup);root=Path(temporary.name)
        fake=self.fixture_codex(root);env=dict(os.environ,DELM_TEST_FIXTURES=str(ROOT/'fixtures/spaces'),DELM_TEST_WORKERS=str(workers))
        result=subprocess.run(['bash',str(ROOT/'run.sh'),'--codex-bin',str(fake),'--model','test-fixture',
            '--output',str(root/'runs'),'--no-serve','--timeout','30','--repair-rounds',str(rounds),
            '--workers',str(workers),effort_option,effort],
            capture_output=True,text=True,env=env,timeout=30)
        folder=next(p for p in (root/'runs').iterdir() if p.is_dir())
        return result,folder,json.loads((folder/'run.json').read_text())
    def test_integration_failure_resumes_the_same_workers_and_collects_corrected_modules(self):
        result,folder,state=self.invoke(1)
        self.assertEqual(result.returncode,0,result.stderr+result.stdout);self.assertEqual(state['stage'],'completed')
        self.assertFalse(json.loads((folder/'candidates/round-0/validation.json').read_text())['passed'])
        self.assertTrue(json.loads((folder/'candidates/round-1/validation.json').read_text())['passed'])
        for actor in ('agent-1','agent-2'):
            self.assertTrue(json.loads((folder/f'workers/{actor}/workspace/.delm/fixture-resume.json').read_text())['resume'])
        manifest=json.loads((folder/'candidates/round-1/manifest.json').read_text())
        self.assertEqual(manifest['framework_sha256'],json.loads((folder/'framework-source.json').read_text())['sha256'])
    def test_unrepaired_failure_stays_failed_and_preserves_evidence(self):
        result,folder,state=self.invoke(0)
        self.assertNotEqual(result.returncode,0);self.assertEqual(state['stage'],'failed');self.assertFalse(state['ready'])
        self.assertTrue((folder/'context-events.json').is_file());self.assertFalse(state['validation']['passed'])

    def test_configurable_teams_integrate_and_repair_with_the_requested_effort(self):
        for count,effort in [(1,'low'),(3,'high'),(8,'xhigh'),(16,'max')]:
            with self.subTest(workers=count,effort=effort):
                result,folder,state=self.invoke(1,count,effort,'--reasoning-effort')
                self.assertEqual(result.returncode,0,result.stderr+result.stdout)
                self.assertEqual(state['stage'],'completed');self.assertEqual(state['effort'],effort)
                self.assertEqual(len(state['workers']),count)
                self.assertTrue(state['validation']['passed'])
                self.assertEqual(len(state['validation']['modules']),4)
                task=json.loads((folder/'task.json').read_text())
                self.assertEqual((task['workers'],task['effort']),(count,effort))
                for number in range(1,count+1):
                    records=folder/f'workers/agent-{number}/workspace/.delm'
                    for name in ['fixture-initial.json','fixture-resume.json']:
                        captured=json.loads((records/name).read_text())
                        self.assertIn('model_reasoning_effort='+json.dumps(effort),captured['argv'])
                        self.assertEqual(captured['argv'][captured['argv'].index('-m')+1],'test-fixture')


class TeamConfiguration(unittest.TestCase):
    def test_launcher_uses_its_own_package_when_another_copy_is_in_the_working_directory(self):
        with tempfile.TemporaryDirectory() as temporary:
            package=Path(temporary)/'delm_world';package.mkdir()
            (package/'__init__.py').write_text('')
            (package/'__main__.py').write_text('raise SystemExit(99)\n')
            result=subprocess.run(['bash',str(ROOT/'run.sh'),'--help'],cwd=temporary,
                capture_output=True,text=True,timeout=10)
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertIn('--workers N',result.stdout)
            self.assertIn('--reasoning-effort',result.stdout)

    def test_generalized_prompts_name_the_team_and_use_native_board_commands(self):
        for count in [1,3,8,16,32]:
            roster=[f'agent-{i+1}' for i in range(count)]
            for actor in dict.fromkeys([roster[0],roster[-1]]):
                with self.subTest(workers=count,actor=actor):
                    prompt=worker_prompt('Build a shared world',actor,roster,Path('/task'),'/task/tools/context')
                    self.assertIn(', '.join(roster),prompt)
                    self.assertIn('/task/tools/context ACTION',prompt)
                    self.assertNotIn('sh /tools/context.sh',prompt)
                    self.assertNotIn('one of four agents',prompt)
                    self.assertNotIn('the fourth a concrete',prompt)
                    if count==1:self.assertIn('do not wait for another worker',prompt)
                    else:self.assertIn(f'one of {count} agents',prompt)

    def test_nonpositive_team_sizes_fail_before_creating_a_run(self):
        with tempfile.TemporaryDirectory() as temporary:
            output=Path(temporary)/'runs'
            for count in [0,-1]:
                with self.subTest(workers=count):
                    result=subprocess.run(['bash',str(ROOT/'run.sh'),'--workers',str(count),
                        '--demo','--no-serve','--output',str(output)],capture_output=True,text=True,timeout=10)
                    self.assertEqual(result.returncode,2)
                    self.assertIn('--workers must be a positive integer',result.stderr)
                    self.assertFalse(output.exists())


if __name__=='__main__':unittest.main()
