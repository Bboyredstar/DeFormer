export type Meter = "4/4" | "3/4" | "2/4" | "6/8"
export type Detected = { beats: number[]; downbeats: number[] }
export type RhythmSettings = { tempo: 0.5 | 1 | 2; bpm: number | null; meter: Meter | null; shift: number }
export const AS_DETECTED: RhythmSettings = { tempo: 1, bpm: null, meter: null, shift: 0 }
export const METERS: Meter[] = ["4/4", "3/4", "2/4", "6/8"]

const mod = (a: number, n: number) => ((a % n) + n) % n
const beatsIn = (meter: Meter) => Number(meter[0])

/** Beat times come in 20 ms steps; a straight line through the neighbours removes the jitter but keeps real tempo changes. */
function smooth(beats: number[]) {
  return beats.map((_, i) => {
    const from = Math.max(0, i - 4)
    const part = beats.slice(from, i + 5)
    const n = part.length
    if (n < 3) return beats[i]
    const mx = (n - 1) / 2
    const my = part.reduce((a, b) => a + b, 0) / n
    const slope = part.reduce((sum, y, x) => sum + (x - mx) * (y - my), 0) / part.reduce((sum, _y, x) => sum + (x - mx) ** 2, 0)
    return my + slope * (i - from - mx)
  })
}

const LONG = 8 // beats of silence after which the count of bars starts anew

/** How long a beat lasts around beat i; the middle value, so that a pause or a stray beat does not count. */
function stepAt(beats: number[], i: number) {
  const steps = beats.slice(Math.max(0, i - 8), i + 9).map((t, k, part) => t - part[k - 1]).slice(1).sort((a, b) => a - b)
  return steps[steps.length >> 1]
}

/** The model finds no beats in a pause, and sometimes one too many: the grid needs every beat once.
 *  parts: where the music begins, at first and after each long pause, and how many beats that pause has. */
function fill(found: number[]) {
  const beats = [found[0]]
  const parts = [{ from: 0, pause: 0 }]
  found.forEach((t, i) => {
    const last = beats[beats.length - 1]
    const step = stepAt(found, i)
    if (i === 0 || t - last < 0.6 * step) return
    const count = Math.max(1, Math.round((t - last) / step))
    for (let k = 1; k <= count; k++) beats.push(last + ((t - last) * k) / count)
    if (count > LONG) parts.push({ from: beats.length - 1, pause: count })
  })
  return { beats, parts }
}

/** Which of `size` beats the bars begin on, by most of the marks. */
function bestPhase(marks: number[], size: number) {
  const hits = Array.from({ length: size }, (_, phase) => marks.filter((m) => mod(m - phase, size) === 0).length)
  const most = Math.max(...hits)
  return { phase: hits.indexOf(most), hits: most, clear: most > 2 && hits.filter((h) => h === most).length === 1 }
}

/** Bars found by the model can be doubled or broken into 1-2 beats. One regular pattern that explains most of them repairs both.
 *  Nobody counts the beats of a long silence exactly, so there some are added or left out until the bars after it fit. */
function findBars({ beats, parts }: ReturnType<typeof fill>, downbeats: number[], sizes: number[]) {
  const marks = downbeats.map((d) => beats.reduce((best, b, i) => (Math.abs(b - d) < Math.abs(beats[best] - d) ? i : best), 0))
  const marksIn = parts.map(({ from }, i) => marks.filter((m) => m >= from && m < (parts[i + 1]?.from ?? beats.length)))
  const hits = (size: number) => marksIn.reduce((sum, part) => sum + bestPhase(part, size).hits, 0)
  const size = sizes.reduce((best, s) => (hits(s) > hits(best) ? s : best))
  const own = marksIn.map((part) => bestPhase(part, size))
  const first = own.findIndex((o) => o.clear)
  const { phase } = first < 0 ? bestPhase(marks, size) : own[first]
  const out: number[] = []
  let added = 0
  parts.forEach(({ from, pause }, i) => {
    if (pause) {
      const wrong = i > first && own[i].clear ? mod(phase - own[i].phase - added, size) : 0
      const more = wrong > size / 2 ? wrong - size : wrong
      const last = out[out.length - 1]
      for (let k = 1; k < pause + more; k++) out.push(last + ((beats[from] - last) * k) / (pause + more))
      added += more
    }
    const next = parts[i + 1]
    out.push(...beats.slice(from, next ? next.from - next.pause + 1 : undefined))
  })
  return { size, phase, beats: out }
}

