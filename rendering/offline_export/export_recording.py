#!/usr/bin/env python3
"""CLI wrapper for offline MainWorld RGB-D / G-buffer baking and v4 trajectory assembly."""
import argparse
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
MAINWORLDS_ROOT = REPO_ROOT / "mainworlds"
RECORDING_DIR = MAINWORLDS_ROOT / "experiments/MainWorld/worldsystem/recording"


def cmd_bake(args):
    cmd = [
        "node",
        str(RECORDING_DIR / "bake.mjs"),
        "--trajectory", str(args.trajectory.resolve()),
        "--run", str(args.output.resolve()),
        "--port", str(args.port),
        "--project", str(MAINWORLDS_ROOT),
        "--backend", args.backend,
        "--profile", args.profile,
        "--exposure", str(args.exposure),
        "--hemisphere", str(args.hemisphere),
        "--sun", str(args.sun),
    ]
    subprocess.run(cmd, cwd=MAINWORLDS_ROOT, check=True)


def cmd_v4(args):
    cmd = [sys.executable, str(RECORDING_DIR / "v4.py"), "--run", str(args.run.resolve()), *args.v4_args]
    subprocess.run(cmd, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    bake = sub.add_parser("bake", help="Bake a saved compact trajectory into white.mkv, white.mp4, G-buffers, and 124-frame clips")
    bake.add_argument("--trajectory", type=Path, required=True, help="Saved compact recording directory (contains recording.json and chunks/)")
    bake.add_argument("--output", type=Path, required=True, help="Output render directory")
    bake.add_argument("--port", type=int, default=8080, help="Port of a running mainworlds/serve.py instance")
    bake.add_argument("--backend", choices=("auto", "gpu", "software"), default="auto")
    bake.add_argument("--profile", choices=("v4-ego90-white", "legacy-white"), default="v4-ego90-white")
    bake.add_argument("--exposure", type=float, default=1.02)
    bake.add_argument("--hemisphere", type=float, default=2.0)
    bake.add_argument("--sun", type=float, default=2.1)
    bake.set_defaults(func=cmd_bake)

    v4 = sub.add_parser("v4", help="Forward reproject / assemble commands to MainWorld recording v4.py")
    v4.add_argument("--run", type=Path, required=True, help="Completed offline render directory (contains bundle.json)")
    v4.add_argument("v4_args", nargs=argparse.REMAINDER, help="Arguments passed to v4.py (e.g. reproject ... or assemble ...)")
    v4.set_defaults(func=cmd_v4)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
