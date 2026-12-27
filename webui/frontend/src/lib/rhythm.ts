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

/** Bars found by the model can be doubled or broken into 1-2 beats. One regular pattern that explains most of them repairs both. */
function findBars(beats: number[], downbeats: number[], sizes: number[]) {
  const marks = downbeats.map((d) => beats.reduce((best, b, i) => (Math.abs(b - d) < Math.abs(beats[best] - d) ? i : best), 0))
  let found = { size: sizes[0], phase: marks[0] ?? 0, hits: -1 }
  for (const size of sizes)
    for (let phase = 0; phase < size; phase++) {
      const hits = marks.filter((m) => mod(m - phase, size) === 0).length
      if (hits > found.hits) found = { size, phase, hits }
    }
  return found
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
    let beats = this.known ? smooth(detected!.beats) : [0, 0.5, 1, 1.5]
    const wanted = settings.meter
    const bars = findBars(beats, this.known ? detected!.downbeats : [0], wanted ? [beatsIn(wanted)] : [4, 3])
    this.meter = wanted ?? (bars.size === 3 ? "3/4" : "4/4")
    this.perBar = bars.size
    this.unit = this.meter === "6/8" ? 2 : 4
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
