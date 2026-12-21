#!/usr/bin/env python3
"""Read-only environment and GPU readiness checker for CoDeR Artist inference."""
import argparse
import importlib.metadata
import shutil
import subprocess
import sys


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--require-gpus", action="store_true", help="Verify at least 4 NVIDIA GPUs via nvidia-smi")
    args = parser.parse_args()

    errors = []
    if sys.version_info < (3, 11):
        errors.append(f"Python 3.11+ required (found {sys.version.split()[0]})")

    for pkg in ("torch", "torchvision", "transformers", "diffusers", "peft", "safetensors", "av"):
        try:
            print(f"{pkg}: {importlib.metadata.version(pkg)}")
        except importlib.metadata.PackageNotFoundError:
            errors.append(f"Missing Python package: {pkg}")

    for tool in ("ffmpeg", "ffprobe"):
        if not shutil.which(tool):
            errors.append(f"Missing CLI tool in PATH: {tool}")

    if args.require_gpus:
        try:
            report = subprocess.check_output(
                ["nvidia-smi", "--query-gpu=name,memory.total,memory.free", "--format=csv,noheader"],
                text=True,
            )
            print(report.strip())
            rows = [r for r in report.strip().splitlines() if r.strip()]
            if len(rows) < 4:
                errors.append(f"4 visible NVIDIA GPUs required (found {len(rows)})")
        except Exception as exc:
            errors.append(f"nvidia-smi check failed: {exc}")

    if errors:
        raise SystemExit("Environment check failed:\n- " + "\n- ".join(errors))
    print("Environment check passed.")


if __name__ == "__main__":
    main()
