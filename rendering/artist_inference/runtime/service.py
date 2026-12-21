"""Resident 4-GPU FSDP4/SP4 CoDeR Artist video diffusion inference service."""
import argparse
import datetime
import gc
import json
import os
import socket
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import bootstrap
import torch
import torch.distributed as dist
from PIL import Image
from safetensors.torch import load_file
from torch.distributed.device_mesh import init_device_mesh

from artifacts import freeze, read, save, sha, validate_video
from encoding_service import ResidentEncoding
from model_loader import build_model, build_pipeline, load_checkpoint, pack_control
import rpc

sys.path.append(str(bootstrap.dependency("refdepth32")))
from media import encode
import sequence_parallel
from vae_parallel import ParallelVAE, load_vae


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", type=Path, required=True)
    args = parser.parse_args()

    run = args.run.resolve()
    spec = read(run / "spec.json")
    cfg_path = run / "inference_config.json"
    config = read(cfg_path)
    config_sha = sha(cfg_path)
    if spec.get("config_sha256"):
        assert config_sha == spec["config_sha256"]
    config = dict(config, model_root=spec["model_root"], union_weights=spec.get("union_weights"))
    checkpoint = Path(spec["checkpoint"])

    if spec.get("expected_hostname"):
        assert socket.gethostname() == spec["expected_hostname"]

    local = int(os.environ["LOCAL_RANK"])
    torch.cuda.set_device(local)
    device = torch.device("cuda", local)
    torch.cuda.set_per_process_memory_fraction(
        min(1.0, spec["resident_allocator_cap_gib"] * 1024**3 / torch.cuda.get_device_properties(local).total_memory),
        local,
    )
    dist.init_process_group("nccl", timeout=datetime.timedelta(hours=12))
    rank = dist.get_rank()
    world = dist.get_world_size()
    assert world == spec["world"] == 4 and int(os.environ["LOCAL_WORLD_SIZE"]) == 4
    rpc.initialize()

    def progress(stage, **extra):
        if rank == 0:
            save(run / "status.json", dict(stage=stage, at=time.time(), world=world, **extra))
            print(json.dumps(dict(stage=stage, **extra)), flush=True)

    dist.barrier(group=rpc.CONTROL_GROUP)
    mesh = init_device_mesh("cuda", (world,))
    progress("loading_resident_encoders")
    resident_encoder = ResidentEncoding(run, device, mesh)
    progress("loading_model")
    model = build_model(config, device, mesh)
    load_checkpoint(model, checkpoint)
    sequence_parallel.enable(model)
    vae = load_vae(config["model_root"], device)
    tiles = ParallelVAE(vae, rpc.exchange)
    resident_encoder.attach_vae(vae)

    hardware = dict(rank=rank, host=socket.gethostname(), uuid=str(torch.cuda.get_device_properties(local).uuid))
    all_hardware = [None] * world
    dist.all_gather_object(all_hardware, hardware, group=rpc.CONTROL_GROUP)
    assert len({r["uuid"] for r in all_hardware}) == world
    if rank == 0:
        freeze(
            run / "resident-ready.json",
            dict(config_sha256=config_sha, checkpoint=spec["checkpoint"], hardware=all_hardware, at=time.time()),
        )

    if rank != 0:
        while True:
            request = rpc.exchange()
            op = request["op"]
            if op == "idle":
                continue
            if op == "failed":
                raise RuntimeError(request["error"])
            if op == "encode_text":
                encoded = resident_encoder.text_request(request["request"])
                del encoded
                continue
            if op == "vae_tiles":
                tiles.compute(request)
            elif op == "forward":
                with torch.no_grad():
                    model(**request["kwargs"])
            else:
                raise ValueError(op)

    try:
        tiles.install()
        freeze(run / "vae-check.json", tiles.startup_check())
        freeze(
            run / "service-ready.json",
            dict(
                at=time.time(),
                world=world,
                case_concurrency=1,
                resident_components=["DiT FSDP4/SP4", "Qwen FSDP4/attention-head4", "native VAE tiles4"],
                text_parallel=resident_encoder.parallel,
            ),
        )
        pipe = build_pipeline(model, vae, config, device)
        gallery = [read(p) for p in sorted((run / "videos").glob("*/complete.json"))]

        def load_tensor(entry):
            assert sha(entry["tensor_path"]) == entry["sha256"]
            return load_file(entry["tensor_path"])

        with torch.no_grad():
            while True:
                pending = [
                    p
                    for p in sorted((run / "requests").glob("*.json"))
                    if not (run / "videos" / p.stem / "complete.json").exists()
                ]
                if not pending:
                    raw = [p for p in (run / "queue").glob("*.json") if not (run / "requests" / p.name).exists()]
                    raw.sort(key=lambda p: (read(p).get("submitted_at", 0), p.name))
                    if raw:
                        queued = read(raw[0])
                        assert queued["id"] == raw[0].stem
                        claim = run / "queue-claims" / queued["id"]
                        claim.parent.mkdir(exist_ok=True)
                        claim.mkdir()
                        resident_encoder.encode_case(queued, progress)
                        continue
                    progress(
                        "idle_waiting_for_case",
                        completed_videos=len(gallery),
                        checkpoint_resident=True,
                        encoders_resident=True,
                    )
                    rpc.exchange(dict(op="idle"))
                    time.sleep(10)
                    continue

                path = pending[0]
                request = read(path)
                identity = request["id"]
                assert (
                    path.stem == identity
                    and 1 <= request.get("steps", 40) <= 100
                    and type(request["seed"]) is int
                    and 0 <= request["seed"] < 2**63
                )
                approval = Path(request.get("approved_prompts_manifest", str(run / "prompts-approved.json")))
                assert approval.resolve().is_relative_to(run)
                approved = read(approval)
                assert approved["review_passed"] and sha(approval) == request["approved_prompts_sha256"]
                assert request["style_id"] in {s["id"] for s in approved["styles"]}
                if request["chunk"] == 0:
                    if request["first_image_reference"]:
                        assert request["image_reference_role"] in ("style", "target_first_frame")
                        assert request["first_frame_condition"] is False
                        assert sha(request["image_reference"]) == request["image_reference_sha256"]
                        assert request["prompt"] == approved["wrapped_prompt"]
                else:
                    selection = read(run / "chains" / request["chain_id"] / "selection.json")
                    assert selection["style_id"] == request["style_id"] and selection["user_confirmed"] is True
                    previous = run / "videos" / request["previous_request"]
                    committed = read(previous / "complete.json")
                    assert committed["style_id"] == request["style_id"]
                    assert sha(previous / "generated.mkv") == request["previous_lossless_sha256"] == committed["lossless_sha256"]

                height, width = request.get("height", 704), request.get("width", 1280)
                assert type(height) is int and type(width) is int and min(height, width) >= 256 and height % 32 == width % 32 == 0
                folder = run / "videos" / identity
                folder.mkdir(parents=True, exist_ok=True)
                assert spec["exclusive_gpus"] is True

                depth = load_tensor(request["cache"]["depth"])["normalized_mode"].to(device)
                refs = load_tensor(request["cache"]["reference"])
                text = load_tensor(request["cache"]["text"])
                visibility = (
                    load_tensor(request["cache"]["visibility"])["visibility"].to(device)
                    if request.get("video_reference")
                    else torch.zeros_like(depth[:, :1])
                )
                controls = pack_control(depth, visibility, torch.zeros_like(depth))[None]
                reference = [refs[k].to(device) for k in sorted(refs)]
                kinds = ["image", "video"] if request["first_image_reference"] else ["video"]
                assert len(reference) == len(kinds)
                assert tuple(depth.shape) == (1, 24, 37, height // 16, width // 16)
                assert tuple(reference[-1].shape[:3]) == (1, 24, 37) and all(x % 2 == 0 for x in reference[-1].shape[-2:])

                freeze(
                    folder / "inputs.json",
                    dict(
                        **request,
                        control_mode="depth_visibility_zero_rgb",
                        reference_mode="composite" if request.get("video_reference") else "white",
                        config_sha256=config_sha,
                        checkpoint=spec["checkpoint"],
                        request_sha256=sha(path),
                    ),
                )
                begin = time.monotonic()

                def callback(pipe, index, t, kw):
                    if index == 0 or (index + 1) % 5 == 0:
                        progress(
                            "sampling",
                            video=identity,
                            style=request["style_label"],
                            denoise_step=index + 1,
                            completed_videos=len(gallery),
                        )
                    assert torch.isfinite(kw["latents"]).all()
                    return kw

                generation = dict(
                    prompt=None,
                    prompt_embeds=text["prompt_embeds"],
                    text_token_tags=text["text_token_tags"],
                    normalized_references=[SimpleNamespace(kind=k, has_audio=False) for k in kinds],
                    condition_latents=reference,
                    audio_condition_latents=[],
                    attention_kwargs=dict(depth_control_rows=controls, depth_target_rows=controls.shape[1], depth_control_scale=1.0),
                    height=height,
                    width=width,
                    num_frames=124,
                    num_inference_steps=request.get("steps", 40),
                    guidance_scale=1.0,
                    flow_shift=float(config.get("video_shift", 12.0)),
                    audio_flow_shift=float(config.get("audio_flow_shift", 3.0)),
                    generator=torch.Generator(device=device).manual_seed(request["seed"]),
                    output_type="pt",
                    callback_on_step_end=callback,
                )
                assert request.get("first_frame_condition", False) is False
                result = pipe(**generation)
                values = result.videos[0].permute(0, 2, 3, 1).clamp(0, 1).mul(255).round().byte().cpu().numpy()
                assert values.shape == (124, height, width, 3)
                encode(folder / "generated.mp4", values, preview=True)
                encode(folder / "generated.mkv", values)
                checked = validate_video(folder / "generated.mp4", width=width, height=height)
                Image.fromarray(values[0]).save(folder / "first.png")
                Image.fromarray(values[-1]).save(folder / "last.png")

                item = dict(
                    world=world,
                    execution_backend="local",
                    peak_memory_allocated_bytes=torch.cuda.max_memory_allocated(),
                    id=identity,
                    chunk=request["chunk"],
                    chain_id=request.get("chain_id"),
                    start=request["case"]["start"],
                    style_id=request["style_id"],
                    style_label=request["style_label"],
                    prompt=request["prompt"],
                    first_image_reference=request["first_image_reference"],
                    image_reference_role=request.get("image_reference_role"),
                    image_reference=str(Path(request["image_reference"]).relative_to(run)) if request.get("image_reference") else None,
                    reference_kinds=kinds,
                    first_frame_condition=False,
                    first_frame=str(Path(request["image_reference"]).relative_to(run)) if request.get("image_reference_role") == "target_first_frame" else None,
                    video=str((folder / "generated.mp4").relative_to(run)),
                    video_sha256=checked["sha256"],
                    lossless_sha256=sha(folder / "generated.mkv"),
                    config_sha256=config_sha,
                    seed=request["seed"],
                    steps=request.get("steps", 40),
                    frames=124,
                    width=width,
                    height=height,
                    seconds=time.monotonic() - begin,
                    inputs_sha256=sha(folder / "inputs.json"),
                )
                freeze(folder / "complete.json", item)
                gallery.append(item)
                save(run / "gallery.json", dict(videos=gallery))
                del result, generation, values, depth, refs, text, reference, controls, visibility
                gc.collect()
                torch.cuda.empty_cache()
    except Exception as error:
        progress("failed", error=repr(error))
        save(run / "failure.json", dict(error=repr(error), at=time.time()))
        rpc.exchange(dict(op="failed", error=str(error)))
        raise


if __name__ == "__main__":
    main()
