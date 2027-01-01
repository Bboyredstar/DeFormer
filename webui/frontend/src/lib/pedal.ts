import type { Note } from "@/lib/api"
import type { Grid } from "@/lib/rhythm"
import { conflict, type DrumSettings } from "./drum-rules.ts"
import { barTicks, QUARTER, stepper, tickTime } from "./steps.ts"

const PEDAL = 44

/** New pedal hi-hats for every beat of bars from..to (both included), except where one stands already or cannot be played. */
export function pedalOnBeats(shown: Note[], grid: Grid, from: number, to: number, rules: DrumSettings["rules"], nextId: number): Note[] {
  const step = stepper(shown, grid)
  const steps = new Map<number, Note[]>()
  for (const n of shown) steps.set(step(n), [...(steps.get(step(n)) ?? []), n])
  const beat = grid.unit === 2 ? 18 : QUARTER
  const size = barTicks(grid)
  const out: Note[] = []
  for (let at = from * size; at < (to + 1) * size; at += beat) {
    const on = tickTime(grid, at)
    if (on < 0 || on >= grid.duration || conflict({ p: PEDAL }, steps.get(at) ?? [], rules)) continue
    out.push({ id: nextId + out.length, on, off: on + 0.1, p: PEDAL })
  }
  return out
}
