"""Names the drums in a recording of one electronic kit, with a small net trained on single strokes of its pads.

The strokes were recorded one pad at a time, cut out, and put together into random music whose notes are known; the net learned
from that music. It knows this kit only, so `heard` returns None when a recording does not sound like it.
"""
from pathlib import Path

import numpy as np
import torch
from torch import nn

WEIGHTS = Path(__file__).with_name("pads.npz")
# Kick, snare, high, mid and floor tom, crash, closed and open hi-hat, pedal, ride, stack. The stack is written as a crash.
PITCHES = (36, 38, 50, 47, 43, 49, 42, 46, 44, 51, 49)
CLOSED, PEDAL = PITCHES.index(42), PITCHES.index(44)
BEFORE, AFTER, BANDS = 8, 24, 160   # frames of 10 ms around a stroke
ATTACK = 0.8                        # how much the sound has to rise
KICKS = -2.8                        # level of the low bands at the loud kicks; other recordings are moved to it
OTHER_KIT = 0.62                    # share of strokes with an unsure drum; 0.26-0.59 on this kit, 0.65 and more on others
SURE_PEDAL = 0.8                    # below this a pedal is a soft closed hi-hat


def network():
    conv = lambda a, b, size=3, **more: (nn.Conv2d(a, b, size, **more), nn.BatchNorm2d(b), nn.ReLU(), nn.MaxPool2d(2))  # noqa: E731
    return nn.Sequential(
        *conv(2, 24, (3, 7), stride=(1, 2), padding=(1, 3)), *conv(24, 48, padding=1), *conv(48, 48, padding=1),
        nn.Flatten(), nn.Dropout(0.3), nn.Linear(48 * 4 * 10, 128), nn.ReLU(), nn.Dropout(0.3), nn.Linear(128, len(PITCHES)))


def load():
    saved, nets = np.load(WEIGHTS), []
    for i in range(int(saved["nets"])):
        net = network()
        net.load_state_dict({k: torch.tensor(saved[f"{i}.{k}"]).to(v.dtype) for k, v in net.state_dict().items()})
        nets.append(net.eval())
    return nets


def attacks(spectrum):
    """The frames where a stroke begins."""
    rise = np.concatenate([[0], np.maximum(0, spectrum[2:] - spectrum[:-2]).mean(1), [0]])
    return [i for i in range(BEFORE, len(rise) - AFTER) if rise[i] > ATTACK and rise[i] == rise[max(0, i - 4):i + 5].max()]


@torch.no_grad()
def probabilities(spectrum, at):
    x = torch.tensor(np.stack([spectrum[i - BEFORE:i + AFTER] for i in at]), dtype=torch.float32).clamp(-11.5, 8)
    both = torch.stack([x / 4 + 1, (x - x[:, :BEFORE - 2].mean(1, keepdim=True)) / 4], 1)
    return np.concatenate([sum(torch.sigmoid(net(part)) for net in nets).numpy() / len(nets) for nets in [load()] for part in both.split(256)])


def heard(wav, threshold=0.5):
    """Hits in a mono recording at 44100 Hz, or None if it is another kit."""
    from dettato.drums.features import features
    spectrum = features(np.concatenate([np.zeros(4410), wav, np.zeros(13230)]).astype(np.float32))[:, :BANDS].astype(np.float32)
    at = attacks(spectrum)
    if len(at) < 8:
        return None
    spectrum = spectrum + KICKS - np.percentile(spectrum[at][:, :6].mean(1), 90)
    sure = probabilities(spectrum, at)
    if ((sure > 0.15) & (sure < 0.85)).any(1).mean() > OTHER_KIT:
        return None
    level = np.array([spectrum[i:i + 3].mean() for i in at]) * 10 / np.log(10)
    hits = []
    for i, p, loud in zip(at, sure, level):
        drums = set(np.flatnonzero(p > threshold))
        if PEDAL in drums and p[PEDAL] < SURE_PEDAL:
            drums = drums - {PEDAL} if len(drums) > 1 else {CLOSED}
        on = round(i / 100 - 0.1, 2)
        strength = round(float(np.clip(105 + 2 * (loud - np.percentile(level, 90)), 25, 127)))
        hits += [{"on": on, "off": round(on + 0.1, 2), "p": pitch, "v": strength} for pitch in sorted({PITCHES[d] for d in drums})]
    return hits
