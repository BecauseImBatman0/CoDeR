#!/usr/bin/env python3
"""Prepare a completed MainWorld offline render into frame-aligned 124-frame Artist inputs."""
import argparse
import gzip
import hashlib
import json
import shutil
import subprocess
import tarfile
from pathlib import Path

import av
import numpy as np

from io_helpers import save_json, sha256

DEFAULT_PROMPT = (
    "Render the existing visible scene with natural photorealistic materials, coherent lighting, "
    "and fine surface detail. Preserve the existing objects, geometry, layout, occlusions, "
    "and temporal relationships in the source video. Keep appearance consistent over time. "
    "Do not add objects, captions, interfaces, or cuts."
)
PACK = np.array([255 / 256, 255 / 256**2, 255 / 256**3, 1 / 256**3], np.float64) / 255


def read(path: Path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def stable_tar_entry(info):
    info.uid = info.gid = 0
    info.uname = info.gname = ""
    info.mtime = 0
    info.mode = 0o755 if info.isdir() else 0o644
    info.pax_headers = {}
    return info


def clip_plan(frames: int):
    if frames < 1:
        raise ValueError("Empty recording")
    return [
        dict(
            index=i,
            id=f"clip-{i:04d}",
            start=start,
            valid_frames=min(124, frames - start),
            frame_indices=[min(start + j, frames - 1) for j in range(124)],
            overlap_previous=int(i > 0),
        )
        for i, start in enumerate(range(0, max(1, frames - 1), 123))
    ]


def encode(path: Path, frames, width: int, height: int):
    cmd = [
        "ffmpeg", "-v", "error", "-n", "-f", "rawvideo", "-pix_fmt", "rgb24",
        "-s", f"{width}x{height}", "-r", "24", "-i", "pipe:0", "-an",
        "-c:v", "ffv1", "-level", "3", "-pix_fmt", "bgr0",
        "-threads", "4", "-fflags", "+bitexact", "-flags:v", "+bitexact", str(path),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    count = 0
    try:
        for frame in frames:
            if frame.shape != (height, width, 3) or frame.dtype != np.uint8:
                raise ValueError("Unexpected video frame format")
            proc.stdin.write(frame.tobytes())
            count += 1
    finally:
        proc.stdin.close()
        code = proc.wait()
    if code or count != 124:
        raise ValueError(f"FFV1 encode failed or incorrect frame count: {path}: {count}, {code}")


def video_info(path: Path):
    with av.open(str(path)) as container:
        stream = container.streams.video[0]
        dimensions = (stream.width, stream.height)
        rate = float(stream.average_rate)
        count = sum(1 for _ in container.decode(video=0))
    return dimensions, count, rate


def prepare(
    render: Path,
    output: Path,
    prompt: str = DEFAULT_PROMPT,
    first_image: Path | None = None,
    include_capture: bool = True,
    seed: int = 42,
):
    render, output = Path(render).resolve(), Path(output).resolve()
    status, bundle = read(render / "status.json"), read(render / "bundle.json")
    if status.get("state") != "complete":
        raise ValueError("Offline render must be complete before preparing Artist inputs: " + str(render))
    frames, width, height = bundle["frames"], bundle["width"], bundle["height"]
    if bundle["fps"] != 24 or min(width, height) < 256 or width % 32 or height % 32:
        raise ValueError("Artist inference requires 24 fps and dimensions divisible by 32")
    source = render / "white.mkv"
    if video_info(source) != ((width, height), frames, 24.0):
        raise ValueError("White video does not match recording metadata")
    capture = render / "capture"
    meta = read(capture / "capture.json")
    if (meta["width"], meta["height"]) != (width, height):
        raise ValueError("Capture dimensions differ from white video")
    records = {r["frame"]: r for r in meta["records"]}
    if any(i not in records for i in range(frames)):
        raise ValueError("Capture does not cover the complete video")

    identity = dict(
        render_id=render.name,
        recording_id=render.parent.parent.name,
        capture_sha256=sha256(capture / "capture.json"),
        white_sha256=sha256(source),
        prompt=prompt,
        first_image_sha256=sha256(first_image) if first_image else None,
        continuation="previous-image",
        include_capture=include_capture,
        seed=seed,
        checkpoint="coder-artist",
        frames=frames,
        width=width,
        height=height,
    )
    digest = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
    job_id = f"{render.name}-{digest[:16]}"
    if (output / "READY.json").exists():
        ready = read(output / "READY.json")
        if ready["job_id"] != job_id:
            raise ValueError("Output directory already belongs to different inputs")
        for entry in ready["files"]:
            if sha256(output / entry["path"]) != entry["sha256"]:
                raise ValueError("Prepared input was modified: " + entry["path"])
        return ready
    if output.exists() and any(output.iterdir()):
        raise ValueError("Incomplete output exists; choose a fresh output directory")
    output.mkdir(parents=True, exist_ok=True)
    save_json(output / "identity.json", identity)

    plan = clip_plan(frames)
    with av.open(str(source)) as container:
        decoder = iter(container.decode(video=0))
        current = -1
        rgb = None
        for clip in plan:
            folder = output / "clips" / clip["id"]
            folder.mkdir(parents=True)

            def selected_frames():
                nonlocal current, rgb
                for idx in clip["frame_indices"]:
                    while current < idx:
                        rgb = next(decoder).to_ndarray(format="rgb24")
                        current += 1
                    yield rgb

            encode(folder / "white.mkv", selected_frames(), width, height)
            z = []
            for idx in clip["frame_indices"]:
                name = f"frames/{idx:04d}.gbuffer.bin.gz"
                raw = (capture / name).read_bytes()
                if hashlib.sha256(raw).hexdigest() != meta["files"][name]["sha256"]:
                    raise ValueError("Capture checksum mismatch: " + name)
                g = np.frombuffer(gzip.decompress(raw), np.uint8).reshape(5, height, width, 4)[:, ::-1]
                valid = np.any(g[0, :, :, :3] != 0, axis=-1)
                depth = (g[4] @ PACK * records[idx]["camera"]["far"]).astype(np.float32)
                depth[~valid] = np.nan
                z.append(depth)
            z = np.stack(z)
            sample = z[:, ::4, ::4]
            valid = sample[np.isfinite(sample)]
            if not len(valid):
                raise ValueError("No valid geometry depth in clip: " + clip["id"])
            low, high = map(float, np.percentile(valid, [1, 99]))
            if not 0 < low < high:
                raise ValueError("Degenerate depth range; inspect this scene before inference")

            def depth_frames():
                for plane in z:
                    visible = np.isfinite(plane)
                    metric = np.clip(np.nan_to_num(plane, nan=high), low, high)
                    values = (1 / metric - 1 / high) / (1 / low - 1 / high)
                    values[~visible] = 0
                    yield np.repeat(np.rint(np.clip(values, 0, 1) * 255).astype(np.uint8)[..., None], 3, axis=-1)

            encode(folder / "depth.mkv", depth_frames(), width, height)
            del z
            save_json(
                folder / "depth.json",
                dict(
                    range_meters=[low, high],
                    mapping="clip-wide p1/p99 inverse camera-Z on a 4-pixel sampling lattice; near bright; background black",
                    frame_indices=clip["frame_indices"],
                    capture_sha256=identity["capture_sha256"],
                ),
            )
            save_json(folder / "cameras.json", [records[i] for i in clip["frame_indices"]])
            for name in ("white", "depth"):
                p = folder / f"{name}.mkv"
                if video_info(p) != ((width, height), 124, 24.0):
                    raise ValueError("Prepared clip failed decode verification: " + str(p))
                clip[name] = str(p.relative_to(output))
            print("Prepared", clip["id"], "valid frames:", clip["valid_frames"], flush=True)

    metadata = output / "recording"
    metadata.mkdir()
    for name in [
        "bundle.json", "trajectory.json", "resampling.json", "settings.json", "world.json",
        "initial.json", "world-time.json", "agent-trajectories.json", "render-backend.json", "timings.json",
    ]:
        if (render / name).is_file():
            shutil.copy2(render / name, metadata / name)
    if include_capture:
        with tarfile.open(output / "capture.tar", "w", dereference=True) as archive:
            archive.add(capture, arcname="capture", filter=stable_tar_entry)
            archive.add(render / "trajectory.json", arcname="trajectory.json", filter=stable_tar_entry)
    if first_image:
        ext = Path(first_image).suffix.lower()
        shutil.copy2(first_image, output / f"first-image{ext}")
        image_path = f"first-image{ext}"
    else:
        image_path = None

    job = dict(
        schema="coder.job.v1",
        job_id=job_id,
        width=width,
        height=height,
        frames=frames,
        fps=24,
        seed=seed,
        steps=40,
        guidance_scale=1.0,
        prompt_body=prompt,
        continuation="previous-image",
        first_image=image_path,
        clips=plan,
        identity=identity,
    )
    save_json(output / "job.json", job)
    files = [
        dict(path=str(p.relative_to(output)), bytes=p.stat().st_size, sha256=sha256(p))
        for p in sorted(output.rglob("*"))
        if p.is_file()
    ]
    ready = dict(schema="coder.prepared.v1", job_id=job_id, files=files, job_sha256=sha256(output / "job.json"))
    save_json(output / "READY.json", ready)
    return ready


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--render", type=Path, required=True, help="Completed MainWorld render directory (contains bundle.json & white.mkv)")
    parser.add_argument("--output", type=Path, required=True, help="Fresh output directory for the prepared Artist job")
    parser.add_argument("--prompt-file", type=Path, help="Optional UTF-8 file containing the scene appearance prompt")
    parser.add_argument("--prompt", type=str, help="Optional inline scene appearance prompt")
    parser.add_argument("--first-image", type=Path, help="Optional style / first-frame reference image")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--no-capture", action="store_true", help="Skip archiving capture.tar for downstream surface reprojection")
    args = parser.parse_args()
    prompt = args.prompt_file.read_text(encoding="utf-8").strip() if args.prompt_file else (args.prompt or DEFAULT_PROMPT)
    result = prepare(args.render, args.output, prompt, args.first_image, not args.no_capture, seed=args.seed)
    print("Ready:", result["job_id"], "files:", len(result["files"]))


if __name__ == "__main__":
    main()
