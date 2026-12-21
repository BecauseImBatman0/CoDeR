"""MiniMax-H3 Ref2VA transformer with target-video ControlNet depth/visibility residuals."""
import math
from contextlib import nullcontext
import torch.utils.checkpoint

import torch
from torch.nn import functional as F

from videox_fun.models.minimax_h3_transformer3d import (
    MINIMAX_H3_MODALITY_NUM,
    MiniMaxH3TransformerOutput,
)
from videox_fun.models.minimax_h3_transformer3d_control import MiniMaxH3ControlTransformer3DModel
from videox_fun.pipeline.pipeline_minimax_h3 import MiniMaxH3Pipeline, align_num_frames, video_latent_num_frames
from videox_fun.pipeline.pipeline_minimax_h3_control import MiniMaxH3ControlPipeline


class MiniMaxH3RefDepthTransformer(MiniMaxH3ControlTransformer3DModel):
    """Reuse trained control blocks, aligning depth only with generated video rows."""

    def forward(
        self,
        hidden_states,
        audio_hidden_states,
        encoder_hidden_states,
        timestep,
        timestep_indices,
        token_tags,
        position_ids,
        video_indices,
        audio_indices,
        text_indices,
        attention_kwargs=None,
        return_dict=True,
    ):
        options = dict(attention_kwargs or {})
        control_rows = options.pop('depth_control_rows', None)
        context_scale = float(options.pop('depth_control_scale', 1.0))
        target_rows = options.pop('depth_target_rows', None)
        if not math.isfinite(context_scale) or context_scale < 0:
            raise ValueError('Depth control scale must be finite and nonnegative')
        if control_rows is None or context_scale == 0:
            # Exact native path, including bypassing the control branch entirely.
            return super().forward(
                hidden_states, audio_hidden_states, encoder_hidden_states,
                timestep, timestep_indices, token_tags, position_ids,
                video_indices, audio_indices, text_indices,
                control_rows=None, attention_kwargs=options or None, return_dict=return_dict,
            )
        if options.pop('scale', 1.0) != 1.0 or options:
            raise ValueError('Use fixed adapter scale 1 and explicit V5 control options')
        if self.control_apply_audio:
            raise ValueError('This pilot requires control_apply_audio=False')

        sequence_length = position_ids.shape[0]
        if position_ids.ndim != 2 or position_ids.shape[-1] != 3:
            raise ValueError('position_ids must have shape (sequence_length, 3)')
        if token_tags.shape != (sequence_length,) or timestep_indices.shape != (sequence_length,):
            raise ValueError('Packed sequence tags and timestep indices do not match')
        if hidden_states.shape[1] != video_indices.numel():
            raise ValueError('Video latents and packed video indices disagree')
        if (control_rows.ndim != 3 or control_rows.shape[0] != hidden_states.shape[0]
                or control_rows.shape[1] != target_rows
                or not 0 < control_rows.shape[1] <= video_indices.numel()
                or control_rows.shape[2] != self.control_proj_in.in_features):
            raise ValueError('Depth rows must match the generated video and trained control projection width')

        # Native Ref2VA packs reference video rows first and generated rows last
        # in video_indices. Reference resolutions need not match target geometry.
        target_video_indices = video_indices[-control_rows.shape[1]:]

        # Same projections, rotary coordinates and per-row noise levels as the
        # upstream base/control transformers. No repacking or altered clocks.
        video_embeds = self.proj_in(hidden_states.to(self.proj_in.weight.dtype))
        audio_embeds = self.audio_proj_in(audio_hidden_states.to(self.audio_proj_in.weight.dtype))
        text_embeds = self.context_embedder(encoder_hidden_states.to(self.context_embedder.weight.dtype))
        text_embeds = self.token_refiner(text_embeds)
        packed = text_embeds.new_zeros((text_embeds.shape[0], sequence_length, text_embeds.shape[-1]))
        packed = packed.index_copy(1, text_indices, text_embeds)
        packed = packed.index_copy(1, video_indices, video_embeds.to(text_embeds.dtype))
        packed = packed.index_copy(1, audio_indices, audio_embeds.to(text_embeds.dtype))
        temb = self.time_proj(timestep)
        temb = self.time_embedder(temb.to(self.time_embedder.linear_1.weight.dtype)).to(packed.dtype)
        adaln_indices = timestep_indices * MINIMAX_H3_MODALITY_NUM + token_tags.clamp(min=0)
        is_pad = token_tags < 0
        attention_mask = is_pad[None, :] == is_pad[:, None] if bool(is_pad.any()) else None

        # Keep the native reference, text and audio features in the control
        # stream. Only target video positions receive projected depth features.
        control_embeds = self.control_proj_in(control_rows.to(self.control_proj_in.weight.dtype))
        c = packed.index_copy(1, target_video_indices, control_embeds.to(text_embeds.dtype))
        keep = torch.zeros(sequence_length, dtype=packed.dtype, device=packed.device)
        keep[target_video_indices] = 1
        valid_length = None
        if self.sp_world_size > 1:
            if attention_mask is not None:
                raise ValueError('Distributed RefDepth requires a padless native packed sequence')
            pad = (-sequence_length) % self.sp_world_size
            packed = F.pad(packed, (0, 0, 0, pad))
            c = F.pad(c, (0, 0, 0, pad))
            keep = F.pad(keep, (0, pad))
            position_ids = F.pad(position_ids, (0, 0, 0, pad))
            adaln_indices = F.pad(adaln_indices, (0, pad))
            valid_length = sequence_length
        rotary_emb = self.rope(position_ids)
        if self.sp_world_size > 1:
            count = packed.shape[1] // self.sp_world_size
            rows = slice(self.sp_world_rank * count, (self.sp_world_rank + 1) * count)
            packed, c, keep = packed[:, rows], c[:, rows], keep[rows]
            adaln_indices = adaln_indices[rows]
            rotary_emb = (rotary_emb[0][rows], rotary_emb[1][rows])
        for layer in self.control_blocks:
            with torch.autograd.graph.save_on_cpu() if self.gradient_checkpointing_save_on_cpu else nullcontext():
                args = (c, packed, temb, adaln_indices, rotary_emb, attention_mask, valid_length)
                c = torch.utils.checkpoint.checkpoint(layer, *args, use_reentrant=False) if torch.is_grad_enabled() and self.gradient_checkpointing else layer(*args)

        # Inject residuals only into generated video positions. Zero padding the
        # reference's control pixels would not achieve this: projection biases
        # and attention can produce nonzero skips even for all-zero input rows.
        hints = torch.unbind(c)[:-1]
        hints = tuple(h * keep[None, :, None].to(device=h.device, dtype=h.dtype) for h in hints)
        hidden = packed
        for block in self.transformer_blocks:
            with torch.autograd.graph.save_on_cpu() if self.gradient_checkpointing_save_on_cpu else nullcontext():
                args = (hidden, temb, adaln_indices, rotary_emb, attention_mask, valid_length, hints, context_scale)
                hidden = torch.utils.checkpoint.checkpoint(block, *args, use_reentrant=False) if torch.is_grad_enabled() and self.gradient_checkpointing else block(*args)
        if self.sp_world_size > 1:
            hidden = self.all_gather(hidden.contiguous(), dim=1)[:, :sequence_length]
        hidden = self.norm_out(hidden, temb, timestep_indices).to(self.proj_out.weight.dtype)
        video_output = self.proj_out(hidden).index_select(1, video_indices)
        audio_output = self.audio_proj_out(hidden).index_select(1, audio_indices)
        if not return_dict:
            return video_output, audio_output
        return MiniMaxH3TransformerOutput(sample=video_output, audio_sample=audio_output)
