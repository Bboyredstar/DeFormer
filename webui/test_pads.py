"""The net that knows the pads of one kit.  .venv/bin/python -m pytest webui/test_pads.py"""
import sys
from types import ModuleType

import numpy as np
import pads


def sounds(monkeypatch, spectrum):
    """Lets `heard` see this spectrum instead of one made from sound."""
    module = ModuleType("dettato.drums.features")
    module.features = lambda wav: spectrum
    for name in ("dettato", "dettato.drums"):
        monkeypatch.setitem(sys.modules, name, ModuleType(name))
    monkeypatch.setitem(sys.modules, "dettato.drums.features", module)


def strokes(count):
    quiet = np.full((count * 40 + 80, pads.BANDS), -11.0, np.float32)
    for k in range(count):
        quiet[40 + k * 40:60 + k * 40] = np.linspace(-1, -9, 20)[:, None]
    return quiet


def test_every_stroke_is_found_once():
    assert len(pads.attacks(strokes(10))) == 10


def test_the_saved_net_fits_the_code():
    spectrum = strokes(3)
    p = pads.probabilities(spectrum, pads.attacks(spectrum))
    assert p.shape == (3, len(pads.PITCHES)) and ((p >= 0) & (p <= 1)).all()


def test_a_recording_with_hardly_any_strokes_is_left_to_the_drum_model(monkeypatch):
    sounds(monkeypatch, strokes(3))
    assert pads.heard(np.zeros(44100)) is None


def test_another_kit_is_left_to_the_drum_model(monkeypatch):
    sounds(monkeypatch, strokes(12))
    monkeypatch.setattr(pads, "probabilities", lambda spectrum, at: np.full((len(at), len(pads.PITCHES)), 0.5))
    assert pads.heard(np.zeros(44100)) is None


def pedal_and(monkeypatch, other):
    """An unsure pedal stroke followed by eleven sure strokes of another drum."""
    sounds(monkeypatch, strokes(12))

    def sure(spectrum, at):
        p = np.zeros((len(at), len(pads.PITCHES)))
        p[1:, pads.PITCHES.index(other)] = 1
        p[0, pads.PEDAL] = 0.7
        return p
    monkeypatch.setattr(pads, "probabilities", sure)
    return pads.heard(np.zeros(44100))


def test_an_unsure_pedal_becomes_a_closed_hat_where_closed_hats_are_played(monkeypatch):
    hits = pedal_and(monkeypatch, 42)
    assert [h["p"] for h in hits] == [42] * 12
    assert all(25 <= h["v"] <= 127 for h in hits)


def test_an_unsure_pedal_is_left_out_where_no_closed_hat_is_played(monkeypatch):
    assert [h["p"] for h in pedal_and(monkeypatch, 44)] == [44] * 11
