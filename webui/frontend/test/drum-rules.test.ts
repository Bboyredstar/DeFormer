import assert from "node:assert/strict"
import { test } from "node:test"

import { ALL_RULES, applyRules, type DrumSettings, type RawHit, type Rule } from "../src/lib/drum-rules.ts"
import { AS_DETECTED, Grid } from "../src/lib/rhythm.ts"

// 120 BPM, 4/4: a sixteenth lasts 0.125 s.
const beats = Array.from({ length: 33 }, (_, i) => i / 2)
const grid = new Grid({ beats, downbeats: beats.filter((_, i) => i % 4 === 0) }, AS_DETECTED, 16)
const [KICK, SNARE, CLOSED, PEDAL, OPEN, CRASH, RIDE, TOM] = [36, 38, 42, 44, 46, 49, 51, 47]
type Hit = [on: number, p: number, v?: number, ring?: number]
const make = (hits: Hit[]) => {
  const raw: RawHit[] = hits.map(([on, p, v = 80, ring], id) => ({ id, on, p, v, ring }))
  return { raw, notes: raw.map(({ id, on, p }) => ({ id, on, p, off: on + 0.1 })) }
}
const run = (hits: Hit[], settings: DrumSettings = ALL_RULES) => {
  const { raw, notes } = make(hits)
  const { kept, hidden } = applyRules(notes, raw, settings, grid)
  return { kept: kept.map((n) => n.p), hidden: hidden.map((h) => [h.note.p, h.rule]) }
}
const without = (rule: Rule): DrumSettings => ({ ...ALL_RULES, rules: { ...ALL_RULES.rules, [rule]: false } })

test("the reported case: kick with a closed and an open hi-hat keeps the open one when it rings", () => {
  assert.deepEqual(run([[1, KICK], [1, CLOSED, 84, -7], [1, OPEN, 80, -7]]), { kept: [KICK, OPEN], hidden: [[CLOSED, "hat"]] })
})
test("the hi-hat is closed when the sound stops at once", () => {
  assert.deepEqual(run([[1, KICK], [1, CLOSED, 80, -25], [1, OPEN, 84, -25]]).kept, [KICK, CLOSED])
})
test("a clearly stronger hi-hat wins whatever the ring", () => {
  assert.deepEqual(run([[1, CLOSED, 100, -5], [1, OPEN, 70, -5]]).kept, [CLOSED])
  assert.deepEqual(run([[1, CLOSED, 60, -25], [1, OPEN, 90, -25]]).kept, [OPEN])
})
test("hi-hats that share a grid step without the same time also conflict", () => {
  assert.deepEqual(run([[1, CLOSED, 80, -5], [1.04, OPEN, 80, -5]]).kept, [OPEN])
})
test("closed and pedal: the stronger one stays", () => {
  assert.deepEqual(run([[1, CLOSED, 60], [1, PEDAL, 90]]).kept, [PEDAL])
  assert.deepEqual(run([[1, CLOSED, 90], [1, PEDAL, 60]]).kept, [CLOSED])
})
test("a pedal hi-hat cannot meet an open one", () => {
  assert.deepEqual(run([[1, PEDAL, 120], [1, OPEN, 60]]), { kept: [OPEN], hidden: [[PEDAL, "pedal"]] })
  assert.deepEqual(run([[1, PEDAL], [1, OPEN]], without("pedal")).kept, [PEDAL, OPEN])
})
test("two hands: the weakest of three goes, feet do not count", () => {
  assert.deepEqual(run([[1, KICK, 10], [1, PEDAL, 10], [1, CRASH, 90], [1, RIDE, 60], [1, TOM, 80]]), { kept: [KICK, PEDAL, CRASH, TOM], hidden: [[RIDE, "hands"]] })
})
test("two hands: a weak snare is protected from cymbals but not from toms", () => {
  assert.deepEqual(run([[1, SNARE, 30], [1, CRASH, 90], [1, RIDE, 60]]).kept, [SNARE, CRASH])
  assert.deepEqual(run([[1, SNARE, 30], [1, TOM, 90], [1, 50, 60]]).kept, [TOM, 50])
})
test("double detections merge, a fast roll stays", () => {
  assert.deepEqual(run([[1, SNARE, 60], [1.03, SNARE, 90]]).hidden, [[SNARE, "repeat"]])
  assert.equal(run([1, 1.125, 1.25, 1.375].map((on): Hit => [on, SNARE])).kept.length, 4)
  assert.equal(run([[1, KICK], [1.125, KICK]]).kept.length, 2)
})
test("each rule can be switched off", () => {
  assert.deepEqual(run([[1, CLOSED, 80, -5], [1, OPEN, 80, -5]], without("hat")).kept, [CLOSED, OPEN])
  assert.equal(run([[1, SNARE], [1, CRASH], [1, RIDE]], without("hands")).kept.length, 3)
  assert.equal(run([[1, SNARE], [1.03, SNARE]], without("repeat")).kept.length, 2)
})
test("hits the user added, changed or brought back always stay, and nothing is rewritten", () => {
  const { raw, notes } = make([[1, CLOSED, 90, -30], [2, SNARE], [2, CRASH], [2, RIDE, 20]])
  const added = [...notes, { id: 9, on: 1, off: 1.1, p: OPEN }]
  const copy = structuredClone(added)
  assert.deepEqual(applyRules(added, raw, ALL_RULES, grid).kept.map((n) => n.id), [1, 2, 9])
  const changed = notes.map((n) => (n.id === 3 ? { ...n, p: TOM } : n))
  assert.ok(applyRules(changed, raw, ALL_RULES, grid).kept.some((n) => n.id === 3))
  assert.ok(applyRules(notes, raw, { ...ALL_RULES, keep: [3] }, grid).kept.some((n) => n.id === 3))
  assert.deepEqual(added, copy)
})
test("running the rules twice changes nothing more", () => {
  const { raw, notes } = make([[1, CLOSED, 80, -5], [1, OPEN, 80, -5], [1, SNARE], [1, CRASH, 70], [1, RIDE, 60]])
  const once = applyRules(notes, raw, ALL_RULES, grid).kept
  assert.deepEqual(applyRules(once, raw, ALL_RULES, grid).kept, once)
})
