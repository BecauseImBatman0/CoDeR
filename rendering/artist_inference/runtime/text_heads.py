"""Qwen attention-head parallelism with native projection/MLP matrix shapes.

Keep native BF16 GEMM shapes to avoid long-prefix rounding amplification.
Attention heads run on distinct ranks; gather head outputs before native o_proj.
Language weights remain FSDP shards; native vision processing is replicated.
"""
import math
import types
from types import SimpleNamespace
import torch
import torch.distributed as dist
from transformers.models.qwen3_vl.modeling_qwen3_vl import apply_rotary_pos_emb
from transformers.integrations.sdpa_attention import sdpa_attention_forward
from torch.distributed.fsdp import fully_shard,MixedPrecisionPolicy


def install_language(language,mesh=None):
    rank,world=dist.get_rank(),dist.get_world_size()
    for layer in language.layers:
        attention=layer.self_attn
        assert attention.config.num_attention_heads%world==0
        def forward(self,hidden_states,position_embeddings,attention_mask=None,past_key_values=None,**kwargs):
            assert not torch.is_grad_enabled() and not self.training and past_key_values is None
            shape=hidden_states.shape[:-1];head_shape=(*shape,-1,self.head_dim)
            q=self.q_norm(self.q_proj(hidden_states).view(head_shape)).transpose(1,2)
            k=self.k_norm(self.k_proj(hidden_states).view(head_shape)).transpose(1,2)
            v=self.v_proj(hidden_states).view(head_shape).transpose(1,2)
            q,k=apply_rotary_pos_emb(q,k,*position_embeddings)
            count=q.shape[1]//world;start=rank*count;end=start+count
            group=self.num_key_value_groups
            assert group%count==0 or count%group==0
            left,right=start//group,math.ceil(end/group)
            context=SimpleNamespace(num_key_value_groups=count//(right-left),is_causal=self.is_causal)
            output,_=sdpa_attention_forward(context,q[:,start:end],k[:,left:right],v[:,left:right],
                                            attention_mask,dropout=0.,scaling=self.scaling)
            local=output.permute(2,0,1,3).contiguous()
            all_heads=local.new_empty((count*world,*local.shape[1:]))
            dist.all_gather_into_tensor(all_heads,local)
            result=all_heads.permute(1,2,0,3).reshape(*shape,-1).contiguous()
            return self.o_proj(result),None
        attention.forward=types.MethodType(forward,attention)
        if mesh is not None:
            fully_shard(layer,mesh=mesh,reshard_after_forward=True,
                mp_policy=MixedPrecisionPolicy(param_dtype=torch.bfloat16,reduce_dtype=torch.float32,cast_forward_inputs=False))


def install(text,mesh):
    assert text.model._h3_prefix_installed
    install_language(text.model.language_model,mesh)
    return dict(world=dist.get_world_size(),language='attention heads in parallel; native projection and MLP shapes',
                vision='native replicated',language_weights='FSDP GPU shards',hidden_state=50)
