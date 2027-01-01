import assert from "node:assert/strict"
import { test } from "node:test"

import { ALL_RULES } from "../src/lib/drum-rules.ts"
import { pedalOnBeats } from "../src/lib/pedal.ts"
import { AS_DETECTED, Grid } from "../src/lib/rhythm.ts"
import type { Bar } from "../src/lib/staff.ts"
import { quantize } from "../src/lib/score.ts"
import { tickTime } from "../src/lib/steps.ts"
import { cursorPath, fitStaff, pageStops, SHAPES, stripPages } from "../src/lib/strip.ts"

// 120 BPM, 4/4: a quarter lasts 0.5 s and has 12 ticks.
const beats = Array.from({ length: 33 }, (_, i) => i / 2)
const grid = new Grid({ beats, downbeats: beats.filter((_, i) => i % 4 === 0) }, AS_DETECTED, 16)
const hit = (id: number, tick: number, p = 38) => ({ id, on: tickTime(grid, tick), off: tickTime(grid, tick) + 0.1, p })
const bar = (left: number, first: number): Bar => ({
  left, right: left + 100, top: 0, bottom: 100, staffTop: 40, staffBottom: 60,
  stops: [{ at: first, x: left + 10 }, { at: first + 24, x: left + 50 }, { at: first + 48, x: left + 100 }],
})

test("pages start at the first bar with a hit, and the last one may be short", () => {
  const chords = quantize([hit(1, 2 * 48), hit(2, 7 * 48 + 12)], grid, true)
  assert.deepEqual(stripPages(chords, 48, 4), [{ from: 2, bars: 4 }, { from: 6, bars: 2 }])
  assert.deepEqual(stripPages([], 48, 4), [])
})
test("the cursor crosses bar lines without a jump and ends at the last one", () => {
  assert.deepEqual(pageStops([bar(0, 0), bar(100, 48)]).map((s) => [s.at, s.x]), [[0, 10], [24, 50], [48, 110], [72, 150], [96, 200]])
})
test("the cursor comes in from the left during the beat before the first bar", () => {
  const [first, second] = cursorPath([{ from: 2, bars: 1, stops: pageStops([bar(0, 96)]) }, { from: 3, bars: 1, stops: pageStops([bar(0, 144)]) }], grid, 5)
  assert.equal(first.start, 4)
  assert.deepEqual(first.stops, [[3.5, 5], [4, 10], [5, 50], [6, 100]])
  assert.equal(second.start, 6)
  assert.deepEqual(second.stops[0], [6, 10])
})
test("the staff shrinks only when the notes would leave the strip", () => {
  const shape = SHAPES["16:9"]
  const page = (top: number, bottom: number) => ({ top, bottom, bars: [bar(0, 0)] }) // the staff is 20 high, from 40 to 60
  assert.deepEqual(fitStaff(shape, [page(30, 70)]), { staff: shape.staff, top: shape.staffTop })
  const { staff, top } = fitStaff(shape, [page(-20, 80), page(20, 100)])
  assert.ok(staff < shape.staff && top - 3 * staff >= 0 && top + 3 * staff <= shape.height)
})

const { rules } = ALL_RULES
test("the pedal goes on every beat of the chosen bars that can take it", () => {
  const shown = [hit(0, 48, 36), hit(1, 60, 42), hit(2, 72, 44), hit(3, 84, 51)]
  const added = pedalOnBeats(shown, grid, 1, 1, rules, 10)
  assert.deepEqual(added.map((n) => [n.id, n.on, n.p]), [[10, 2, 44], [11, 3.5, 44]])
})
test("no pedal is written outside the recording", () => {
  assert.ok(pedalOnBeats([], grid, -1, 99, rules, 0).every((n) => n.on >= 0 && n.on < 16))
})
