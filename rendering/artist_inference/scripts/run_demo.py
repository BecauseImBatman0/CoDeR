#!/usr/bin/env python3
"""One-click 124-frame Artist diffusion inference demo runner.

Supports bundled 124-frame examples (`--demo campfire_night`, `gymnast_anime`,
`arcade_library`, or `all`) as well as custom inputs (`--white`, `--depth`,
`--prompt`, optional `--first-image`).

By default, automatically initializes a local 4-GPU FSDP4/SP4 service,
renders all requested demos in a single model-load pass, generates side-by-side
comparison videos, and cleanly shuts down the 4-GPU worker group on exit.
"""
import argparse
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from io_helpers import save_json, sha256

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
EXAMPLES_DIR = PACKAGE_ROOT / "examples"
MANIFEST_PATH = EXAMPLES_DIR / "manifest.json"


def read_json(path: Path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def load_catalog() -> dict[str, dict]:
    data = read_json(MANIFEST_PATH)
    return {item["id"]: item for item in data["demos"]}


def print_catalog(catalog: dict[str, dict]) -> None:
    print("Bundled 124-frame Artist inference demos (1280x704 @ 24 fps):\n")
    for item in catalog.values():
        first_desc = item["first_image"] or "none (text + white + depth)"
        print(f"  {item['id']:20s}  {item['title']}")
        print(f"  {'':20s}  {item['description']}")
        print(f"  {'':20s}  white={item['white']}  depth={item['depth']}  first={first_desc}\n")


def probe_video(path: Path):
    if shutil.which("ffprobe"):
        out = subprocess.check_output(
            [
                "ffprobe", "-v", "error", "-select_streams", "v:0",
                "-count_frames", "-show_entries", "stream=width,height,nb_read_frames",
                "-of", "json", str(path),
            ],
            text=True,
        )
        stream = json.loads(out)["streams"][0]
        w, h, frames = int(stream["width"]), int(stream["height"]), int(stream["nb_read_frames"])
    else:
        import av
        with av.open(str(path)) as container:
            stream = container.streams.video[0]
            w, h = int(stream.width), int(stream.height)
            frames = sum(1 for _ in container.decode(video=0))
    if frames != 124 or min(w, h) < 256 or w % 32 or h % 32:
        raise ValueError(f"Expected 124 frames with dimensions divisible by 32 for {path}, got {w}x{h} ({frames}f)")
    return w, h, frames


def init_service_dir(
    run_dir: Path,
    model_root: Path,
    union_weights: Path | None,
    checkpoint: Path,
    config_path: Path,
    steps: int,
    allocator_cap_gib: float,
) -> None:
    if not model_root.is_dir():
        raise FileNotFoundError(f"Model root not found: {model_root}")
    if union_weights is not None and not union_weights.is_file():
        raise FileNotFoundError(f"Union ControlNet weights not found: {union_weights}")
    has_st = bool(list(checkpoint.glob("*.safetensors.index.json")) or list(checkpoint.glob("*.safetensors"))) if checkpoint.is_dir() else (checkpoint.is_file() and checkpoint.suffix == ".safetensors")
    has_dcp = checkpoint.is_dir() and ((checkpoint / "distributed").is_dir() or (checkpoint / ".metadata").is_file())
    if not (has_st or has_dcp):
        raise FileNotFoundError(f"CoDeR Artist weights (safetensors or DCP) not found under: {checkpoint}")

    for sub in ("queue", "requests", "inputs", "approvals", "videos", "encoding", "chains"):
        (run_dir / sub).mkdir(parents=True, exist_ok=True)

    cfg_dst = run_dir / "inference_config.json"
    cfg_dst.write_bytes(config_path.read_bytes())

    spec = dict(
        checkpoint=str(checkpoint.resolve()),
        config_sha256=sha256(cfg_dst),
        execution_backend="local",
        expected_hostname=socket.gethostname(),
        world=4,
        resident_allocator_cap_gib=allocator_cap_gib,
        encoder_allocator_cap_gib=allocator_cap_gib,
        exclusive_gpus=True,
        model_root=str(model_root.resolve()),
        union_weights=str(union_weights.resolve()) if union_weights else None,
        release_path=str(PACKAGE_ROOT / "runtime"),
        denoise_steps=steps,
        guidance_scale=1.0,
        case_concurrency=1,
    )
    save_json(run_dir / "spec.json", spec)


def stage_demo_request(
    run_dir: Path,
    demo_id: str,
    white_src: Path,
    depth_src: Path,
    prompt_body: str,
    first_image_src: Path | None,
    image_role: str,
    seed: int,
    steps: int,
) -> tuple[str, Path, dict]:
    sys.path.insert(0, str(PACKAGE_ROOT / "runtime"))
    from prompt_templates import ref_prompt

    width, height, frames = probe_video(white_src)
    dw, dh, dframes = probe_video(depth_src)
    if (width, height, frames) != (dw, dh, dframes):
        raise ValueError(f"White/depth mismatch: {(width, height, frames)} vs {(dw, dh, dframes)}")

    run_dir = run_dir.resolve()
    mode_tag = "ref" if first_image_src is not None else "noref"
    identity = f"demo-{demo_id}-{mode_tag}-s{seed}-{steps}step-{int(time.time() * 1000) % 1000000:06d}"
    input_dir = run_dir / "inputs" / identity
    input_dir.mkdir(parents=True, exist_ok=True)

    staged_image = None
    if first_image_src is not None:
        if not first_image_src.is_file():
            raise FileNotFoundError(f"First-frame image not found: {first_image_src}")
        staged_image = input_dir / ("first" + first_image_src.suffix.lower())
        shutil.copy2(first_image_src, staged_image)

    wrapped = ref_prompt("integrated_multimodal_description: [Shot 1] " + prompt_body.strip(), staged_image is not None)
    approval = run_dir / "approvals" / f"{identity}.json"
    approval_data = dict(
        review_passed=True,
        user_authorized=True,
        review_method="One-click local Artist inference demo using the standard CoDeR prompt template.",
        wrapped_prompt=wrapped,
        styles=[dict(id=demo_id, label=demo_id, prompt=wrapped)],
    )
    save_json(approval, approval_data)

    req = dict(
        id=identity,
        width=width,
        height=height,
        chunk=0,
        sequence_chunk=0,
        style_id=demo_id,
        style_label=demo_id,
        prompt=wrapped,
        submitted_at=time.time(),
        seed=seed,
        steps=steps,
        first_image_reference=staged_image is not None,
        first_frame_condition=False,
        approved_prompts_manifest=str(approval.resolve()),
        approved_prompts_sha256=sha256(approval),
        frame_indices=list(range(frames)),
        valid_frames=frames,
        case=dict(
            id=identity,
            start=0,
            end=frames - 1,
            frames=frames,
            white=str(white_src.resolve()),
            white_sha256=sha256(white_src),
            depth=str(depth_src.resolve()),
            depth_sha256=sha256(depth_src),
            frame_indices=list(range(frames)),
        ),
    )
    if staged_image is not None:
        req.update(
            image_reference=str(staged_image.resolve()),
            image_reference_sha256=sha256(staged_image),
            image_reference_role=image_role,
            first_frame_global_index=0,
        )

    queue_file = run_dir / "queue" / f"{identity}.json"
    save_json(queue_file, req)
    return identity, run_dir / "videos" / identity, req


def make_side_by_side(white_path: Path, rendered_path: Path, out_path: Path) -> None:
    if not shutil.which("ffmpeg"):
        return
    subprocess.run(
        [
            "ffmpeg", "-v", "error", "-y",
            "-i", str(white_path), "-i", str(rendered_path),
            "-filter_complex",
            "[0:v]settb=1/24,setpts=N,scale=640:352[l];[1:v]settb=1/24,setpts=N,scale=640:352[r];[l][r]hstack=inputs=2:shortest=1",
            "-an", "-r", "24", "-c:v", "libx264", "-preset", "fast", "-crf", "18",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out_path),
        ],
        check=True,
    )


