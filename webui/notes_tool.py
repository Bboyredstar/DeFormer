"""Rhythm and note detection. Runs in its own Python environment, started by server.py as a separate process.

    python notes_tool.py rhythm MIX.flac OUT.json        Beat This!  -> beat and downbeat times
    python notes_tool.py notes STEM.flac OUT.json NAME   Dettato     -> notes in seconds

The current directory must hold the `dettato` and `beat_this` checkouts and a `weights` folder.
"""
import json
import os
import sys
import warnings
from pathlib import Path

HOME = Path.cwd()
os.environ["DETTATO_WEIGHTS"] = str(HOME / "weights")
sys.path[:0] = [str(HOME / "dettato" / "src"), str(HOME / "beat_this")]
warnings.filterwarnings("ignore")

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
import torch  # noqa: E402

BEAT_DELAY = 0.02     # Beat This! reports beats about 20 ms late (measured on a synthetic track with known beats)
SINGLE_VOICE = {"bass": (35, 300, 0.12), "vocals": (75, 900, 0.05)}      # lowest Hz, highest Hz, window in seconds


def device():
    return "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"


def rhythm(path):
    from beat_this.inference import Audio2Beats
    wav, rate = sf.read(path, dtype="float32", always_2d=True)
    beats, downbeats = Audio2Beats(str(HOME / "weights" / "beat_this-final0.ckpt"), device())(wav.mean(1), rate)
    shift = lambda times: [round(max(0.0, float(t) - BEAT_DELAY), 3) for t in times]  # noqa: E731
    return {"beats": shift(beats), "downbeats": shift(downbeats)}


def pitch_at(x, rate, low, high):
    """Pitch of one frame by autocorrelation, as a MIDI number, or None when it is not clearly pitched."""
    n = len(x)
    window = np.hanning(n)
    auto = lambda y: np.fft.irfft(abs(np.fft.rfft(y, 2 * n)) ** 2)[:n]  # noqa: E731
    r, w = auto((x - x.mean()) * window), auto(window)
    r = r / np.maximum(w, w[0] * 1e-3)
    first, last = int(rate / high), min(int(rate / low), n // 2)
    part = r[first:last]
    tops = [i for i in range(1, len(part) - 1)
            if part[i] >= part[i - 1] and part[i] >= part[i + 1] and part[i] > 0.85 * part.max()]
    if not tops or r[0] <= 0 or part[tops[0]] < 0.5 * r[0]:
        return None
    return 69 + 12 * np.log2(rate / (first + tops[0]) / 440)


def unsure(wav, rate, on, off, pitch, name):
    """A second, independent pitch check; only meaningful for stems that play one note at a time."""
    low, high, seconds = SINGLE_VOICE[name]
    size, found = int(seconds * rate), []
    for t in np.arange(on + 0.03, max(on + 0.04, off - seconds), 0.02):
        frame = wav[int(t * rate):int(t * rate) + size]
        if len(frame) == size and (p := pitch_at(frame, rate, low, high)) is not None:
            found.append(p)
    return len(found) < 2 or abs(float(np.median(found)) - pitch) > 0.6


def notes(path, name):
    from dettato import Dettato
    result = Dettato.from_pretrained(device()).transcribe(path)
    wav, rate = sf.read(path, dtype="float32", always_2d=True)
    wav, out = wav.mean(1), []
    for track in result.tracks:
        if track.is_drum:
            continue
        for on, off, pitch, _ in track.notes:
            note = {"on": round(float(on), 3), "off": round(float(off), 3), "p": int(pitch)}
            if name in SINGLE_VOICE and unsure(wav, rate, on, off, pitch, name):
                note["low"] = True
            out.append(note)
    out.sort(key=lambda n: (n["on"], n["p"]))
    return {"notes": [{"id": i, **n} for i, n in enumerate(out)]}


if __name__ == "__main__":
    kind, source, target = sys.argv[1:4]
    result = rhythm(source) if kind == "rhythm" else notes(source, sys.argv[4])
    Path(target).write_text(json.dumps(result))
