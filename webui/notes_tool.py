"""Rhythm and note detection. Runs in its own Python environment, started by server.py as a separate process.

    python notes_tool.py rhythm MIX.flac OUT.json        Beat This!  -> beat and downbeat times
    python notes_tool.py notes STEM.flac OUT.json NAME [less|normal|more] [song|drums]   Dettato  -> notes in seconds

The current directory must hold the `dettato` and `beat_this` checkouts and a `weights` folder.
"""
import json
import os
import sys
import warnings
from pathlib import Path
from types import SimpleNamespace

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


# Dettato often writes one hit under two neighbouring General MIDI numbers (42 and 44, 38 and 40).
# A pedal hi-hat (44) stays one only where no other hi-hat sounds at the same time, see hits().
KIT = {35: 36, 37: 38, 39: 38, 40: 38, 53: 51, 59: 51, 52: 49, 55: 49, 57: 49, 48: 50, 45: 47, 41: 43}
KIT.update({n: n for n in (36, 38, 42, 44, 46, 51, 49, 50, 47, 43)})


def ringing(wav, rate, times):
    """How loud each hi-hat stays until the next one, in dB below its attack, above 7 kHz where little else sounds."""
    spectrum = np.fft.rfft(wav)
    spectrum[: int(7000 * len(wav) / rate)] = 0
    power = np.fft.irfft(spectrum, len(wav)) ** 2
    size = rate // 100
    level = np.sqrt(np.convolve(power, np.ones(size) / size, "same"))
    out = []
    for t in times:
        end = min([n for n in times if n > t + 0.045][:1] + [t + 0.4])
        part = lambda a, b: level[int(a * rate): max(int(a * rate) + 1, int(b * rate))]  # noqa: E731
        attack, tail = part(t, t + 0.04), part(t + 0.06, end - 0.015)
        silent = not len(attack) or not len(tail) or attack.max() < 1e-5
        out.append(None if silent else round(float(20 * np.log10(np.median(tail) / attack.max() + 1e-6)), 1))
    return dict(zip(times, out))


def hits(tracks, wav, rate):
    """Every hit with its strength and, for hi-hats, how it rings. The drum rules in the browser use both."""
    found = sorted((float(on), KIT[int(p)], float(v)) for t in tracks if t.is_drum for on, _, p, v in t.notes if int(p) in KIT)
    stick = [on for on, drum, _ in found if drum in (42, 46)]
    found = [h for h in found if h[1] != 44 or not any(abs(h[0] - on) <= 0.045 for on in stick)]
    last, out = {}, []
    for on, drum, strength in found:
        if on - last.get(drum, -1) > 0.045:
            out.append({"on": round(on, 3), "off": round(on + 0.1, 3), "p": drum, "v": round(strength)})
            last[drum] = on
    ring = ringing(wav, rate, sorted({h["on"] for h in out if h["p"] in (42, 44, 46)}))
    for h in out:
        if ring.get(h["on"]) is not None and h["p"] in (42, 44, 46):
            h["ring"] = ring[h["on"]]
    return out


# How sure the model has to be of a drum hit, of a pitched note it checks, and of one it adds on checking.
# Compared on Flypaper: "less" only left notes out, "more" added some and kept the others (one drum hit moved by 20-40 ms).
SUSPECTED = 0.2       # how sure the model has to be before a stroke it left out is checked by ear, see kit.py
SENSITIVITY = {"less": (0.7, 0.55, 0.75), "normal": None, "more": (0.3, 0.3, 0.5)}


def other_kit(sound, sensitivity):
    """Only the drum model, then the corrections for an electronic kit."""
    from dettato.drums import DrumTranscriber
    from kit import correct
    model = DrumTranscriber.from_pretrained(device())
    levels = {"less": 0.7, "normal": model.th_kit, "more": 0.3}

    def heard(threshold):
        model.th_kit = threshold
        found = [(h["onset"], h["offset"], h["pitch"], h["velocity"] * 127) for h in model.transcribe(sound)]
        return hits([SimpleNamespace(is_drum=True, notes=found)], sound, 44100)
    return correct(heard(levels[sensitivity]), heard(SUSPECTED), sound, 44100)


def recording(path, sensitivity):
    """The hits in a recording of drums alone: from the net that knows the user's kit, or for another kit from the drum model."""
    import pads
    from dettato import audio
    sound = audio.load(str(path)).at(44100)
    out = pads.heard(sound, {"less": 0.7, "normal": 0.5, "more": 0.3}[sensitivity])
    if out is None:
        out = other_kit(sound, sensitivity)
    ring = ringing(sound, 44100, sorted({h["on"] for h in out if h["p"] in (42, 44, 46)}))
    for h in out:
        h.pop("ring", None)
        if h["p"] in (42, 44, 46) and ring.get(h["on"]) is not None:
            h["ring"] = ring[h["on"]]
    return sorted(out, key=lambda h: (h["on"], h["p"]))


def notes(path, name, sensitivity="normal", kind="song"):
    if kind == "drums":
        return {"notes": [{"id": i, **n} for i, n in enumerate(recording(path, sensitivity))], "sensitivity": sensitivity}
    from dettato import Dettato
    model = Dettato.from_pretrained(device())
    if SENSITIVITY[sensitivity]:
        model.drums.th_kit, model.repairer.keep_th, model.repairer.insert_th = SENSITIVITY[sensitivity]
    result = model.transcribe(path)
    wav, rate = sf.read(path, dtype="float32", always_2d=True)
    wav = wav.mean(1)
    out = hits(result.tracks, wav, rate) if name == "drums" else []
    for track in [] if name == "drums" else result.tracks:
        if track.is_drum:
            continue
        for on, off, pitch, strength in track.notes:
            note = {"on": round(float(on), 3), "off": round(float(off), 3), "p": int(pitch), "v": round(float(strength))}
            if name in SINGLE_VOICE and unsure(wav, rate, on, off, pitch, name):
                note["low"] = True
            out.append(note)
    out.sort(key=lambda n: (n["on"], n["p"]))
    return {"notes": [{"id": i, **n} for i, n in enumerate(out)], "sensitivity": sensitivity}


if __name__ == "__main__":
    kind, source, target = sys.argv[1:4]
    result = rhythm(source) if kind == "rhythm" else notes(source, *sys.argv[4:7])
    Path(target).write_text(json.dumps(result))
