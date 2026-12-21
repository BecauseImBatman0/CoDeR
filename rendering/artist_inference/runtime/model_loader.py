"""Pure-inference MiniMax-H3 Ref2VA + ControlNet-Union + LoRA model loader (FSDP4)."""
import math
import re
from pathlib import Path

import bootstrap  # noqa: F401
import torch
import torch.distributed as dist
from torch.distributed.fsdp import fully_shard, MixedPrecisionPolicy
from torch.distributed.tensor import DTensor, Shard
from safetensors import safe_open

from artifacts import read
from hybrid import MiniMaxH3RefDepthTransformer
from videox_fun.pipeline.pipeline_minimax_h3 import patchify_video_latents


def is_control(name: str) -> bool:
    return name.startswith(("control_blocks.", "control_proj_in."))


def is_artist_weight(name: str) -> bool:
    return is_control(name) or ".lora_A." in name or ".lora_B." in name


def configure_lora(model, rank: int = 128, alpha: int = 64) -> None:
    """Inject LoRA adapters into main-stack attention and FFN linear layers."""
    from peft import LoraConfig, inject_adapter_in_model

    modules = [
        name
        for name, m in model.named_modules()
        if isinstance(m, torch.nn.Linear)
        and name.startswith("transformer_blocks.")
        and (".attn.to_" in name or ".ff." in name)
    ]
    assert modules and not any(is_control(n) for n in modules)
    model.requires_grad_(False)
    inject_adapter_in_model(
        LoraConfig(
            r=rank,
            lora_alpha=alpha,
            lora_dropout=0.0,
            target_modules="^(?:" + "|".join(map(re.escape, modules)) + ")$",
        ),
        model,
    )
    model.requires_grad_(False)


def pack_control(depth, visible, known=None, patch_size=(1, 2, 2)):
    """Pack ControlNet-Union input rows: depth (24ch) + visibility mask (1ch) + zero RGB (24ch)."""
    if depth.ndim != 5 or depth.shape[:2] != (1, 24) or not torch.isfinite(depth).all():
        raise ValueError("Expected finite B=1, C=24 depth latents")
    if visible is None or visible.shape != depth[:, :1].shape:
        raise ValueError("Visibility must align with depth latent T/H/W")
    if not torch.isfinite(visible).all() or visible.min() < 0 or visible.max() > 1:
        raise ValueError("Visibility must be finite and in [0, 1]")
    if known is not None and (
        known.shape != depth.shape or not torch.isfinite(known).all() or torch.count_nonzero(known)
    ):
        raise ValueError("ControlNet RGB channels must be zero; pass color references via Ref2VA")
    rgb = patchify_video_latents(depth, patch_size)
    mask = patchify_video_latents(visible.to(depth), patch_size)
    return torch.cat((rgb, mask, torch.zeros_like(rgb)), dim=-1)


def _rank_slice(param):
    local = param.to_local() if isinstance(param, DTensor) else param
    start, end = 0, param.shape[0]
    if isinstance(param, DTensor):
        assert len(param.placements) == 1 and isinstance(param.placements[0], Shard) and param.placements[0].dim == 0
        chunk = math.ceil(param.shape[0] / param.device_mesh.size())
        rank = param.device_mesh.get_local_rank()
        start = min(rank * chunk, param.shape[0])
        end = min(start + chunk, param.shape[0])
    return local, start, end


def _load_base_weights(model, config: dict) -> None:
    root = Path(config["model_root"]) / "transformer_ref"
    index = read(root / "diffusion_pytorch_model.safetensors.index.json")["weight_map"]
    union_path = config.get("union_weights")
    handles = {}
    try:
        for name, param in model.named_parameters():
            local, start, end = _rank_slice(param)
            if ".lora_" in name or (is_control(name) and not union_path):
                value = torch.zeros(tuple(local.shape), dtype=local.dtype)
            else:
                native = name.replace(".base_layer.", ".")
                shard_path = str(union_path if is_control(name) else (root / index[native]))
                if shard_path not in handles:
                    handles[shard_path] = safe_open(shard_path, framework="pt", device="cpu")
                source = handles[shard_path].get_slice(native)
                assert tuple(source.get_shape()) == tuple(param.shape), (name, source.get_shape(), param.shape)
                value = source[start:end]
            assert local.shape == value.shape
            with torch.no_grad():
                local.copy_(value)
    finally:
        handles.clear()
    model.rope.inv_freq = model.rope._compute_inv_freq(device=next(model.parameters()).device)


