import type { Note } from "@/lib/api"
import type { Grid } from "@/lib/rhythm"
import { barTicks, SIXTEENTH, snapTick, stepper, THIRD, tickAt, tickTime } from "./steps.ts"

/**
 * One of the user's own rules for a stem. What a and b hold depends on the kind:
 * voice: drum a is never played; its hits go, or become drum b.   apart: on one step, a stays and b goes.
 * gap: hits of drum a are at least b ticks apart.                 range: notes stay within a..b; how: drop | octave.
 * key: tonic a (0 = C), how: name of the scale; b: 0 marks the other notes, 1 moves them to the nearest note of the scale.
 * single: one note at a time; how: high | low is the one that stays.   chord: at most a notes together.
 * shortest: notes last at least a ticks; how: drop | lengthen.    snap: notes start on a grid of a ticks.
 */
export type StemRule = { id: number; kind: Kind; on: boolean; bars: [number, number] | null; a: number | null; b: number | null; how: string | null }
export type Kind = "voice" | "apart" | "gap" | "range" | "key" | "single" | "chord" | "shortest" | "snap"
/** "apart" is not offered any more, because the drum rules have it too; recordings that use it keep it. */
export const DRUM_KINDS: Kind[] = ["voice", "gap"]
export const PITCH_KINDS: Kind[] = ["range", "key", "single", "chord", "shortest", "snap"]
export const SCALES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  pentatonicMajor: [0, 2, 4, 7, 9],
  pentatonicMinor: [0, 3, 5, 7, 10],
}

type Step = (note: { on: number }) => number
/** What a rule does with the notes it may touch: a new note, or null to remove it. Notes left out stay as they are. */
type Result = Map<number, Note | null>

const groups = (notes: Note[], step: Step) => {
  const out = new Map<number, Note[]>()
  for (const n of notes) out.set(step(n), [...(out.get(step(n)) ?? []), n])
  return [...out.values()]
}
const weaker = (a: Note, b: Note) => (a.v ?? 64) - (b.v ?? 64) || a.off - a.on - (b.off - b.on)

function run(rule: StemRule, notes: Note[], grid: Grid, step: Step): Result {
  const out: Result = new Map()
  const { a, b, how } = rule
  switch (rule.kind) {
    case "voice":
      for (const n of notes) if (n.p === a) out.set(n.id, b === null ? null : { ...n, p: b })
      break
    case "apart":
      if (a !== b) for (const group of groups(notes, step)) if (group.some((n) => n.p === a)) group.filter((n) => n.p === b).forEach((n) => out.set(n.id, null))
      break
    case "gap": {
      let last: Note | undefined
      for (const n of notes.filter((n) => n.p === a)) {
        // A played hit is never exactly on the grid, so a third of a sixteenth is allowed.
        if (last && tickAt(grid, n.on) - tickAt(grid, last.on) < b! - 1) {
          const loser = weaker(n, last) > 0 ? last : n
          out.set(loser.id, null)
          if (loser === n) continue
        }
        last = n
      }
      break
    }
    case "range":
      for (const n of notes) {
        let p = n.p
        if (how === "octave") {
          while (p < a!) p += 12
          while (p > b!) p -= 12
        }
        if (p < a! || p > b!) out.set(n.id, null)
        else if (p !== n.p) out.set(n.id, { ...n, p })
      }
      break
    case "key": {
      const scale = SCALES[how!] ?? SCALES.major
      const fits = (p: number) => scale.includes((((p - a!) % 12) + 12) % 12)
      for (const n of notes) {
        if (fits(n.p)) continue
        if (b !== 1) out.set(n.id, { ...n, low: true })
        else out.set(n.id, { ...n, p: [1, 2, 3].flatMap((d) => [n.p - d, n.p + d]).find(fits)! })
      }
      break
    }
    case "single": {
      const kept = groups(notes, step).map((group) => {
        const best = group.reduce((x, y) => ((how === "low" ? y.p < x.p : y.p > x.p) ? y : x))
        group.forEach((n) => n !== best && out.set(n.id, null))
        return best
      })
      kept.forEach((n, i) => {
        const next = kept[i + 1]
        if (next && n.off > next.on) out.set(n.id, { ...n, off: next.on })
      })
      break
    }
    case "chord":
      for (const group of groups(notes, step)) [...group].sort(weaker).slice(0, Math.max(0, group.length - a!)).forEach((n) => out.set(n.id, null))
      break
    case "shortest":
      for (const n of notes) {
        const from = tickAt(grid, n.on)
        if (tickAt(grid, n.off) - from >= a! - 0.75) continue
        out.set(n.id, how === "lengthen" ? { ...n, off: tickTime(grid, from + a!) } : null)
      }
      break
    case "snap":
      for (const n of notes) {
        const from = tickAt(grid, n.on)
        const at = a === THIRD ? Math.round(from / THIRD) * THIRD : snapTick(from, a!, new Set())
        const on = Math.max(0, tickTime(grid, at))
        const triplet = at % SIXTEENTH !== 0
        if (Math.abs(on - n.on) > 1e-3 || !!n.triplet !== triplet) out.set(n.id, { ...n, on, off: Math.max(on + 0.03, tickTime(grid, at + tickAt(grid, n.off) - from)), triplet })
      }
  }
  return out
}

/** Applies the rules one after another to what the model heard. counts: how many notes each rule changed or removed. */
export function applyStemRules(raw: Note[], rules: StemRule[], grid: Grid) {
  const counts: Record<number, number> = {}
  let notes = [...raw].sort((a, b) => a.on - b.on || a.p - b.p)
  for (const rule of rules) {
    if (!rule.on) continue
    const step = stepper(notes, grid)
    const bar = (n: Note) => Math.floor(step(n) / barTicks(grid))
    const { bars } = rule
    const result = run(rule, bars ? notes.filter((n) => bar(n) >= bars[0] && bar(n) <= bars[1]) : notes, grid, step)
    counts[rule.id] = result.size
    if (!result.size) continue
    notes = notes.flatMap((n) => (result.has(n.id) ? (result.get(n.id) ?? []) : n))
    // A changed note can land on one that is already there; then one of them is enough.
    const now = stepper(notes, grid)
    const place = (n: Note) => `${now(n)}.${n.p}`
    const taken = new Set(notes.filter((n) => !result.has(n.id)).map(place))
    notes = notes
      .filter((n) => !result.has(n.id) || (!taken.has(place(n)) && taken.add(place(n))))
      .sort((a, b) => a.on - b.on || a.p - b.p)
  }
  return { notes, counts }
}

/** A rule of this kind with values that change little until the user sets them. */
export function newRule(kind: Kind, id: number, raw: Note[], fifths = 0): StemRule {
  const pitches = raw.map((n) => n.p)
  const base = { id, kind, on: true, bars: null, a: null, b: null, how: null }
  switch (kind) {
    case "voice": return { ...base, a: 49 }
    case "apart": return { ...base, a: 38, b: 42 }
    case "gap": return { ...base, a: 36, b: SIXTEENTH }
    case "range": return { ...base, a: Math.min(...pitches, 108), b: Math.max(...pitches, 21), how: "drop" }
    case "key": return { ...base, a: (((fifths * 7) % 12) + 12) % 12, b: 0, how: "major" }
    case "single": return { ...base, how: "high" }
    case "chord": return { ...base, a: 3 }
    case "shortest": return { ...base, a: SIXTEENTH, how: "drop" }
    case "snap": return { ...base, a: SIXTEENTH }
  }
}
