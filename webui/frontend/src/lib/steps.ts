import type { Note } from "@/lib/api"
import type { Grid } from "@/lib/rhythm"

/** Staff positions are counted in ticks, 12 to a quarter note, so sixteenths (3) and eighth triplets (4) are both whole. Tick 0 is the start of bar 1. */
export const QUARTER = 12
export const SIXTEENTH = 3
export const THIRD = 4

export const tickAt = (grid: Grid, time: number) => grid.beatAt(time) * grid.unit * SIXTEENTH
export const tickTime = (grid: Grid, tick: number) => grid.timeAt(tick / (grid.unit * SIXTEENTH))
export const barTicks = (grid: Grid) => grid.perBar * grid.unit * SIXTEENTH

/** A length in words, or as a fraction when it takes several tied notes. */
export const lengthName = (ticks: number, names: Record<string, string>) => names[ticks] ?? (ticks % SIXTEENTH ? `${ticks / THIRD}/12` : `${ticks / SIXTEENTH}/16`)

export const quarterOf = (tick: number) => Math.floor(tick / QUARTER)
const nearest = (tick: number, size: number) => Math.round(tick / size) * size || 0

/** Quarters divided into three: those where the user placed a triplet note. 6/8 is counted in threes already. */
export const tripletsIn = (notes: Note[], grid: Grid) =>
  new Set(grid.unit === 2 ? [] : notes.filter((n) => n.triplet).map((n) => quarterOf(nearest(tickAt(grid, n.on), THIRD))))

export const settle = (tick: number, triplets: Set<number>) => nearest(tick, triplets.has(quarterOf(tick)) ? THIRD : SIXTEENTH)

/** Gives the step on which each of these notes is written. */
export function stepper(notes: Note[], grid: Grid) {
  const triplets = tripletsIn(notes, grid)
  return (note: { on: number }) => settle(tickAt(grid, note.on), triplets)
}

/** The grid line nearest to a free position. A quarter that holds triplets keeps its thirds on the sixteenth grid. */
export function snapTick(tick: number, snap: number, triplets: Set<number>) {
  const at = nearest(tick, snap)
  return snap === SIXTEENTH && triplets.has(quarterOf(tick)) ? nearest(tick, THIRD) : at
}
