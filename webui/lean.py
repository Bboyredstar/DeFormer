"""Low-memory DeFormer inference for machines without a large CUDA GPU.

The stock forward pass runs attention over every row at once and decodes all 12 stems in one
batch; on Apple GPUs that needs tens of GB. The rows and stems are independent batch items, so
processing them in slices gives the same result with a small, bounded amount of memory.
"""
import types

import torch
import torch.nn.functional as F

from deformer.model.layers import ResidualAttention, ResidualMLP


def _run_sliced(fn, x, step):
    """Apply fn to slices of x's first axis, writing into one output buffer."""
    if step >= x.shape[0]:
        return fn(x)
    out = None
    for start in range(0, x.shape[0], step):
        part = fn(x[start:start + step])
        if out is None:
            out = part.new_empty((x.shape[0], *part.shape[1:]))
        out[start:start + step] = part
        del part
        if x.device.type == "mps":
            # MPS queues work asynchronously and keeps every slice's scratch memory until it has run.
            torch.mps.synchronize()
    return out


def _sliced_attention(self, x):
    # Bound the attention matrix: rows * heads * tokens^2 elements per slice.
    step = max(1, int(self.max_elements // (self.attn.num_heads * x.shape[1] ** 2)))
    return _run_sliced(lambda part: ResidualAttention.forward(self, part), x, step)


def _sliced_mlp(self, x):
    flat = x.reshape(-1, x.shape[-1])
    return _run_sliced(lambda part: ResidualMLP.forward(self, part), flat, 16384).view_as(x)


def make_lean(model, amp_dtype=None, max_elements=1.5e8):
    """Patch `model` in place; `amp_dtype` optionally enables autocast for the network body."""

    def forward(self, mix):
        B, _, L = mix.shape
        assert B == 1 and L == self.cfg.segment_samples
        spec = self._stft(F.pad(mix, (0, self.cfg.stft_padding())))
        with torch.autocast(mix.device.type, dtype=amp_dtype or torch.float16, enabled=amp_dtype is not None):
            latent, levels = self._encode(spec)
            slots = self.bottleneck(latent)[0]                      # [K, Fr, T, C]
            specs = []
            for k, slot in enumerate(slots):
                x = slot.permute(2, 0, 1)[None]
                for i, (fusion, (skip, sizes, sizes_in)) in enumerate(zip(self.fusions, reversed(levels))):
                    up = self.upsamplers[i]
                    up = up.slots[k] if hasattr(up, "slots") else up  # last stage: one readout per stem
                    x = up(fusion(x, skip), sizes, sizes_in)
                specs.append(x)
        return self._istft(torch.cat(specs), 1)[..., :L]

    for module in model.modules():
        if isinstance(module, ResidualAttention):
            module.max_elements = max_elements
            module.forward = types.MethodType(_sliced_attention, module)
        elif isinstance(module, ResidualMLP):
            module.forward = types.MethodType(_sliced_mlp, module)
    model.forward = types.MethodType(forward, model)
    return model
