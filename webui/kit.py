"""Corrects the model's drum hits in a recording of an electronic kit, by listening to what each sound leaves behind.

The model hears where something is struck, but on this kit it writes the click of a kick as a hi-hat, misses open hi-hats and
crashes under a snare, and does not know the toms. Its samples always sound the same, so levels in a few bands tell them apart.
The numbers below were measured on one recording of a Yamaha module whose part is known. Another kit needs other numbers.
"""
import numpy as np

KICK, SNARE, FLOOR, HIGH, CRASH, CLOSED, PEDAL, OPEN = 36, 38, 43, 50, 49, 42, 44, 46
HATS = (CLOSED, PEDAL, OPEN)
SAME = 0.045            # seconds; hits closer than this are one stroke
CLOSING = 0.35          # an open hi-hat is closed by foot within this time
KICK_LEVEL = -14.0      # dB, 25-65 Hz, in the recording that was measured; other levels move along with it


class Sound:
    def __init__(self, wav, rate):
        self.wav, self.rate, self.gain, self.sums = wav, rate, 0.0, {}
        self.spectrum, self.freqs = np.fft.rfft(wav), np.fft.rfftfreq(len(wav), 1 / rate)

    def level(self, low, high, start, end):
        """Mean level of a band in dB, between two times in seconds."""
        if (low, high) not in self.sums:
            part = np.where((self.freqs >= low) & (self.freqs <= high), self.spectrum, 0)
            self.sums[low, high] = np.concatenate([[0], np.cumsum(np.fft.irfft(part, len(self.wav)) ** 2)])
        total, last = self.sums[low, high], len(self.wav)
        a = min(last - 1, max(0, int(start * self.rate)))
        b = min(last, max(a + 1, int(end * self.rate)))
        return 10 * np.log10(max(1e-10, (total[b] - total[a]) / (b - a))) - self.gain

    def attack(self, t):
        """The model's times have steps of 20 ms; the stroke is where the sound rises most."""
        bands = ((25, 65), (250, 450), (450, 900), (1700, 3000), (9000, 16000))
        rise = lambda u: sum(self.level(*b, u, u + 0.012) - self.level(*b, u - 0.02, u - 0.002) for b in bands)  # noqa: E731
        return max(np.arange(t - 0.04, t + 0.04, 0.002), key=rise)


def strokes(hits):
    out = []
    for h in sorted(hits, key=lambda h: h["on"]):
        if out and h["on"] - out[-1][0]["on"] <= SAME:
            out[-1].append(h)
        else:
            out.append([h])
    return out


def listen(sound, t, after, snare=False):
    """The drums that can be heard in a stroke at t, when the next one comes `after` seconds later. snare: the model heard one."""
    level = lambda low, high, a, b: sound.level(low, high, t + a, t + b)  # noqa: E731
    heard, end = set(), min(0.22, after - 0.015)
    if level(7000, 16000, -0.01, 0.06) - level(1500, 4000, -0.01, 0.06) > -2:
        stays = level(9000, 16000, 0.08, max(0.1, min(0.15, end))) - level(9000, 16000, 0.03, 0.08)
        heard.add(OPEN if stays > -9 else CLOSED)
    if end >= 0.19:
        tail = level(3000, 6000, 0.15, end)
        if tail > -48 and tail - level(3000, 6000, -0.06, -0.02) > 6 and level(9000, 16000, 0.15, end) < tail - 8:
            heard.add(CRASH)
    if level(450, 900, 0.03, 0.08) > (-40 if snare else -36) and level(9000, 16000, 0.03, 0.08) > (-57 if snare else -53):
        heard.add(SNARE)
    if end < 0.1:           # too short to hear which tom rings
        return heard
    ring = lambda low, high: level(low, high, 0.08, min(0.15, end))  # noqa: E731
    rise = lambda low, high: ring(low, high) - level(low, high, -0.06, -0.02)  # noqa: E731
    if ring(100, 145) > -35 and rise(100, 145) > 5:
        heard.add(HIGH)
    if SNARE in heard:      # it covers the stroke on the floor tom, but not its ring
        if ring(70, 95) > -33.5 and (end > 0.14 or rise(70, 95) > 3):
            heard.add(FLOOR)
    elif not heard and level(160, 250, 0.03, 0.08) > -41:
        heard.add(FLOOR)
    return heard


def correct(hits, weak, wav, rate):
    """hits: what the model is sure of. weak: everything it suspects; used only for strokes that it missed altogether."""
    sound = Sound(wav, rate)
    kicks = [sound.level(25, 65, t + 0.03, t + 0.08) for t in (sound.attack(h["on"]) for h in hits if h["p"] == KICK)]
    if len(kicks) < 4:      # nothing to compare the levels with
        return hits
    sound.gain = float(np.median(kicks)) - KICK_LEVEL
    sure = [h["on"] for h in hits]
    extra = [h for h in weak if all(abs(h["on"] - t) > SAME for t in sure)]
    groups = strokes(hits + extra)
    times = [sound.attack(g[0]["on"]) for g in groups]
    out, opened = [], None
    for i, (group, t) in enumerate(zip(groups, times)):
        after, missed = times[i + 1] - t if i + 1 < len(times) else 1.0, group[0]["on"] not in sure
        if after < 0.1 and all(h["p"] in HATS for h in group):
            continue        # the hi-hat closing just before the stroke that follows
        heard = listen(sound, t, after, not missed and any(h["p"] == SNARE for h in group))
        drums = {} if missed else {h["p"]: h for h in group}
        if missed and not heard & {SNARE, FLOOR, HIGH}:
            continue
        first = max(group, key=lambda h: h["v"])
        add = lambda p: drums.setdefault(p, {**first, "p": p})  # noqa: E731
        hat = next((p for p in heard if p in HATS), None)
        alone = not any(p not in HATS for p in drums) and not heard & {SNARE, FLOOR, HIGH, CRASH}
        if hat or not alone:        # a soft hi-hat on its own stays as the model wrote it
            for p in HATS:
                drums.pop(p, None)
        for p in heard - set(HATS):
            add(p)
        if CRASH in drums:
            hat = None
        if heard & {FLOOR, HIGH} and SNARE not in heard:
            drums.pop(SNARE, None)
        if hat:
            add(hat)
        if opened is not None and t - opened < CLOSING and alone and hat != OPEN:
            # The foot closes the hi-hat. Just before a stroke on the closed hi-hat this is one movement with it.
            if after < 0.15 and CLOSED in listen(sound, times[i + 1], 1.0):
                continue
            drums = {PEDAL: {**first, "p": PEDAL}}
        opened = t if hat == OPEN else None
        out += drums.values()
    return out
