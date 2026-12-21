"""Resident encoders kept loaded alongside DiT; rank 0 dispatches one case at a time."""
import gc
import time
from pathlib import Path
from types import SimpleNamespace

import torch
import torch.distributed as dist
from PIL import Image

from artifacts import freeze, read, save, sha
from continuation_inputs import validate_feedback, visibility
from encoder import Encoder, cache
import rpc
import text_heads
from videox_fun.pipeline.pipeline_minimax_h3 import (
    MiniMaxH3ImageReference,
    MiniMaxH3Pipeline,
    MiniMaxH3VideoReference,
    normalize_ref2va_references,
)


class ResidentEncoding:
    def __init__(self, run, device, mesh):
        self.run, self.device = run, device
        self.world = dist.get_world_size()
        self.text = Encoder(device, "text")
        self.text.context.text_encoder.requires_grad_(False)
        self.parallel = text_heads.install(self.text.context.text_encoder, mesh=mesh)
        gc.collect()
        torch.cuda.empty_cache()

    def attach_vae(self, vae):
        self.vae = object.__new__(Encoder)
        self.vae.device = self.device
        self.vae.kind = "vae"
        self.vae.native = MiniMaxH3Pipeline
        self.vae.vae = vae
        audio = torch.nn.Identity()
        audio.config = SimpleNamespace(latents_mean=[0.0] * 32, latents_std=[1.0] * 32)
        self.vae.context = SimpleNamespace(
            vae=vae, audio_vae=audio, vae_frames_per_chunk=17, vae_latents_per_chunk=5
        )

    def references(self, request, for_vae: bool = False):
        video = (
            request["video_reference"]["path"]
            if for_vae and request.get("video_reference")
            else request["case"]["white"]
        )
        refs = [MiniMaxH3VideoReference.from_file(video)]
        if request["first_image_reference"]:
            assert sha(request["image_reference"]) == request["image_reference_sha256"]
            refs.insert(0, MiniMaxH3ImageReference(image=Image.open(request["image_reference"]).convert("RGB")))
        return normalize_ref2va_references(refs, 124, 32000)

    def text_request(self, request):
        return self.text.text(request["prompt"], self.references(request))

    def encode_case(self, request, progress):
        assert dist.get_rank() == 0
        identity = request["id"]
        out = self.run / "encoding" / identity
        if request.get("image_reference"):
            Path(request["image_reference"]).relative_to(self.run)
        approval = Path(request.get("approved_prompts_manifest", str(self.run / "prompts-approved.json")))
        assert approval.resolve().is_relative_to(self.run)
        approved = read(approval)
        assert approved["review_passed"] and sha(approval) == request["approved_prompts_sha256"]
        assert request["prompt"] == approved["wrapped_prompt"]
        assert type(request["seed"]) is int and 0 <= request["seed"] < 2**63 and 1 <= request.get("steps", 40) <= 100
        for key in ("white", "depth"):
            assert sha(request["case"][key]) == request["case"][key + "_sha256"]
        validate_feedback(request)

        refs = self.references(request, for_vae=True)
        outputs, timings = {}, {}

        def store(kind, writer, source):
            begin = time.monotonic()
            result = cache(
                self.run / "encoded4",
                dict(
                    kind=kind,
                    source=source,
                    world=self.world,
                    parallel_sha256=sha(Path(__file__).with_name("text_heads.py")),
                ),
                writer,
            )
            timings[kind] = time.monotonic() - begin
            return result

        progress("encoding_vae_4", video=identity)
        outputs["depth"] = store(
            "depth", lambda: self.vae.posterior(request["case"]["depth"]), request["case"]["depth_sha256"]
        )
        outputs["reference"] = store(
            "reference",
            lambda: self.vae.reference(refs),
            [
                request["video_reference"]["sha256"]
                if request.get("video_reference")
                else request["case"]["white_sha256"],
                request.get("image_reference_sha256"),
            ],
        )
        if request.get("video_reference"):
            outputs["visibility"] = store(
                "visibility",
                lambda: visibility(request["coverage"]["path"]),
                request["coverage"]["sha256"],
            )

        progress("encoding_multimodal_text_4", video=identity)

        def text_writer():
            rpc.exchange(dict(op="encode_text", request=request))
            return self.text_request(request)

        outputs["text"] = store(
            "text",
            text_writer,
            [request["prompt"], request["case"]["white_sha256"], request.get("image_reference_sha256")],
        )

        completed = dict(request, cache=outputs)
        freeze(self.run / "requests" / f"{identity}.json", completed)
        freeze(
            out / "complete.json",
            dict(at=time.time(), request=identity, world=self.world, timings=timings, text_parallel=self.parallel),
        )
        save(
            self.run / "encode-status.json",
            dict(stage="complete", completed=1, case=identity, at=time.time(), world=self.world),
        )
