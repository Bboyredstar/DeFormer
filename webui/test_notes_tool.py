"""Hi-hats that fall together with another drum are checked against the sound.  .venv/bin/python webui/test_notes_tool.py"""
import unittest

import numpy as np

from notes_tool import check_hats

RATE = 44100
KICK, SNARE, HAT, PEDAL = 36, 38, 42, 44


def recording(strokes, bright_snare=False):
    """Kick: a low tone. Snare: noise below 6 kHz, or up to 20 kHz. Hi-hat: noise above 9 kHz."""
    noise = np.random.default_rng(1).standard_normal(RATE // 10)
    spectrum, freq = np.fft.rfft(noise), np.fft.rfftfreq(len(noise), 1 / RATE)
    fade = np.exp(-np.arange(len(noise)) / (0.02 * RATE))
    sound = {KICK: np.sin(2 * np.pi * 55 * np.arange(len(noise)) / RATE),
             SNARE: np.fft.irfft(spectrum * (freq < (20000 if bright_snare else 6000)), len(noise)),
             HAT: np.fft.irfft(spectrum * (freq > 9000), len(noise)) * 0.3}
    wav = np.zeros(int((max(t for t, _ in strokes) + 1) * RATE))
    for t, drums in strokes:
        for drum in drums:
            wav[int(t * RATE):int(t * RATE) + len(noise)] += sound[drum] * fade
    return wav


def at(times, drum):
    return [(t, drum, 80.0) for t in times]


class HatsTest(unittest.TestCase):
    alone, kicks, both = [0.5, 1.0, 1.5, 2.0], [2.5, 3.0, 3.5, 4.0], [4.5, 5.0]

    def setUp(self):
        self.wav = recording([(t, [HAT]) for t in self.alone] + [(t, [KICK]) for t in self.kicks]
                             + [(t, [KICK, HAT]) for t in self.both])
        self.real = sorted(at(self.alone, HAT) + at(self.kicks + self.both, KICK))

    def test_a_hat_the_sound_does_not_show_is_removed(self):
        found = sorted(self.real + at(self.kicks + self.both, HAT))
        self.assertEqual(check_hats(found, [], self.wav, RATE), sorted(self.real + at(self.both, HAT)))

    def test_a_hat_the_sound_shows_is_added(self):
        maybe = at(self.kicks + self.both, HAT)
        self.assertEqual(check_hats(self.real, maybe, self.wav, RATE), sorted(self.real + at(self.both, HAT)))

    def test_nothing_changes_without_hats_that_sound_alone(self):
        found = sorted(at(self.kicks, KICK) + at(self.kicks, HAT))
        self.assertEqual(check_hats(found, at(self.both, HAT), self.wav, RATE), found)

    def test_a_bright_snare_does_not_pass_for_a_hat(self):
        wav = recording([(t, [HAT]) for t in self.alone] + [(t, [SNARE]) for t in self.kicks], bright_snare=True)
        found = sorted(at(self.alone, HAT) + at(self.kicks, SNARE))
        self.assertEqual(check_hats(found, at(self.kicks, HAT), wav, RATE), found)

    def test_a_pedal_hat_is_left_alone(self):
        found = sorted(self.real + at(self.kicks, PEDAL))
        self.assertEqual(check_hats(found, [], self.wav, RATE), found)


if __name__ == "__main__":
    unittest.main()
