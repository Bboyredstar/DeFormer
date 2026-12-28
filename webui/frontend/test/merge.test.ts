import assert from "node:assert/strict"
import { test } from "node:test"

import { merge } from "../src/lib/merge.ts"
import { findRuns, findSimilar } from "../src/lib/repeats.ts"
import { AS_DETECTED, Grid } from "../src/lib/rhythm.ts"
import { chooseClef, musicXml, quantize } from "../src/lib/score.ts"
import { barTicks, tickTime } from "../src/lib/steps.ts"

const beats = Array.from({ length: 33 }, (_, i) => i / 2)
const grid = new Grid({ beats, downbeats: beats.filter((_, i) => i % 4 === 0) }, AS_DETECTED, 16)
const size = barTicks(grid)
/** Bars of four quarters, played a little late; `other` replaces the third note of a bar, null leaves it out. */
const tune = (bars: number, other: Record<number, number | null>) =>
  Array.from({ length: bars * 4 }, (_, i) => i).flatMap((i) => {
    const p = i % 4 === 2 && Math.floor(i / 4) in other ? other[Math.floor(i / 4)] : 40 + (i % 4)
    return p === null ? [] : [{ id: i, on: tickTime(grid, i * 12 + 0.7), off: tickTime(grid, i * 12 + 11.5), p }]
  })
const run = (notes: ReturnType<typeof tune>, keep: "first" | "second") => {
  const find = (n: typeof notes) => quantize(n, grid)
  const runs = findRuns(find(notes), 0, 7, size)
  const [similar] = findSimilar(find(notes), 0, 7, size, false, runs)
  const next = merge(notes, notes, similar, keep, grid, false).notes
  return { similar, next, runs: findRuns(find(next), 0, 7, size) }
}

test("keeping the first version changes only the second", () => {
  const notes = tune(3, { 2: 50 })
  const { similar, next, runs } = run(notes, "first")
  assert.deepEqual([similar.from, similar.before, similar.after], [0, 2, 1])
  assert.deepEqual(runs[0], { from: 0, bars: 1, times: 3 })
  assert.deepEqual(next.filter((n) => n.id < 8), notes.filter((n) => n.id < 8))
})
test("keeping the second version changes every pass of the first", () => {
  const { next, runs } = run(tune(3, { 2: null }), "second")
  assert.deepEqual(runs[0], { from: 0, bars: 1, times: 3 })
  assert.equal(next.length, 9)
  assert.equal(new Set(next.map((n) => n.id)).size, 9)
})
test("copies keep the feel of the original", () => {
  const { next } = run(tune(3, { 2: 50 }), "first")
  for (const n of next) assert.ok(Math.abs(((n.on / 0.5) * 12) % 12 - 0.7) < 1e-6)
})
test("a compact score prints a repeat once with its number of times and the real bar numbers", () => {
  const chords = quantize(tune(3, {}), grid)
  const runs = findRuns(chords, 0, 7, size)
  assert.deepEqual(runs, [{ from: 0, bars: 1, times: 3 }, { from: 3, bars: 1, times: 5 }])
  const info = { title: "", part: "", clef: chooseClef("bass", []), fifths: 0 }
  const short = musicXml(chords, grid, { ...info, runs })
  assert.deepEqual(short.printed, [0, 3])
  assert.deepEqual([...short.xml.matchAll(/<measure number="(\d+)"/g)].map((m) => m[1]), ["1", "4"])
  assert.deepEqual([...short.xml.matchAll(/direction="backward" times="(\d)"/g)].map((m) => m[1]), ["3", "5"])
  assert.equal(short.xml.match(/direction="forward"/g)?.length, 2)
  assert.equal(musicXml(chords, grid, info).printed.length, 8)
})
