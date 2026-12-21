"""Exact inference Ulysses: pad heads to support H3's 56 heads on 16 ranks."""
import torch
import torch.distributed as dist
from torch.nn import functional as F

def gather_rows(x, dim=1):
    parts = [torch.empty_like(x) for _ in range(dist.get_world_size())]
    dist.all_gather(parts, x.contiguous())
    return torch.cat(parts, dim=dim)

def distributed_attention(q, k, v, valid_length, attention):
    world = dist.get_world_size()
    batch, local_rows, heads, dim = q.shape
    per_rank = (heads+world-1)//world
    padded_heads = world*per_rank
    values = torch.stack([F.pad(t, (0,0,0,padded_heads-heads)) for t in [q,k,v]])
    send = values.reshape(3,batch,local_rows,world,per_rank,dim).permute(3,0,1,2,4,5).contiguous()
    recv = torch.empty_like(send)
    dist.all_to_all_single(recv,send)
    full = recv.permute(1,2,0,3,4,5).reshape(3,batch,world*local_rows,per_rank,dim)
    length = valid_length if valid_length is not None else world*local_rows
    out = attention(full[0,:,:length],full[1,:,:length],full[2,:,:length],causal=False)
    out = F.pad(out,(0,0,0,0,0,world*local_rows-length))
    send = out.reshape(batch,world,local_rows,per_rank,dim).permute(1,0,2,3,4).contiguous()
    recv = torch.empty_like(send)
    dist.all_to_all_single(recv,send)
    return recv.permute(1,2,0,3,4).reshape(batch,local_rows,padded_heads,dim)[:,:,:heads]

class Processor:
    def __call__(self, attn, hidden_states, rotary_emb=None, attention_mask=None, valid_length=None):
        from videox_fun.models.minimax_h3_transformer3d import apply_minimax_h3_rotary_emb
        from videox_fun.models.attention_utils import attention
        if torch.is_grad_enabled() or attention_mask is not None:
            raise ValueError('Resident sequence parallel requires inference and padless input')
        q = attn.norm_q(attn.to_q(hidden_states).unflatten(-1,(attn.heads,-1)))
        k = attn.norm_k(attn.to_k(hidden_states).unflatten(-1,(attn.heads,-1)))
        v = attn.to_v(hidden_states).unflatten(-1,(attn.heads,-1))
        if rotary_emb is not None:
            q = apply_minimax_h3_rotary_emb(q,*rotary_emb)
            k = apply_minimax_h3_rotary_emb(k,*rotary_emb)
        out = distributed_attention(q,k,v,valid_length,attention).flatten(2,3).type_as(q)
        return attn.to_out[1](attn.to_out[0](out))

def enable(model):
    model.sp_world_size = dist.get_world_size()
    model.sp_world_rank = dist.get_rank()
    model.all_gather = gather_rows
    for b in list(model.transformer_blocks)+list(model.control_blocks):
        b.attn.set_processor(Processor())
