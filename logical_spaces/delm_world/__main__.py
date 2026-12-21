import argparse
from pathlib import Path
import sys
from .upstream import ROOT
from .runner import run,view_latest,codex_binary,environment_check,configured_model
from .world_task import DEFAULT_TASK
import json
import signal


def main():
    parser=argparse.ArgumentParser(description='DeLM + Logical Spaces: build and preview a shared 3D world in parallel from text.')
    parser.add_argument('--prompt',help='World description; defaults to a town with roads, buildings, vehicles, and a pool')
    parser.add_argument('--prompt-file',type=Path,help='Read the full world description from a UTF-8 file')
    parser.add_argument('--workers',type=int,default=2,metavar='N',help='Number of builder agents (any positive integer, default: 2)')
    parser.add_argument('--model',help='Codex model; defaults to your Codex config')
    parser.add_argument('--effort','--reasoning-effort',dest='effort',choices=('low','medium','high','xhigh','max'),default='medium',help='Reasoning effort for all builder agents (default: medium; must be supported by the selected model)')
    parser.add_argument('--timeout',type=int,default=900,help='Per-worker, per-round timeout in seconds (default: 900)')
    parser.add_argument('--repair-rounds',type=int,default=1,help='Extra repair rounds after integration failure (default: 1)')
    parser.add_argument('--port',type=int,default=8041,help='Local progress and preview port (default: 8041)')
    parser.add_argument('--output',type=Path,default=ROOT/'.local/runs')
    parser.add_argument('--framework',type=Path,help='Optional compatible runtime directory; source and assets are frozen per run')
    parser.add_argument('--codex-bin',help='Explicit path to the Codex CLI; otherwise auto-discovered')
    parser.add_argument('--sandbox',choices=('workspace-write','danger-full-access'),default='workspace-write',help='Worker sandbox mode (default: workspace-write)')
    parser.add_argument('--no-serve',action='store_true',help='Exit after completion without keeping the preview server running')
    parser.add_argument('--demo',action='store_true',help='Offline demo: run built-in fixture modules through the real DeLM board and integration pipeline without model calls')
    parser.add_argument('--check',action='store_true',help='Check environment and Codex login status only, without model calls')
    parser.add_argument('--view-latest',action='store_true',help='Open the latest generated world without model calls')
    parser.add_argument('--grow',action='store_true',help='Continuous exploration mode: build adjacent regions in the background as you approach boundaries')
    parser.add_argument('--base-world',type=Path,help='Initial world directory for continuous exploration (defaults to the bundled town)')
    parser.add_argument('--resume-world',type=Path,help='Resume an existing continuous exploration run directory (requires --grow)')
    parser.add_argument('--region-size',type=int,default=192,help='Minimum region side length in meters (default: 192)')
    parser.add_argument('--prefetch-distance',type=float,default=48,help='Distance from a region boundary in meters to trigger prefetch generation (default: 48)')
    parser.add_argument('--extension-request',type=Path,help=argparse.SUPPRESS)
    args=parser.parse_args()
    if args.workers<1:parser.error('--workers must be a positive integer')
    if args.grow and (args.no_serve or args.view_latest or args.extension_request):parser.error('--grow cannot be combined with --no-serve, --view-latest, or an internal extension request')
    if args.framework and (args.grow or args.view_latest):parser.error('--framework is currently supported only for standalone builds')
    if (args.base_world or args.resume_world) and not args.grow:parser.error('--base-world / --resume-world require --grow')
    if args.base_world and args.resume_world:parser.error('--base-world and --resume-world are mutually exclusive')
    if args.region_size<64 or not 0<args.prefetch_distance<1e6:parser.error('Region size must be at least 64 meters and prefetch distance must be a finite positive number')
    if args.prompt is not None and args.prompt_file:parser.error('--prompt and --prompt-file are mutually exclusive')
    if args.view_latest and (args.prompt is not None or args.prompt_file or args.demo or args.check):parser.error('--view-latest cannot be combined with generation, demo, or check flags')
    if args.timeout<10 or args.repair_rounds<0 or args.repair_rounds>3 or not 0<=args.port<65536:parser.error('Invalid timeout, repair rounds, or port')
    try:
        def interrupt(signum,frame):raise KeyboardInterrupt
        signal.signal(signal.SIGTERM,interrupt)
        if hasattr(signal,'SIGHUP'):signal.signal(signal.SIGHUP,interrupt)
        if args.view_latest:return view_latest(args)
        if args.check:
            print(json.dumps(dict(environment_check(codex_binary(args.codex_bin)),model=args.model or configured_model(),workers=args.workers,effort=args.effort),ensure_ascii=False,indent=2));return 0
        task=args.prompt if args.prompt is not None else (args.prompt_file.read_text() if args.prompt_file else DEFAULT_TASK)
        if not task.strip():parser.error('World description cannot be empty')
        if args.grow:
            from .exploration import explore,DEFAULT_DIRECTION
            if args.prompt is None and args.prompt_file is None:task=DEFAULT_DIRECTION
            return explore(args,task)
        if args.extension_request:
            from .growth_modules import load_request
            args._extension,args._seed_modules,task=load_request(args.extension_request)
        return run(args,task)
    except (OSError,ValueError,RuntimeError) as error:
        print(f'delm-world: {error}',file=sys.stderr);return 1


if __name__=='__main__':sys.exit(main())
