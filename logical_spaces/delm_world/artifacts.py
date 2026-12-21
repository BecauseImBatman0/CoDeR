"""Collect published DeLM modules into one immutable, verified world candidate."""
import hashlib
import json
from pathlib import Path,PurePosixPath
import shutil
import subprocess
import tempfile
import os
from .upstream import ROOT


def write_json(path,value):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    raw=json.dumps(value,ensure_ascii=False,indent=2)+'\n'
    fd,name=tempfile.mkstemp(prefix=path.name+'.',suffix='.tmp',dir=path.parent)
    try:
        with os.fdopen(fd,'w') as stream:stream.write(raw)
        os.replace(name,path)
    finally:
        Path(name).unlink(missing_ok=True)


def freeze_framework(destination,source=None):
    source=Path(source).resolve() if source else ROOT/'world'
    for name in ('engine.mjs','viewer.mjs','index.html','API.txt','check.mjs','vendor/three.module.js'):
        if not (source/name).is_file():raise ValueError(f'Framework missing required file: {name}')
    shutil.copytree(source,destination)
    files={str(p.relative_to(destination)):hashlib.sha256(p.read_bytes()).hexdigest()
           for p in destination.rglob('*') if p.is_file()}
    identity=hashlib.sha256(json.dumps(files,sort_keys=True).encode()).hexdigest()
    return dict(schema='delm-world.framework.v1',sha256=identity,files=files)


def seed_workspace(workspace,framework=None):
    framework=Path(framework) if framework else ROOT/'world'
    workspace.mkdir(parents=True)
    for name in ('engine.mjs','check.mjs','API.txt'):
        shutil.copy2(framework/name,workspace/name)
    if (framework/'asset-adapters').is_dir():
        shutil.copytree(framework/'asset-adapters',workspace/'asset-adapters')
    (workspace/'spaces').mkdir()


def collect_modules(board):
    selected={};history={}
    for body in board.export_bodies():
        for entry in body['files']:
            path=PurePosixPath(entry['path'])
            if len(path.parts)!=2 or path.parts[0]!='spaces' or path.suffix!='.mjs':continue
            if '..' in path.parts or path.is_absolute() or not path.stem.replace('-','').isalnum():
                raise ValueError(f'Unsafe published module path: {path}')
            raw=entry['content'].encode('utf-8');sha=hashlib.sha256(raw).hexdigest()
            if sha!=entry['sha256']:raise ValueError(f'Publication integrity failure: {path}')
            key=str(path);history.setdefault(key,[]).append((body['actor'],sha))
            previous=selected.get(key)
            if previous and previous['author']!=body['actor']:
                if previous['sha256']!=sha:
                    raise ValueError(f'Conflicting publishing owners for {key}; one owner must publish the final module')
                continue  # Republishing an unchanged peer file does not transfer ownership.
            selected[key]=dict(path=key,content=entry['content'],sha256=sha,author=body['actor'],publication=body['id'])
    if len(selected)<2:raise ValueError(f'Only {len(selected)} module(s) published; need at least two connected Logical Spaces')
    return sorted(selected.values(),key=lambda entry:entry['path'])


def run_validation(folder):
    command=['node','--permission','--allow-fs-read='+str(folder.resolve()),str(folder/'check.mjs')]
    result=subprocess.run(command,cwd=folder,env={'PATH':__import__('os').environ['PATH'],'LANG':'C.UTF-8'},
                          capture_output=True,text=True,timeout=45)
    (folder/'validation-stdout.txt').write_text(result.stdout)
    (folder/'validation-stderr.txt').write_text(result.stderr)
    report=None
    decoder=json.JSONDecoder()
    for index,char in enumerate(result.stdout):
        if char!='{':continue
        try:value,_=decoder.raw_decode(result.stdout[index:])
        except ValueError:continue
        if isinstance(value,dict) and value.get('schema')=='delm-world.validation.v1':report=value
    if report is None:report=dict(schema='delm-world.validation.v1',passed=False,
        error='Node did not produce a validation report',stderr=result.stderr[-3000:])
    if result.returncode and report.get('passed'):report.update(passed=False,error='Verifier exited nonzero')
    write_json(folder/'validation.json',report)
    return report


def assemble(board,destination,run_id,framework=None,framework_identity=None,extension=None):
    framework=Path(framework) if framework else ROOT/'world'
    modules=collect_modules(board)
    destination.mkdir(parents=True)
    for path in framework.iterdir():
        if path.is_dir():shutil.copytree(path,destination/path.name)
        else:shutil.copy2(path,destination/path.name)
    (destination/'spaces').mkdir()
    for entry in modules:(destination/entry['path']).write_text(entry['content'])
    manifest=dict(schema='delm-world.manifest.v1',run_id=run_id,seed=42,travelers=2,
        framework_sha256=framework_identity,modules=[m['path'] for m in modules],
        sources=[{k:v for k,v in m.items() if k!='content'} for m in modules])
    if extension:manifest['extension']=extension
    write_json(destination/'manifest.json',manifest)
    report=run_validation(destination)
    return manifest,report
