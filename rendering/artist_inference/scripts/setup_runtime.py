#!/usr/bin/env python3
"""Initialize a local 4-GPU Artist inference service directory."""
import argparse
import json
import socket
from pathlib import Path

from io_helpers import save_json, sha256


def main():
    package_root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, required=True, help="New service state directory")
    parser.add_argument("--model-root", type=Path, default=package_root / "models/MiniMax-H3", help="Path to MiniMax-H3 base weights directory")
    parser.add_argument("--checkpoint", type=Path, default=package_root / "models/CoDeR", help="Path to CoDeR Artist weights directory (safetensors or DCP)")
    parser.add_argument("--union-weights", type=Path, default=None, help="Optional base ControlNet-Union safetensors path (not required for CoDeR Artist weights)")
    parser.add_argument("--config", type=Path, default=package_root / "configs/inference_config.json")
    parser.add_argument("--denoise-steps", type=int, default=40)
    parser.add_argument("--guidance-scale", type=float, default=1.0)
    parser.add_argument("--allocator-cap-gib", type=float, default=74.0)
    args = parser.parse_args()

    run = args.run.resolve()
    if (run / "spec.json").exists():
        raise ValueError("Run directory already initialized. Reuse it or choose a fresh --run directory.")

    model_root = args.model_root.resolve()
    union_weights = args.union_weights.resolve() if args.union_weights else None
    checkpoint = args.checkpoint.resolve()
    cfg_path = args.config.resolve()

    if not model_root.is_dir():
        raise FileNotFoundError(f"Model root not found: {model_root}")
    if union_weights is not None and not union_weights.is_file():
        raise FileNotFoundError(f"Union ControlNet weights not found: {union_weights}")
    has_st = bool(list(checkpoint.glob("*.safetensors.index.json")) or list(checkpoint.glob("*.safetensors"))) if checkpoint.is_dir() else (checkpoint.is_file() and checkpoint.suffix == ".safetensors")
    has_dcp = checkpoint.is_dir() and ((checkpoint / "distributed").is_dir() or (checkpoint / ".metadata").is_file())
    if not (has_st or has_dcp):
        raise FileNotFoundError(f"CoDeR Artist weights (safetensors or DCP) not found under: {checkpoint}")

    for sub in ("queue", "requests", "inputs", "approvals", "videos", "encoding", "chains"):
        (run / sub).mkdir(parents=True, exist_ok=True)

    cfg_dst = run / "inference_config.json"
    cfg_dst.write_bytes(cfg_path.read_bytes())
    cfg_sha = sha256(cfg_dst)

    spec = dict(
        checkpoint=str(checkpoint),
        config_sha256=cfg_sha,
        execution_backend="local",
        expected_hostname=socket.gethostname(),
        world=4,
        resident_allocator_cap_gib=args.allocator_cap_gib,
        encoder_allocator_cap_gib=args.allocator_cap_gib,
        exclusive_gpus=True,
        model_root=str(model_root),
        union_weights=str(union_weights) if union_weights else None,
        release_path=str(package_root / "runtime"),
        denoise_steps=args.denoise_steps,
        guidance_scale=args.guidance_scale,
        case_concurrency=1,
    )
    save_json(run / "spec.json", spec)
    print("Initialized Artist service run:", run)


if __name__ == "__main__":
    main()
