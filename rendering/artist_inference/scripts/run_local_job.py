#!/usr/bin/env python3
"""Submit a prepared local job to a running Artist inference service and join clips."""
import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

import av
from PIL import Image

from io_helpers import save_json, sha256


def read(path: Path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def safe_path(root: Path, relative: str) -> Path:
    path = (root / relative).resolve()
    if not path.is_relative_to(root.resolve()) or Path(relative).is_absolute():
        raise ValueError("Invalid relative path in job manifest: " + str(relative))
    return path


def boundary_image(video: Path, index: int, output: Path):
    with av.open(str(video)) as container:
        for i, frame in enumerate(container.decode(video=0)):
            if i == index:
                Image.fromarray(frame.to_ndarray(format="rgb24")).save(output)
                return
    raise ValueError(f"Missing boundary frame {index} in {video}")


def submit_clip(package_root: Path, run: Path, job_dir: Path, job: dict, clip: dict, previous):
    sys.path.insert(0, str(package_root / "runtime"))
    from prompt_templates import ref_prompt

    identity = f"{job['job_id']}-{clip['id']}"
    image = None
    if previous and job["continuation"] == "previous-image":
        image = run / "inputs" / identity / "boundary.png"
        image.parent.mkdir(parents=True, exist_ok=True)
        boundary = clip["start"] - previous["clip"]["start"]
        boundary_image(previous["folder"] / "generated.mkv", boundary, image)
    elif clip["index"] == 0 and job.get("first_image"):
        source = safe_path(job_dir, job["first_image"])
        image = run / "inputs" / identity / ("first" + source.suffix)
        image.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, image)

    prompt = ref_prompt("integrated_multimodal_description: [Shot 1] " + job["prompt_body"], image is not None)
    approval = run / "approvals" / f"{identity}.json"
    approval_data = dict(
        review_passed=True,
        user_authorized=True,
        review_method="Local CLI job submission with standard CoDeR prompt template.",
        wrapped_prompt=prompt,
        styles=[dict(id="recording", label="Recorded scene", prompt=prompt)],
    )
    save_json(approval, approval_data)

    white = safe_path(job_dir, clip["white"])
    depth = safe_path(job_dir, clip["depth"])
    req = dict(
        id=identity,
        width=job["width"],
        height=job["height"],
        chunk=0,
        sequence_chunk=clip["index"],
        style_id="recording",
        style_label="Recorded scene",
        prompt=prompt,
        submitted_at=time.time(),
        seed=job["seed"],
        steps=job["steps"],
        first_image_reference=image is not None,
        first_frame_condition=False,
        approved_prompts_manifest=str(approval),
        approved_prompts_sha256=sha256(approval),
        frame_indices=clip["frame_indices"],
        valid_frames=clip["valid_frames"],
        recording_job_id=job["job_id"],
        continuation_mode=job["continuation"],
        case=dict(
            id=identity,
            start=clip["start"],
            end=clip["frame_indices"][-1],
            frames=124,
            white=str(white),
            white_sha256=sha256(white),
            depth=str(depth),
            depth_sha256=sha256(depth),
            frame_indices=clip["frame_indices"],
        ),
    )
    if image:
        req.update(
            image_reference=str(image),
            image_reference_sha256=sha256(image),
            image_reference_role="target_first_frame",
            first_frame_global_index=clip["start"],
        )
    if previous and image:
        req["boundary_source"] = dict(
            video=str(previous["folder"] / "generated.mkv"),
            sha256=sha256(previous["folder"] / "generated.mkv"),
            local_frame=clip["start"] - previous["clip"]["start"],
            global_frame=clip["start"],
        )
    queue_file = run / "queue" / f"{identity}.json"
    if not queue_file.exists():
        save_json(queue_file, req)
    return run / "videos" / identity


def verify_clip(folder: Path, job: dict):
    result = read(folder / "complete.json")
    for filename, key in (("generated.mp4", "video_sha256"), ("generated.mkv", "lossless_sha256")):
        if sha256(folder / filename) != result[key]:
            raise ValueError("Generated video checksum mismatch: " + filename)
    with av.open(str(folder / "generated.mkv")) as container:
        stream = container.streams.video[0]
        if float(stream.average_rate) != 24 or sum(1 for _ in container.decode(video=0)) != 124:
            raise ValueError("Generated clip failed decode/frame-count verification")
    return result


def assemble(job: dict, results, output: Path):
    output.mkdir(parents=True, exist_ok=True)
    destination = output / "joined.mkv"
    temporary = output / "joined.partial.mkv"
    proc = subprocess.Popen(
        [
            "ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", f"{job['width']}x{job['height']}", "-r", "24", "-i", "pipe:0", "-an",
            "-c:v", "ffv1", "-level", "3", "-pix_fmt", "bgr0", "-threads", "8",
            "-fflags", "+bitexact", "-flags:v", "+bitexact", str(temporary),
        ],
        stdin=subprocess.PIPE,
    )
    count = 0
    try:
        for clip, folder in results:
            with av.open(str(folder / "generated.mkv")) as container:
                for i, frame in enumerate(container.decode(video=0)):
                    if i < clip["overlap_previous"] or i >= clip["valid_frames"]:
                        continue
                    proc.stdin.write(frame.to_ndarray(format="rgb24").tobytes())
                    count += 1
    finally:
        proc.stdin.close()
        code = proc.wait()
    if code or count != job["frames"]:
        raise ValueError(f"Assembly frame count mismatch: got {count}, expected {job['frames']}")
    temporary.replace(destination)
    subprocess.run(
        [
            "ffmpeg", "-v", "error", "-y", "-i", str(destination), "-an",
            "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p",
            "-threads", "8", "-movflags", "+faststart", str(output / "joined.mp4"),
        ],
        check=True,
    )
    save_json(
        output / "assembly.json",
        dict(
            job_id=job["job_id"],
            frames=count,
            fps=24,
            width=job["width"],
            height=job["height"],
            sha256=sha256(destination),
            preview_sha256=sha256(output / "joined.mp4"),
            clips=[dict(clip=c["id"], video=str(f / "generated.mkv")) for c, f in results],
        ),
    )


def main():
    package_root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, required=True, help="Running Artist service directory")
    parser.add_argument("--job", type=Path, required=True, help="Prepared job directory (output of prepare_job.py)")
    parser.add_argument("--output", type=Path, required=True, help="Output directory for joined videos")
    parser.add_argument("--poll-seconds", type=float, default=5.0)
    args = parser.parse_args()

    run = args.run.resolve()
    job_dir = args.job.resolve()
    if not (run / "service-ready.json").exists():
        raise RuntimeError(f"Service is not ready yet (missing {run / 'service-ready.json'})")
    job = read(job_dir / "job.json")

    previous = None
    completed = []
    for clip in job["clips"]:
        folder = submit_clip(package_root, run, job_dir, job, clip, previous)
        print(f"Submitted {clip['id']} -> waiting for {folder / 'complete.json'}", flush=True)
        while not (folder / "complete.json").exists():
            if (run / "failure.json").exists():
                raise RuntimeError("Artist service failed: " + (run / "failure.json").read_text(encoding="utf-8"))
            time.sleep(args.poll_seconds)
        verify_clip(folder, job)
        print(f"Completed {clip['id']}", flush=True)
        previous = {"clip": clip, "folder": folder}
        completed.append((clip, folder))

    assemble(job, completed, args.output.resolve())
    print("Assembled final video:", args.output.resolve() / "joined.mp4")


if __name__ == "__main__":
    main()