def terminate_process_group(proc: subprocess.Popen | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    try:
        os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
        proc.wait(timeout=15)
    except Exception:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except Exception:
            pass


def wait_for_service_ready(run_dir: Path, proc: subprocess.Popen | None, poll_s: float) -> None:
    last_stage = None
    while not (run_dir / "service-ready.json").exists():
        if (run_dir / "failure.json").exists():
            raise RuntimeError("Artist service failed during startup:\n" + (run_dir / "failure.json").read_text())
        if proc is not None and proc.poll() is not None:
            log = (run_dir / "launcher.log").read_text(errors="ignore")[-3000:] if (run_dir / "launcher.log").exists() else ""
            raise RuntimeError(f"Artist service exited unexpectedly (code={proc.returncode}):\n{log}")
        if (run_dir / "status.json").exists():
            try:
                st = read_json(run_dir / "status.json")
                stage = st.get("stage")
                if stage != last_stage:
                    print(f"[service] {stage}", flush=True)
                    last_stage = stage
            except Exception:
                pass
        time.sleep(poll_s)
    print("[service] Ready (4-GPU FSDP4/SP4 resident service online).", flush=True)


def wait_for_video(run_dir: Path, video_dir: Path, proc: subprocess.Popen | None, poll_s: float) -> dict:
    last_msg = None
    while not (video_dir / "complete.json").exists():
        if (run_dir / "failure.json").exists():
            raise RuntimeError("Artist service failed:\n" + (run_dir / "failure.json").read_text())
        if proc is not None and proc.poll() is not None:
            raise RuntimeError(f"Artist service exited unexpectedly (code={proc.returncode})")
        if (run_dir / "status.json").exists():
            try:
                st = read_json(run_dir / "status.json")
                msg = f"{st.get('stage')} (step={st.get('denoise_step')})" if st.get("denoise_step") else str(st.get("stage"))
                if msg != last_msg:
                    print(f"[progress] {msg}", flush=True)
                    last_msg = msg
            except Exception:
                pass
        time.sleep(poll_s)
    return read_json(video_dir / "complete.json")


def resolve_tasks(args, catalog: dict[str, dict]) -> list[dict]:
    if args.white or args.depth:
        if not (args.white and args.depth):
            raise ValueError("Custom mode requires both --white and --depth")
        if args.prompt_file:
            prompt_body = args.prompt_file.read_text(encoding="utf-8").strip()
        elif args.prompt:
            prompt_body = args.prompt.strip()
        else:
            prompt_body = (
                "Render the existing visible scene with natural photorealistic materials, coherent lighting, "
                "and fine surface detail. Preserve the existing objects, geometry, layout, occlusions, "
                "and temporal relationships in the source video."
            )
        return [
            dict(
                id=args.name or "custom",
                white=args.white.resolve(),
                depth=args.depth.resolve(),
                first_image=None if args.no_first_image else (args.first_image.resolve() if args.first_image else None),
                prompt_body=prompt_body,
                image_role=args.image_role or "target_first_frame",
                seed=args.seed if args.seed is not None else 42,
                steps=args.steps if args.steps is not None else 40,
            )
        ]

    selected = list(catalog.keys()) if (not args.demo or "all" in args.demo) else args.demo
    tasks = []
    for name in selected:
        if name not in catalog:
            raise ValueError(f"Unknown demo '{name}'. Available: {', '.join(catalog.keys())} (or 'all')")
        item = catalog[name]
        prompt_body = args.prompt.strip() if args.prompt else (EXAMPLES_DIR / item["prompt_file"]).read_text(encoding="utf-8").strip()
        if args.no_first_image:
            first_img = None
        elif args.first_image:
            first_img = args.first_image.resolve()
        elif item.get("first_image"):
            first_img = (EXAMPLES_DIR / item["first_image"]).resolve()
        else:
            first_img = None
        tasks.append(
            dict(
                id=item["id"],
                white=(EXAMPLES_DIR / item["white"]).resolve(),
                depth=(EXAMPLES_DIR / item["depth"]).resolve(),
                first_image=first_img,
                prompt_body=prompt_body,
                image_role=args.image_role or item.get("image_reference_role") or "target_first_frame",
                seed=args.seed if args.seed is not None else item.get("seed", 42),
                steps=args.steps if args.steps is not None else item.get("steps", 40),
            )
        )
    return tasks


def main():
    catalog = load_catalog()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--list", action="store_true", help="List bundled 124-frame demos and exit")
    parser.add_argument("--demo", nargs="+", default=["campfire_night"], help="Bundled demo ID(s): campfire_night, gymnast_anime, arcade_library, or 'all'")
    parser.add_argument("--output", type=Path, default=PACKAGE_ROOT / "demo_outputs", help="Output directory for rendered videos")

    # Weight paths (default to ./models/MiniMax-H3 and ./models/CoDeR)
    parser.add_argument("--model-root", type=Path, default=Path(os.environ.get("MODEL_ROOT", str(PACKAGE_ROOT / "models/MiniMax-H3"))), help="MiniMax-H3 base weights directory (default: ./models/MiniMax-H3)")
    parser.add_argument("--checkpoint", type=Path, default=Path(os.environ.get("CHECKPOINT", str(PACKAGE_ROOT / "models/CoDeR"))), help="CoDeR Artist weights directory (default: ./models/CoDeR)")
    parser.add_argument("--union-weights", type=Path, default=Path(os.environ["UNION_WEIGHTS"]) if "UNION_WEIGHTS" in os.environ else None, help="Optional base ControlNet-Union safetensors path (not required for CoDeR Artist weights)")
    parser.add_argument("--service-run", type=Path, help="Attach to an already-running service run directory instead of launching a new 4-GPU service")
    parser.add_argument("--gpus", default=os.environ.get("CUDA_VISIBLE_DEVICES", "0,1,2,3"), help="Four GPU IDs for managed service launch (default: 0,1,2,3)")
    parser.add_argument("--allocator-cap-gib", type=float, default=74.0)

    # Custom overrides / standalone inputs
    parser.add_argument("--white", type=Path, help="Custom 124-frame whitebox video (.mkv/.mp4)")
    parser.add_argument("--depth", type=Path, help="Custom 124-frame inverse-depth video (.mkv/.mp4)")
    parser.add_argument("--first-image", type=Path, help="Custom first-frame / style reference image (.png/.jpg)")
    parser.add_argument("--no-first-image", action="store_true", help="Disable first-image guidance (text + white + depth only)")
    parser.add_argument("--image-role", choices=("target_first_frame", "style"), default=None, help="First-image role (default: manifest value or target_first_frame)")
    parser.add_argument("--prompt", type=str, help="Override prompt text")
    parser.add_argument("--prompt-file", type=Path, help="Custom UTF-8 prompt file")
    parser.add_argument("--name", type=str, help="Name for custom run output folder")
    parser.add_argument("--seed", type=int, default=None, help="Random seed (default: manifest value or 42)")
    parser.add_argument("--steps", type=int, default=None, help="Denoising steps, 1..100 (default: manifest value or 40)")
    parser.add_argument("--poll-seconds", type=float, default=3.0)
    parser.add_argument("--keep-service-state", action="store_true", help="Keep temporary managed service directory after completion")
    parser.add_argument("--dry-run", action="store_true", help="Validate all media files, prompts, and queue requests without launching GPUs")
    args = parser.parse_args()

    if args.list:
        print_catalog(catalog)
        return

    tasks = resolve_tasks(args, catalog)

    if args.dry_run:
        with tempfile.TemporaryDirectory(prefix="coder-demo-dryrun-") as tmp:
            run_dir = Path(tmp)
            for sub in ("queue", "requests", "inputs", "approvals", "videos", "encoding", "chains"):
                (run_dir / sub).mkdir(parents=True, exist_ok=True)
            for t in tasks:
                identity, _, req = stage_demo_request(
                    run_dir, t["id"], t["white"], t["depth"], t["prompt_body"],
                    t["first_image"], t["image_role"], t["seed"], t["steps"],
                )
                print(
                    f"[dry-run OK] {t['id']} -> id={identity}, {req['width']}x{req['height']}x124, "
                    f"first_image={req['first_image_reference']} ({req.get('image_reference_role')}), "
                    f"steps={req['steps']}, seed={req['seed']}"
                )
        print(f"Dry-run validation passed for {len(tasks)} demo(s).")
        return

    managed_proc = None
    temp_service_dir = None
    try:
        if args.service_run:
            run_dir = args.service_run.resolve()
            if not (run_dir / "spec.json").is_file():
                raise FileNotFoundError(f"Service run directory missing spec.json: {run_dir}")
        else:
            if not (args.model_root and args.checkpoint):
                parser.error(
                    "Provide --model-root and --checkpoint "
                    "(or download into ./models/MiniMax-H3 and ./models/CoDeR), or attach via --service-run."
                )
            temp_service_dir = Path(tempfile.mkdtemp(prefix="coder-artist-demo-")).resolve()
            run_dir = (temp_service_dir / "service").resolve()
            init_service_dir(
                run_dir,
                args.model_root.resolve(),
                args.union_weights.resolve() if args.union_weights else None,
                args.checkpoint.resolve(),
                PACKAGE_ROOT / "configs/inference_config.json",
                args.steps if args.steps is not None else tasks[0]["steps"],
                args.allocator_cap_gib,
            )
            env = dict(os.environ, CUDA_VISIBLE_DEVICES=args.gpus)
            log_path = run_dir / "launcher.log"
            print(f"[launch] Starting 4-GPU Artist service on GPUs {args.gpus} (log: {log_path})", flush=True)
            with log_path.open("wb") as log_file:
                managed_proc = subprocess.Popen(
                    ["bash", str(PACKAGE_ROOT / "scripts/start_inference.sh"), str(run_dir)],
                    env=env,
                    stdout=log_file,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )

        wait_for_service_ready(run_dir, managed_proc, args.poll_seconds)

        out_root = args.output.resolve()
        out_root.mkdir(parents=True, exist_ok=True)
        for t in tasks:
            print(f"\n[demo] Submitting '{t['id']}' (first_image={t['first_image'] is not None}, steps={t['steps']}, seed={t['seed']})", flush=True)
            identity, video_dir, _ = stage_demo_request(
                run_dir, t["id"], t["white"], t["depth"], t["prompt_body"],
                t["first_image"], t["image_role"], t["seed"], t["steps"],
            )
            result = wait_for_video(run_dir, video_dir, managed_proc, args.poll_seconds)
            dest = out_root / t["id"]
            dest.mkdir(parents=True, exist_ok=True)
            for fn in ("generated.mp4", "generated.mkv", "first.png", "last.png"):
                if (video_dir / fn).is_file():
                    shutil.copy2(video_dir / fn, dest / fn)
            make_side_by_side(t["white"], dest / "generated.mp4", dest / "side_by_side.mp4")
            save_json(dest / "metadata.json", result)
            print(f"[demo] Completed '{t['id']}' in {result.get('seconds', 0):.1f}s -> {dest / 'generated.mp4'}", flush=True)
            if (dest / "side_by_side.mp4").is_file():
                print(f"[demo] Comparison video -> {dest / 'side_by_side.mp4'}", flush=True)
    except KeyboardInterrupt:
        print("\nInterrupted; shutting down managed service...", file=sys.stderr)
        raise SystemExit(130)
    finally:
        terminate_process_group(managed_proc)
        if temp_service_dir and not args.keep_service_state:
            shutil.rmtree(temp_service_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
