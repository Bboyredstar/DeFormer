import assert from "node:assert/strict"
import { test } from "node:test"

import { AS_DETECTED, Grid } from "../src/lib/rhythm.ts"

const every = (from: number, count: number, step = 0.5) => Array.from({ length: count }, (_, i) => from + i * step)
const barsOf = (beats: number[], downbeats: number[], end: number) => {
  const grid = new Grid({ beats, downbeats }, AS_DETECTED, end)
  return Array.from({ length: grid.lastBar + 1 }, (_, i) => grid.timeAt(i * grid.perBar))
}
const hasBarAt = (bars: number[], time: number) => assert.ok(bars.some((b) => Math.abs(b - time) < 0.05), `no bar at ${time}: ${bars.map((b) => b.toFixed(2))}`)

test("beats that are missing in a short rest do not move the bars after it", () => {
  const beats = every(0, 48).filter((t) => t <= 8 || t >= 11)
  const bars = barsOf(beats, every(0, 12, 2).filter((t) => t <= 8 || t >= 11), 24)
  for (const t of every(0, 12, 2)) hasBarAt(bars, t)
})

test("a beat found twice counts once", () => {
  const beats = [...every(0, 32), 10.1].sort((a, b) => a - b)
  const bars = barsOf(beats, every(0, 8, 2), 16)
  for (const t of every(0, 8, 2)) hasBarAt(bars, t)
})

test("after a long silence the bars begin where the music begins them", () => {
  // The silence lasts 20.75 beats, so bars counted through it would be wrong by a beat.
  const start = 16 + 10.375 - 0.5
  const bars = barsOf([...every(0, 32), ...every(start, 32)], [...every(0, 8, 2), ...every(start, 8, 2)], start + 16)
  for (const t of [...every(0, 8, 2), ...every(start, 8, 2)]) hasBarAt(bars, t)
})

test("bars count on through a silence when the downbeats after it are unclear", () => {
  const bars = barsOf([...every(0, 32), ...every(24, 16)], [...every(0, 8, 2), 24.5], 32)
  for (const t of every(0, 16, 2)) hasBarAt(bars, t)
})