def build_model(config: dict, device, mesh):
    """Build FSDP-sharded eval-mode MiniMax-H3 Ref2VA + ControlNet-Union + LoRA model."""
    settings = {
        k: v
        for k, v in read(Path(config["model_root"]) / "transformer_ref/config.json").items()
        if not k.startswith("_")
    }
    settings.update(
        control_blocks_places=config.get("control_blocks_places", [0, 10, 20, 30, 40]),
        control_in_dim=config.get("control_in_dim", 49),
        control_apply_audio=False,
    )
    with torch.device("meta"):
        model = MiniMaxH3RefDepthTransformer(**settings)
    model.to(dtype=torch.bfloat16)
    for name, module in model.named_modules():
        if any(k in name for k in model._keep_in_fp32_modules) or name in ("control_blocks", "control_proj_in"):
            module.to(dtype=torch.float32)

    if config.get("lora", True):
        configure_lora(model, config.get("lora_rank", 128), config.get("lora_alpha", 64))
    else:
        model.requires_grad_(False)

    for name, param in model.named_parameters():
        if is_artist_weight(name):
            param.data = param.data.float()

    mp = MixedPrecisionPolicy(
        param_dtype=torch.bfloat16,
        reduce_dtype=torch.float32,
        cast_forward_inputs=False,
    )
    for block in list(model.transformer_blocks) + list(model.control_blocks):
        fully_shard(block, mesh=mesh, reshard_after_forward=True, mp_policy=mp)
    fully_shard(model.control_proj_in, mesh=mesh, reshard_after_forward=True)
    fully_shard(model, mesh=mesh, reshard_after_forward=True)

    model.to_empty(device=device)
    _load_base_weights(model, config)
    model.eval()
    return model


def load_checkpoint(model, path) -> None:
    """Load sharded safetensors (or legacy DCP) CoDeR Artist weights into FSDP shards."""
    root = Path(path)
    index_files = sorted(root.glob("*.safetensors.index.json")) if root.is_dir() else []
    single_st = root if (root.is_file() and root.suffix == ".safetensors") else None
    if not single_st and root.is_dir() and not index_files:
        st_files = sorted(root.glob("*.safetensors"))
        if len(st_files) == 1:
            single_st = st_files[0]

    if index_files or single_st:
        if index_files:
            weight_map = {k: root / v for k, v in read(index_files[0])["weight_map"].items()}
        else:
            with safe_open(str(single_st), framework="pt", device="cpu") as f:
                weight_map = {k: single_st for k in f.keys()}

        handles = {}
        loaded = 0
        try:
            for name, param in model.named_parameters():
                if not is_artist_weight(name):
                    continue
                assert name in weight_map, f"Missing Artist weight in checkpoint: {name}"
                shard_path = str(weight_map[name])
                if shard_path not in handles:
                    handles[shard_path] = safe_open(shard_path, framework="pt", device="cpu")
                local, start, end = _rank_slice(param)
                source = handles[shard_path].get_slice(name)
                assert tuple(source.get_shape()) == tuple(param.shape), (name, source.get_shape(), param.shape)
                value = source[start:end]
                assert local.shape == value.shape
                with torch.no_grad():
                    local.copy_(value)
                loaded += 1
        finally:
            handles.clear()
        assert loaded > 0 and loaded == len(weight_map), (loaded, len(weight_map))
        dist.barrier()
        return

    # Optional fallback for legacy PyTorch DCP format
    import torch.distributed.checkpoint as dcp
    from torch.distributed.checkpoint.state_dict import get_model_state_dict, set_model_state_dict, StateDictOptions

    ckpt_dir = (root / "distributed") if (root / "distributed").is_dir() else root
    for name, param in model.named_parameters():
        param.requires_grad_(is_artist_weight(name))
    options = StateDictOptions(ignore_frozen_params=True, strict=False)
    state = {"model": get_model_state_dict(model, options=options)}
    assert state["model"] and all(is_artist_weight(n) for n in state["model"])
    dcp.load(state, checkpoint_id=ckpt_dir)
    set_model_state_dict(model, state["model"], options=options)
    model.requires_grad_(False)
    dist.barrier()


def build_pipeline(model, vae, config: dict, device):
    """Assemble MiniMax-H3 inference pipeline wrapping the distributed transformer."""
    import sys

    sys.path.append(str(bootstrap.dependency("refdepth32")))
    from rpc import CollectiveTransformer
    from videox_fun.models import AutoencoderKLMiniMaxH3Audio
    from videox_fun.pipeline.pipeline_minimax_h3 import MiniMaxH3Pipeline
    from videox_fun.utils import MiniMaxH3Scheduler

    root = config["model_root"]
    audio = (
        AutoencoderKLMiniMaxH3Audio.from_pretrained(root, subfolder="audio_vae", low_cpu_mem_usage=True)
        .eval()
        .to(device)
    )
    return MiniMaxH3Pipeline(
        vae=vae,
        audio_vae=audio,
        text_encoder=None,
        tokenizer=None,
        processor=None,
        transformer=CollectiveTransformer(model),
        scheduler=MiniMaxH3Scheduler.from_pretrained(root, subfolder="scheduler"),
        audio_scheduler=MiniMaxH3Scheduler.from_pretrained(root, subfolder="audio_scheduler"),
    )