/** The one time grid shared by the metronome, the ruler, the loop and the sheet music. Beat 0 is the first beat of bar 1. */
export class Grid {
  readonly meter: Meter
  readonly perBar: number
  /** Sixteenth notes in one beat: a beat is a quarter, or an eighth in 6/8. */
  readonly unit: number
  readonly known: boolean
  readonly duration: number
  private times: number[]
  private zero: number

  constructor(detected: Detected | null, settings: RhythmSettings, duration: number) {
    this.known = !!detected && detected.beats.length > 3
    this.duration = duration
    const wanted = settings.meter
    const bars = findBars(fill(this.known ? detected!.beats : [0, 0.5, 1, 1.5]), this.known ? detected!.downbeats : [0], wanted ? [beatsIn(wanted)] : [4, 3])
    this.meter = wanted ?? (bars.size === 3 ? "3/4" : "4/4")
    this.perBar = bars.size
    this.unit = this.meter === "6/8" ? 2 : 4
    let beats = this.known ? smooth(bars.beats) : bars.beats
    let zero = bars.phase
    if (settings.bpm) {
      const anchor = beats[Math.min(zero, beats.length - 1)]
      const step = 60 / settings.bpm
      beats = Array.from({ length: Math.ceil(duration / step) + 2 }, (_, i) => anchor + i * step)
      zero = 0
    } else if (settings.tempo === 2) {
      beats = beats.flatMap((b, i) => (i + 1 < beats.length ? [b, (b + beats[i + 1]) / 2] : [b]))
      zero *= 2
    } else if (settings.tempo === 0.5) {
      const parity = zero % 2
      beats = beats.filter((_, i) => i % 2 === parity)
      zero = (zero - parity) / 2
    }
    zero += settings.shift
    const ends = Math.min(8, beats.length - 1)
    const head = (beats[ends] - beats[0]) / ends
    const tail = (beats[beats.length - 1] - beats[beats.length - 1 - ends]) / ends
    while (beats[0] > -head * (this.perBar + 1) || zero < 0) {
      beats.unshift(beats[0] - head)
      zero++
    }
    while (beats[beats.length - 1] < duration + tail * (this.perBar + 1)) beats.push(beats[beats.length - 1] + tail)
    zero = mod(zero, this.perBar)
    while (beats[zero] < -0.25 * head) zero += this.perBar
    this.times = beats
    this.zero = zero
  }

  /** Song time -> beats since bar 1. */
  beatAt(time: number) {
    const t = this.times
    let lo = 0
    let hi = t.length - 2
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (t[mid] <= time) lo = mid
      else hi = mid - 1
    }
    return lo + (time - t[lo]) / (t[lo + 1] - t[lo]) - this.zero
  }

  timeAt(beat: number) {
    const t = this.times
    const x = beat + this.zero
    const i = Math.min(Math.max(0, Math.floor(x)), t.length - 2)
    return t[i] + (x - i) * (t[i + 1] - t[i])
  }

  /** -1 when the recording starts before the first full bar. */
  get firstBar() {
    return this.beatAt(0) < -0.25 ? -1 : 0
  }
  get lastBar() {
    return Math.max(this.firstBar, Math.ceil(this.beatAt(this.duration) / this.perBar - 0.1) - 1)
  }
  barTime(bar: number) {
    return Math.min(this.duration, Math.max(0, this.timeAt(bar * this.perBar)))
  }
  barAt(time: number) {
    return Math.floor(this.beatAt(time) / this.perBar + 1e-6)
  }
  label(bar: number) {
    return bar + 1
  }
  get bpm() {
    const from = this.beatAt(0)
    return (60 * (this.beatAt(this.duration) - from)) / this.duration
  }
  /** Clicks with from <= time < to. */
  clicks(from: number, to: number) {
    const out: { time: number; accent: boolean }[] = []
    for (let b = Math.ceil(this.beatAt(from) - 1e-6); this.timeAt(b) < to - 1e-6; b++)
      out.push({ time: this.timeAt(b), accent: mod(b, this.perBar) === 0 })
    return out
  }
}
