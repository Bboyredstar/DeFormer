import assert from "node:assert/strict"
import { test } from "node:test"

import { ALL_RULES, conflict } from "../src/lib/drum-rules.ts"
import { drumAtStep, drumStep, DRUMS } from "../src/lib/drums.ts"
import { AS_DETECTED, Grid } from "../src/lib/rhythm.ts"
import { bottomStep, chooseClef, musicXml, pitchAtStep, quantize, stepOfPitch } from "../src/lib/score.ts"
import { headAt, nearestBar, stepAtY, tickAtX, xAtTick, yAtStep, type Bar } from "../src/lib/staff.ts"
import { snapTick, stepper, tickTime } from "../src/lib/steps.ts"

// 120 BPM, 4/4: a quarter lasts 0.5 s and has 12 ticks.
const beats = Array.from({ length: 33 }, (_, i) => i / 2)
const grid = new Grid({ beats, downbeats: beats.filter((_, i) => i % 4 === 0) }, AS_DETECTED, 16)
const note = (id: number, tick: number, length: number, p = 40, triplet = false) => ({ id, on: tickTime(grid, tick), off: tickTime(grid, tick + length), p, exact: true, triplet })
const none = new Set<number>()
const info = { title: "t", part: "p", clef: chooseClef("bass", []), fifths: 0 }

const bar = (left: number, top: number, first: number): Bar => ({
  left, right: left + 200, top: top - 30, bottom: top + 70, staffTop: top, staffBottom: top + 40,
  stops: [{ at: first, x: left + 10 }, { at: first + 24, x: left + 90 }, { at: first + 48, x: left + 200 }],
})
const bars = [bar(0, 50, 0), bar(200, 50, 48), bar(0, 250, 96)]

const hit = (p: number) => ({ p })
test("snapping goes to the nearest line of the chosen grid", () => {
  assert.deepEqual([12, 6, 3, 4].map((snap) => snapTick(16.4, snap, none)), [12, 18, 15, 16])
  assert.equal(snapTick(-1.2, 12, none), 0)
  assert.ok(Object.is(snapTick(-1.2, 12, none), 0))
})
test("the sixteenth grid keeps the thirds of a quarter that holds triplets", () => {
  assert.equal(snapTick(16.4, 3, new Set([1])), 16)
  assert.equal(snapTick(16.4, 3, new Set([0])), 15)
})
test("x and position convert both ways", () => {
  assert.equal(tickAtX(bars[0], 50), 12)
  assert.equal(xAtTick(bars[0], 12), 50)
  assert.equal(tickAtX(bars[0], -50), 0)
  assert.equal(tickAtX(bars[0], 900), 48)
})
test("the nearest bar is looked for on the pointer's line first", () => {
  assert.equal(nearestBar(bars, 210, 60), 1)
  assert.equal(nearestBar(bars, 350, 260), 2)
})
test("staff lines convert both ways", () => {
  assert.equal(stepAtY(bars[0], 90), 0)
  assert.equal(stepAtY(bars[0], 47), 9)
  assert.equal(yAtStep(bars[0], 8), 50)
})
test("a click finds the nearest head within reach, a finger reaches further", () => {
  const heads = [{ id: 1, offset: 0, x: 100, y: 100 }, { id: 2, offset: 0, x: 100, y: 110 }]
  assert.equal(headAt(heads, 102, 106, { across: 10, up: 7 })?.id, 2)
  assert.equal(headAt(heads, 114, 100, { across: 10, up: 7 }), null)
  assert.equal(headAt(heads, 114, 100, { across: 16, up: 14 })?.id, 1)
})
test("every pitch in the key and every drum comes back from its line", () => {
  for (const fifths of [-3, 0, 4]) for (let step = 14; step < 40; step++) assert.equal(stepOfPitch(pitchAtStep(step, fifths), fifths), step)
  for (const d of DRUMS) assert.equal(drumStep(drumAtStep(drumStep(d.midi))), drumStep(d.midi))
  assert.equal(drumAtStep(bottomStep(chooseClef("drums", [])) + 5), 38)
})

test("drums that cannot join a step are refused with the rule", () => {
  const rules = ALL_RULES
  assert.equal(conflict(hit(38), [38].map(hit), rules), "same")
  assert.equal(conflict(hit(46), [42, 36].map(hit), rules), "hat")
  assert.equal(conflict(hit(42), [44].map(hit), rules), "hat")
  assert.equal(conflict(hit(44), [46].map(hit), rules), "pedal")
  assert.equal(conflict(hit(51), [38, 42].map(hit), rules), "hands")
  assert.equal(conflict(hit(36), [38, 42].map(hit), rules), null)
  assert.equal(conflict(hit(44), [38, 51].map(hit), rules), null)
})
test("a rule that is off refuses nothing, but a drum is never written twice", () => {
  const off = { ...ALL_RULES, rules: { hat: false, pedal: false, hands: false, repeat: false }, apart: [] }
  assert.equal(conflict(hit(46), [42].map(hit), off), null)
  assert.equal(conflict(hit(49), [38, 42].map(hit), off), null)
  assert.equal(conflict(hit(38), [38].map(hit), off), "same")
})

test("without triplets everything stands on sixteenths", () => {
  const step = stepper([note(0, 4, 4)], grid)
  assert.equal(step({ on: tickTime(grid, 4) }), 3)
})
test("three triplet eighths fill one quarter and are written as a tuplet", () => {
  const chords = quantize([note(0, 12, 4, 40, true), note(1, 16, 4, 41, true), note(2, 20, 4, 43, true), note(3, 24, 24)], grid)
  assert.deepEqual(chords.map((c) => [c.at, c.length]), [[12, 4], [16, 4], [20, 4], [24, 24]])
  const { xml } = musicXml(chords, grid, info)
  assert.equal(xml.match(/<actual-notes>3/g)?.length, 3)
  assert.equal(xml.match(/<tuplet type="start"/g)?.length, 1)
  assert.equal(xml.match(/<tuplet type="stop"/g)?.length, 1)
})
test("every bar adds up, whatever is on the grid", () => {
  let seed = 7
  const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n
  for (let round = 0; round < 200; round++) {
    const notes = Array.from({ length: 12 }, (_, id) => {
      const triplet = random(3) === 0
      const at = random(100) * (triplet ? 4 : 3)
      return note(id, at, (1 + random(20)) * (triplet ? 4 : 3), 40 + random(12), triplet)
    })
    for (const drums of [false, true]) {
      const { xml } = musicXml(quantize(notes, grid, drums), grid, drums ? { ...info, clef: chooseClef("drums", []) } : info)
      for (const measure of xml.match(/<measure[\s\S]*?<\/measure>/g)!) {
        for (const voice of measure.split("<backup>")) {
          const parts = voice.match(/<note [\s\S]*?<\/note>/g)!.filter((n) => !n.includes("<chord/>"))
          assert.equal(parts.reduce((sum, n) => sum + Number(/<duration>(\d+)/.exec(n)![1]), 0), 48)
        }
        assert.ok(!measure.includes("undefined"))
        assert.equal(measure.match(/tuplet type="start"/g)?.length, measure.match(/tuplet type="stop"/g)?.length)
      }
    }
  }
})
