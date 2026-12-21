"""Opt-in, inference-only H3 hidden_states[50] adapter; never patch a live worker.

Only install on a fresh dedicated Qwen3VLForConditionalGeneration instance.
Not a general language model: hidden_states slots other than 50 are unavailable.
"""
from functools import wraps
from types import SimpleNamespace

import torch


def install(text_encoder, layer=50):
    model = text_encoder.model
    if getattr(model, '_h3_prefix_installed', False):
        raise ValueError('Adapter already installed')
    language = model.language_model
    if type(model).__name__ != 'Qwen3VLModel':
        raise TypeError('Only plain Qwen3VLModel is qualified; no FSDP/compiled wrapper')
    if text_encoder.training or model.training or language.training:
        raise ValueError('Dedicated eval-mode conditioner required')
    if not 0 < layer < len(language.layers):
        raise ValueError('Require an intermediate hidden state')
    if layer <= len(model.visual.deepstack_visual_indexes):
        raise ValueError('Capture must be after all DeepStack insertions')
    original_forward = model.forward
    original_count = len(language.layers)
    # Keep the checkpoint config intact. Replacing final norm is essential: H3
    # uses an intermediate pre-final-norm state, not truncated model output norm.
    language.layers = torch.nn.ModuleList(list(language.layers)[:layer])
    language.norm = torch.nn.Identity()

    @wraps(original_forward)
    def prefix_forward(*args, **kwargs):
        if torch.is_grad_enabled() or model.training:
            raise RuntimeError('H3 prefix adapter requires inference_mode/no_grad and eval')
        if kwargs.get('use_cache') is not False or kwargs.get('past_key_values') is not None:
            raise ValueError('KV cache is not supported')
        if kwargs.get('output_hidden_states') is not True:
            raise ValueError('Only the native H3 hidden-state request is supported')
        if kwargs.get('output_attentions') or kwargs.get('return_dict') is False:
            raise ValueError('Attention/tuple outputs are not supported')
        kwargs = dict(kwargs, output_hidden_states=False, output_attentions=False, return_dict=True)
        outputs = original_forward(*args, **kwargs)
        # Preserve the index consumed by native encode_prompt, without retaining
        # all previous activations. Never advertise this as complete hidden states.
        return SimpleNamespace(hidden_states=(None,) * layer + (outputs.last_hidden_state,))

    model.forward = prefix_forward
    model._h3_prefix_installed = True
    return {'original_layers': original_count, 'executed_layers': layer,
            'final_norm': 'identity', 'retained_hidden_states': 1,
            'training_supported': False}
