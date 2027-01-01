"""The corrections for an electronic kit, on made-up sounds.  .venv/bin/python -m pytest webui/test_kit.py"""
import unittest

import numpy as np

from kit import correct

RATE = 44100
KICK, SNARE, FLOOR, CRASH, CLOSED, PEDAL, OPEN = 36, 38, 43, 49, 42, 44, 46


def tone(freq, db, fade, seconds=0.45):
    t = np.arange(int(seconds * RATE)) / RATE
    return 10 ** (db / 20) * np.sqrt(2) * np.sin(2 * np.pi * freq * t) * np.exp(-t / fade)


def hiss(low, high, db, fade, seconds=0.45):
    n = int(seconds * RATE)
    spectrum, freqs = np.fft.rfft(np.random.default_rng(1).normal(size=n)), np.fft.rfftfreq(n, 1 / RATE)
    spectrum[(freqs < low) | (freqs > high)] = 0
    noise = np.fft.irfft(spectrum, n)
    return 10 ** (db / 20) * noise / noise.std() * np.exp(-np.arange(n) / RATE / fade)


SOUNDS = {
    KICK: tone(50, -4, 0.05) + hiss(1500, 6000, -30, 0.01),
    SNARE: hiss(250, 900, -18, 0.05) + hiss(1500, 5000, -38, 0.05) + hiss(5000, 16000, -42, 0.05),
    FLOOR: tone(80, -24, 0.5) + tone(200, -22, 0.08),
    CRASH: hiss(3000, 6000, -37, 2) + hiss(9000, 16000, -52, 2),
    CLOSED: hiss(7000, 16000, -28, 0.02),
    OPEN: hiss(7000, 16000, -30, 1),
}


def play(*strokes, loud=1.0):
    """One stroke every half second; each is the drums that sound."""
    wav = np.random.default_rng(0).normal(size=int((len(strokes) + 1) * 0.5 * RATE)) * 1e-5
    for i, drums in enumerate(strokes):
        for drum in drums:
            start = int((0.25 + i * 0.5) * RATE)
            wav[start:start + len(SOUNDS[drum])] += SOUNDS[drum]
    return wav * loud


def hits(*strokes):
    return [{"on": 0.25 + i * 0.5, "off": 0.35 + i * 0.5, "p": p, "v": 90} for i, drums in enumerate(strokes) for p in drums]


def drums(found, count):
    return [{h["p"] for h in found if abs(h["on"] - 0.25 - i * 0.5) < 0.05} for i in range(count)]


class KitTest(unittest.TestCase):
    def check(self, played, model, want=None, loud=1.0, weak=()):
        played, model = [{KICK}] * 4 + played, [{KICK}] * 4 + model
        found = correct(hits(*model), [*hits(*model), *weak], play(*played, loud=loud), RATE)
        self.assertEqual(drums(found, len(played))[4:], want or played[4:])

    def test_a_floor_tom_is_not_a_hi_hat(self):
        self.check([{KICK, FLOOR}, {SNARE}, {SNARE, FLOOR}], [{KICK, CLOSED}, {SNARE}, {SNARE, CLOSED}])

    def test_an_open_hi_hat_is_found_and_not_written_as_closed(self):
        self.check([{KICK, OPEN}, {KICK, OPEN}, {KICK, CLOSED}], [{KICK}, {KICK, CLOSED}, {KICK, CLOSED}])

    def test_a_crash_has_no_hi_hat_with_it(self):
        self.check([{KICK, CRASH}], [{KICK, CRASH, CLOSED}])

    def test_a_crash_is_found_under_a_snare(self):
        self.check([{KICK, SNARE, CRASH}], [{KICK, SNARE}])

    def test_a_quiet_recording_gives_the_same_notes(self):
        self.check([{KICK, FLOOR}, {KICK, SNARE, CRASH}, {KICK, OPEN}], [{KICK, CLOSED}, {KICK, SNARE}, {KICK}], loud=0.2)

    def test_a_missed_stroke_is_added_only_when_it_can_be_heard(self):
        weak = hits(*[set()] * 4, {FLOOR}, {CLOSED})
        self.check([{FLOOR}, set()], [set(), set()], weak=weak)

    def test_without_kicks_nothing_changes(self):
        model = hits({SNARE, CLOSED})
        self.assertEqual(correct(model, model, play({SNARE}), RATE), model)


if __name__ == "__main__":
    unittest.main()
