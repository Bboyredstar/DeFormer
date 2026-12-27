"""The low-memory path must reproduce the stock DeFormer forward pass."""
import copy
import pathlib
import sys

import pytest
import torch

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from lean import make_lean  # noqa: E402

from deformer import DeFormer, DeFormerConfig  # noqa: E402


@pytest.fixture(scope="module")
def tiny():
    torch.manual_seed(0)
    cfg = DeFormerConfig(sources=["a", "b", "c"], dims=[4, 16, 32], slot_width=32, n_demix_layers=2,
                         segment_samples=44100)
    model = DeFormer(cfg).eval()
    with torch.no_grad():                       # residual branches start at zero: make them active
        for p in model.parameters():
            p.add_(0.03 * torch.randn_like(p))
    mix = torch.randn(1, 2, cfg.segment_samples) * 0.1
    with torch.no_grad():
        return model, mix, model(mix)


def test_same_output_when_sliced(tiny):
    model, mix, expected = tiny
    lean = make_lean(copy.deepcopy(model), max_elements=5e4)
    with torch.no_grad():
        assert torch.allclose(lean(mix), expected, atol=1e-5, rtol=1e-4)


@pytest.mark.skipif(not torch.backends.mps.is_available(), reason="needs an Apple GPU")
def test_half_precision_on_mps(tiny):
    model, mix, expected = tiny
    lean = make_lean(copy.deepcopy(model).to("mps"), torch.float16)
    with torch.no_grad():
        out = lean(mix.to("mps")).cpu()
    assert (out - expected).norm() / expected.norm() < 0.02
