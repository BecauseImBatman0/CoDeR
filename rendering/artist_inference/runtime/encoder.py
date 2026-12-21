"""Pure-inference Qwen3-VL text & MiniMax-H3 VAE conditioning encoders with disk cache."""
import os
import sys
import time
from pathlib import Path
from types import MethodType, SimpleNamespace

import bootstrap
import torch
from safetensors.torch import save_file

from artifacts import digest, freeze, read, save, sha

ROOT = bootstrap.ROOT
MODEL = Path(os.environ.get("CODER_MODEL_ROOT", str(ROOT / "models/MiniMax-H3")))
sys.path.append(str(bootstrap.dependency("memory")))
sys.path.append(str(bootstrap.dependency("refdepth32")))


def cache(run, identity, writer):
    folder = Path(run) / "cache" / digest(identity)
    marker = folder / "complete.json"
    if marker.exists():
        result = read(marker)
        assert result["identity"] == identity and sha(folder / "tensors.safetensors") == result["sha256"]
        return result
    folder.mkdir(parents=True, exist_ok=True)
    try:
        (folder / "claim").mkdir()
    except FileExistsError:
        deadline = time.monotonic() + 1800
        while not marker.exists():
            if (folder / "failure.json").exists() or time.monotonic() > deadline:
                raise RuntimeError(f"Unresolved cache claim: {folder}")
            time.sleep(3)
        result = read(marker)
        assert result["identity"] == identity and sha(folder / "tensors.safetensors") == result["sha256"]
        return result
    try:
        tensors, metadata = writer()
        for tensor in tensors.values():
            assert not tensor.is_floating_point() or torch.isfinite(tensor).all()
        temp = folder / "tensors.pending.safetensors"
        save_file({k: v.detach().cpu().contiguous() for k, v in tensors.items()}, str(temp))
        temp.rename(folder / "tensors.safetensors")
        result = dict(
            identity=identity,
            tensor_path=str(folder / "tensors.safetensors"),
            sha256=sha(folder / "tensors.safetensors"),
            metadata=metadata,
        )
        freeze(marker, result)
        return result
    except Exception as exc:
        save(folder / "failure.json", {"error": repr(exc), "at": time.time()})
        raise


class Encoder:
    def __init__(self, device, kind: str):
        from videox_fun.models import (
            AutoencoderKLMiniMaxH3,
            Qwen2TokenizerFast,
            Qwen3VLForConditionalGeneration,
            Qwen3VLProcessor,
        )
        from videox_fun.pipeline.pipeline_minimax_h3 import MiniMaxH3Pipeline

        self.device = device
        self.kind = kind
        self.native = MiniMaxH3Pipeline
        self.context = SimpleNamespace()
        if kind == "vae":
            self.vae = AutoencoderKLMiniMaxH3.from_pretrained(
                str(MODEL), subfolder="vae", torch_dtype=torch.float32, low_cpu_mem_usage=True
            ).eval()
            self.vae.decoder = torch.nn.Identity()
            self.vae.to(device)
            audio = torch.nn.Identity()
            audio.config = SimpleNamespace(latents_mean=[0.0] * 32, latents_std=[1.0] * 32)
            self.context.vae = self.vae
            self.context.audio_vae = audio
            self.context.vae_frames_per_chunk = 17
            self.context.vae_latents_per_chunk = 5
        else:
            text = Qwen3VLForConditionalGeneration.from_pretrained(
                str(MODEL / "text_encoder"),
                torch_dtype=torch.bfloat16,
                low_cpu_mem_usage=True,
                attn_implementation="sdpa",
            ).eval()
            text.lm_head = torch.nn.Identity()
            from conditioner import install

            optimization = install(text)
            text.to(device)
            print({"text_optimization": optimization}, flush=True)
            self.context.text_encoder = text
            self.context.tokenizer = Qwen2TokenizerFast.from_pretrained(str(MODEL / "tokenizer"))
            self.context.processor = Qwen3VLProcessor.from_pretrained(str(MODEL / "processor"))
            for name in ("_mm_token_type_ids", "_gather_ref2va_vision_features", "_build_ref2va_presentation"):
                setattr(self.context, name, MethodType(getattr(MiniMaxH3Pipeline, name), self.context))
            self.context._sample_ref2va_condition_frames = MiniMaxH3Pipeline._sample_ref2va_condition_frames

    @torch.inference_mode()
    def posterior(self, path):
        from dataset import read_video

        values = (
            torch.from_numpy(read_video(path).copy())
            .permute(3, 0, 1, 2)[None]
            .to(self.device, dtype=torch.float32)
            .div_(255)
        )
        assert values.shape[:3] == (1, 3, 124) and all(n % 32 == 0 for n in values.shape[-2:])
        mean = torch.tensor([0.485, 0.456, 0.406], device=self.device).view(1, 3, 1, 1, 1)
        std = torch.tensor([0.229, 0.224, 0.225], device=self.device).view(1, 3, 1, 1, 1)
        values.sub_(mean).div_(std)
        with torch.autocast("cuda", dtype=torch.float16):
            p = self.vae.encode(values).latent_dist
        lm = torch.tensor(self.vae.config.latents_mean, device=self.device).view(1, -1, 1, 1, 1)
        ls = torch.tensor(self.vae.config.latents_std, device=self.device).view(1, -1, 1, 1, 1)
        return (
            dict(
                posterior_mean=p.mean.float(),
                posterior_logvar=p.logvar.float(),
                normalized_mode=(p.mean.float() - lm) / ls,
                latent_mean=lm,
                latent_std=ls,
            ),
            {"frames": 124, "kind": "native posterior"},
        )

    @torch.inference_mode()
    def reference(self, references):
        latents, audio = self.native.encode_reference_latents(self.context, references, device=self.device)
        assert not audio
        return (
            {f"reference_{i}": v for i, v in enumerate(latents)},
            {"kinds": [r.kind for r in references]},
        )

    @torch.inference_mode()
    def text(self, prompt, references):
        embeds, tags = self.native.encode_prompt(
            self.context, prompt, references=references, device=self.device, dtype=torch.bfloat16
        )
        return (
            {"prompt_embeds": embeds, "text_token_tags": tags},
            {"prompt": prompt, "reference_kinds": [r.kind for r in references], "hidden_state": 50},
        )
