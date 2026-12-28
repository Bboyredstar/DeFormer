import type { Link, Note } from "@/lib/api"
import type { Similar } from "@/lib/repeats"
import type { Grid } from "@/lib/rhythm"
import { quantize, type Chord } from "./score.ts"
import { barTicks, stepper, tickAt, tickTime } from "./steps.ts"

/** Makes two similar phrases equal: every pass of the other one gets a copy of the notes of the kept one. */
export function merge(notes: Note[], shown: Note[], similar: Similar, keep: "first" | "second", grid: Grid, drums: boolean, firstId = 0, links: Link[] = []): { notes: Note[]; links: Link[] } {
  const { from, bars, before, after } = similar
  const size = barTicks(grid)
  const second = from + before * bars
  const passes = (start: number, count: number) => Array.from({ length: count }, (_, i) => start + i * bars)
  const source = keep === "first" ? second - bars : second
  const targets = keep === "first" ? passes(second, after) : passes(from, before)
  const span = bars * size
  const last = (grid.lastBar + 1) * size - 1
  const step = stepper(notes, grid)
  const inside = (n: Note, bar: number) => {
    const at = Math.min(last, step(n))
    return at >= bar * size && at < bar * size + span
  }
  const chords = quantize(shown, grid, drums)
  const kept = chords.filter((c) => c.at >= source * size && c.at < source * size + span)
  let id = Math.max(firstId, ...notes.map((n) => n.id + 1))
  const joined: Link[] = []
  const copies = targets.flatMap((bar) => {
    const shift = (bar - source) * size
    const ids = new Map<number, number>()
    const made = kept.flatMap((c) =>
      c.notes.map((n): Note => {
        // A copy keeps the feel of the original: its distance to the grid stays the same.
        const on = Math.max(0, tickTime(grid, tickAt(grid, n.on) + shift))
        ids.set(n.id, id)
        return drums ? { ...n, id: id++, on, off: on + 0.1 } : { ...n, id: id++, on, off: Math.max(on + 0.03, tickTime(grid, c.at + c.length + shift)), exact: true }
      })
    )
    for (const l of links) if (ids.has(l.a) && ids.has(l.b)) joined.push({ ...l, a: ids.get(l.a)!, b: ids.get(l.b)! })
    return made
  })
  const next = [...notes.filter((n) => !targets.some((bar) => inside(n, bar))), ...copies].sort((a, b) => a.on - b.on)
  const there = new Set(next.map((n) => n.id))
  const all = [...links.filter((l) => there.has(l.a) && there.has(l.b)), ...joined]
  if (drums) return { notes: next, links: all }
  return { notes: holdLengths(chords, next, grid), links: all }
}

/** Notes keep the length they were printed with, although something else follows them now. */
export function holdLengths(before: Chord[], next: Note[], grid: Grid): Note[] {
  const printed = new Map(before.flatMap((c) => c.notes.map((n) => [n.id, c] as const)))
  const now = new Map(quantize(next, grid).flatMap((c) => c.notes.map((n) => [n.id, c.length] as const)))
  return next.map((n) => {
    const c = printed.get(n.id)
    return c && now.get(n.id) !== c.length ? { ...n, off: Math.max(n.on + 0.03, tickTime(grid, c.at + c.length)), exact: true } : n
  })
}
