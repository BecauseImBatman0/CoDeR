#!/usr/bin/env python3
"""Build the unchanged projector for the destination GPU; no GPU work is launched."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shlex
import subprocess


def main():
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--arch', required=True, help='Target CUDA architecture, e.g. sm_80 or sm_90')
    parser.add_argument('--nvcc', default='nvcc')
    parser.add_argument('--source', type=Path, default=here / 'gpu_project.cu')
    parser.add_argument('--output', type=Path, default=here / 'build/gpu_project_v2.so')
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    if not re.fullmatch(r'sm_[0-9]{2,3}[af]?', args.arch):
        parser.error('--arch must be an explicit CUDA target such as sm_80')
    if args.output.name != 'gpu_project_v2.so':
        parser.error('--output basename must be gpu_project_v2.so for the original geometry loader')
    command = [args.nvcc, '-shared', '-Xcompiler', '-fPIC', '--fmad=false', '-O3', f'-arch={args.arch}',
               str(args.source.resolve()), '-o', str(args.output.resolve())]
    print(shlex.join(command), flush=True)
    if args.dry_run:
        return
    if args.output.exists():
        parser.error('Output library already exists; choose a new output directory')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(command, check=True)
    record = {'schema': 'codeworld.cuda-build.v1', 'architecture': args.arch, 'command': command,
              'fmad': False, 'sourceSha256': hashlib.sha256(args.source.read_bytes()).hexdigest(),
              'librarySha256': hashlib.sha256(args.output.read_bytes()).hexdigest(),
              'nvccVersion': subprocess.check_output([args.nvcc, '--version'], text=True)}
    args.output.with_suffix('.build.json').write_text(json.dumps(record, indent=2) + '\n')


if __name__ == '__main__':
    main()
