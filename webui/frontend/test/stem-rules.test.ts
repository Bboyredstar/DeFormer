import assert from "node:assert/strict"
import { test } from "node:test"

import type { Note, StemDoc } from "../src/lib/api.ts"
import { compare, findEdits, plan, type Choice } from "../src/lib/regenerate.ts"
import { AS_DETECTED, Grid } from "../src/lib/rhythm.ts"
import { applyStemRules, type StemRule } from "../src/lib/stem-rules.ts"

// 120 BPM, 4/4: a sixteenth lasts 0.125 s, a bar 2 s.
const beats = Array.from({ length: 33 }, (_, i) => i / 2)
const grid = new Grid({ beats, downbeats: beats.filter((_, i) => i % 4 === 0) }, AS_DETECTED, 16)
type Short = [on: number, p: number, length?: number, v?: number]
const make = (list: Short[]): Note[] => list.map(([on, p, length = 0.25, v = 80], id) => ({ id, on, off: on + length, p, v }))
const rule = (kind: StemRule["kind"], change: Partial<StemRule> = {}, id = 1): StemRule => ({ id, kind, on: true, bars: null, a: null, b: null, how: null, ...change })
const run = (list: Short[], ...rules: StemRule[]) => {
  const { notes, counts } = applyStemRules(make(list), rules, grid)
  return { notes: notes.map((n) => [n.on, n.p]), counts, full: notes }
}
const [KICK, SNARE, CLOSED, CRASH, RIDE] = [36, 38, 42, 49, 51]

test("a drum that is not used goes, or becomes another one", () => {
  const hits: Short[] = [[0, KICK], [0, CRASH], [0.5, SNARE]]
  assert.deepEqual(run(hits, rule("voice", { a: CRASH })), { ...run(hits, rule("voice", { a: CRASH })), notes: [[0, KICK], [0.5, SNARE]], counts: { 1: 1 } })
  assert.deepEqual(run(hits, rule("voice", { a: CRASH, b: RIDE })).notes, [[0, KICK], [0, RIDE], [0.5, SNARE]])
})
test("a drum that becomes one already on the step is written once", () => {
  const { notes, counts } = run([[0, CRASH], [0.01, RIDE], [0.5, CRASH]], rule("voice", { a: CRASH, b: RIDE }))
  assert.deepEqual(notes, [[0.01, RIDE], [0.5, RIDE]])
  assert.equal(counts[1], 2)
})
test("two drums never together: the chosen one stays, alone the other is fine", () => {
  assert.deepEqual(run([[0, SNARE], [0.02, CLOSED], [0.5, CLOSED]], rule("apart", { a: SNARE, b: CLOSED })).notes, [[0, SNARE], [0.5, CLOSED]])
})
test("a minimum gap keeps the stronger of two close hits and leaves other drums alone", () => {
  const eighth = rule("gap", { a: KICK, b: 6 })
  assert.deepEqual(run([[0, KICK, 0.1, 60], [0.125, KICK, 0.1, 90], [0.125, SNARE], [0.375, KICK]], eighth).notes, [[0.125, KICK], [0.125, SNARE], [0.375, KICK]])
  assert.equal(run([[0, KICK], [0.24, KICK], [0.5, KICK]], eighth).counts[1], 0, "played a little early is still an eighth")
})
test("notes outside the range go, or move by octaves", () => {
  const notes: Short[] = [[0, 28], [0.5, 40], [1, 67]]
  assert.deepEqual(run(notes, rule("range", { a: 33, b: 60, how: "drop" })).notes, [[0.5, 40]])
  assert.deepEqual(run(notes, rule("range", { a: 33, b: 60, how: "octave" })).notes, [[0, 40], [0.5, 40], [1, 55]])
  assert.deepEqual(run([[0, 61]], rule("range", { a: 50, b: 55, how: "octave" })).notes, [], "no octave of it fits")
})
test("notes outside the key are marked, or move to the nearest note of the scale", () => {
  const notes: Short[] = [[0, 60], [0.5, 61], [1, 66]]
  const marked = run(notes, rule("key", { a: 0, b: 0, how: "major" }))
  assert.deepEqual(marked.full.map((n) => !!n.low), [false, true, true])
  assert.deepEqual(run(notes, rule("key", { a: 0, b: 1, how: "major" })).notes, [[0, 60], [0.5, 60], [1, 65]])
  assert.deepEqual(run([[0, 60], [0.5, 63]], rule("key", { a: 9, b: 1, how: "pentatonicMinor" })).notes, [[0, 60], [0.5, 62]])
})
test("one note at a time: the highest or lowest stays and ends where the next begins", () => {
  const notes: Short[] = [[0, 40, 1], [0, 52, 1], [0.5, 43, 0.5]]
  const high = run(notes, rule("single", { how: "high" }))
  assert.deepEqual(high.full.map((n) => [n.p, n.off]), [[52, 0.5], [43, 1]])
  assert.deepEqual(run(notes, rule("single", { how: "low" })).notes, [[0, 40], [0.5, 43]])
})
test("a chord keeps its strongest notes", () => {
  assert.deepEqual(run([[0, 60, 1, 90], [0, 64, 1, 20], [0, 67, 1, 70], [0.5, 60]], rule("chord", { a: 2 })).notes, [[0, 60], [0, 67], [0.5, 60]])
})
test("short notes go, or get longer", () => {
  const notes: Short[] = [[0, 60, 0.05], [0.5, 62, 0.25]]
  assert.deepEqual(run(notes, rule("shortest", { a: 3, how: "drop" })).notes, [[0.5, 62]])
  assert.ok(Math.abs(run(notes, rule("shortest", { a: 6, how: "lengthen" })).full[0].off - 0.25) < 1e-6)
})
test("notes move to the grid and keep their length", () => {
  const { full } = run([[0.07, 60, 0.3]], rule("snap", { a: 6 }))
  assert.ok(Math.abs(full[0].on) < 1e-6 && Math.abs(full[0].off - 0.3) < 1e-6)
  const third = run([[0.16, 60, 0.1]], rule("snap", { a: 4 })).full[0]
  assert.ok(Math.abs(third.on - 0.5 / 3) < 1e-6 && third.triplet)
})
test("a rule can be off, cover some bars only, and the order matters", () => {
  const hits: Short[] = [[0, CRASH], [2, CRASH], [4, CRASH]]
  assert.equal(run(hits, rule("voice", { a: CRASH, on: false })).notes.length, 3)
  assert.deepEqual(run(hits, rule("voice", { a: CRASH, bars: [1, 1] })).notes, [[0, CRASH], [4, CRASH]])
  const [swap, drop] = [rule("voice", { a: CRASH, b: RIDE }, 1), rule("voice", { a: RIDE }, 2)]
  assert.equal(run(hits, swap, drop).notes.length, 0)
  assert.equal(run(hits, drop, swap).notes.length, 3)
})

// Regeneration and the user's edits.
const heard = make([[0, 40], [0.5, 42], [1, 44], [2, 45], [2.5, 47], [4, 48]])
const doc = (change: Partial<StemDoc> = {}): StemDoc => ({ notes: heard, links: [], rev: 0, made: null, raw: { notes: heard, sensitivity: "normal" }, take: null, rules: [], ...change })
const go = (d: StemDoc, rules: StemRule[], choice: Partial<Choice> = {}, brought: number[] = [], drums = false) =>
  plan(d, d.notes, rules, brought, grid, drums, { source: "rules", bars: null, keepEdits: true, ...choice })!
const edited = [
  ...heard.filter((n) => n.id !== 1).map((n) => (n.id === 2 ? { ...n, p: 57 } : n)), // 42 deleted, 44 became 57
  { id: 6, on: 3, off: 3.25, p: 70, exact: true }, // added
].sort((a, b) => a.on - b.on)
const pitches = (notes: Note[]) => notes.map((n) => n.p)
const unique = (notes: Note[]) => assert.equal(new Set(notes.map((n) => n.id)).size, notes.length)

test("edits are what differs from the notes as they were made", () => {
  const e = findEdits(edited, heard, false)
  assert.deepEqual([e.added.map((n) => n.id), e.changed.map((c) => c.now.p), e.deleted.map((n) => n.id)], [[6], [57], [1]])
})
test("without rules and with the edits kept, nothing changes", () => {
  const p = go(doc({ notes: edited }), [])
  assert.deepEqual(p.notes, edited)
  assert.equal(p.edits, 3)
})
test("a rule changes the rest and leaves added, changed and deleted notes alone, again and again", () => {
  const rules = [rule("range", { a: 41, b: 47, how: "drop" })]
  const first = go(doc({ notes: edited }), rules)
  assert.deepEqual(pitches(first.notes), [57, 45, 47, 70])
  const second = go(doc({ notes: first.notes, made: first.made }), rules)
  assert.deepEqual(second.notes, first.notes)
  const back = go(doc({ notes: first.notes, made: first.made }), [])
  assert.deepEqual(pitches(back.notes), pitches(edited), "without the rule its notes return, the edits stay")
  unique(back.notes)
})
test("replacing the edits gives exactly what the rules make", () => {
  assert.deepEqual(go(doc({ notes: edited }), [], { keepEdits: false }).notes, heard)
})
test("only the chosen bars change, with the edits in the other bars", () => {
  const p = go(doc({ notes: edited }), [rule("range", { a: 0, b: 1, how: "drop" })], { bars: [1, 1], keepEdits: false })
  assert.deepEqual(pitches(p.notes), [40, 57, 48])
  assert.deepEqual(pitches(p.made), [40, 42, 44, 48])
  assert.deepEqual(findEdits(p.notes, p.made, false).deleted.map((n) => n.p), [42], "the deletion in bar 1 is still known")
})
const louder = make([[0.01, 40], [0.5, 42], [0.75, 90], [1.01, 44], [2, 45], [4, 48]])
test("a new run of the model keeps the edits by time and pitch", () => {
  const p = go(doc({ notes: edited, take: { notes: louder, sensitivity: "more" } }), [], { source: "take" })
  assert.deepEqual(pitches(p.notes), [40, 90, 57, 45, 70, 48])
  assert.equal(p.raw!.sensitivity, "more")
  unique(p.notes)
  const next = go(doc({ notes: p.notes, made: p.made, raw: p.raw }), [])
  assert.deepEqual(next.notes, p.notes, "and they stay after that")
})
test("a new run for some bars mixes both runs and keeps ids apart", () => {
  const p = go(doc({ take: { notes: louder, sensitivity: "more" } }), [], { source: "take", bars: [0, 0] })
  assert.deepEqual(pitches(p.notes), [40, 42, 90, 44, 45, 47, 48])
  assert.equal(p.raw!.sensitivity, null)
  unique(p.raw!.notes)
})
test("notes without a stored original: the first run finds the edits", () => {
  const old = doc({ notes: edited, raw: null })
  assert.equal(plan(old, edited, [], [], grid, false, { source: "rules", bars: null, keepEdits: true }), null)
  const p = go({ ...old, take: { notes: heard, sensitivity: "normal" } }, [], { source: "take" })
  assert.deepEqual([p.notes, p.edits], [edited, 3])
})
test("a user's note never shares an id with a note that a rule gives back", () => {
  // The rule removed the last note (id 5); the user's note then took its id.
  const made = heard.slice(0, 5)
  const p = go(doc({ made, notes: [...made, { id: 5, on: 6, off: 6.2, p: 30 }] }), [])
  assert.deepEqual(pitches(p.notes), [40, 42, 44, 45, 47, 48, 30])
  unique(p.notes)
})
test("hits brought back and links follow their notes to the new run", () => {
  const p = go(doc({ take: { notes: louder, sensitivity: "more" }, links: [{ kind: "slur", a: 0, b: 1 }, { kind: "slur", a: 3, b: 4 }] }), [], { source: "take" }, [2, 4])
  const at = (p2: number) => p.notes.find((n) => n.p === p2)!.id
  assert.deepEqual(p.keep, [at(44)])
  assert.deepEqual(p.links, [{ kind: "slur", a: at(40), b: at(42) }], "the slur to a note that is gone goes too")
})
test("the preview tells added, removed and changed notes apart", () => {
  const c = compare(heard, [...heard.slice(1, 5).map((n) => (n.id === 2 ? { ...n, off: 1.1 } : n)), { id: 50, on: 4.01, off: 4.25, p: 48 }, { id: 51, on: 5, off: 5.2, p: 60 }], false)
  assert.deepEqual([c.added.map((n) => n.id), c.changed.map((n) => n.id), c.removed.map((n) => n.id)], [[51], [2, 50], [0]])
})
test("a new recognition of the same hits changes nothing, whatever their numbers are", () => {
  const before = make([[0, KICK], [1, SNARE], [2, KICK], [3, SNARE]])
  const after = make([[0.01, KICK], [0.5, KICK], [1.01, SNARE], [2.01, KICK], [3.01, CRASH]])
  const { added, changed, removed } = compare(before, after, true)
  assert.deepEqual([added.map((n) => n.on), changed, removed.map((n) => n.on)], [[0.5, 3.01], [], [3]])
})
test("a hit that the user moved or renamed is one change", () => {
  const before = make([[0, KICK], [1, SNARE]])
  const moved = compare(before, [{ ...before[0], on: 0.25 }, { ...before[1], p: CRASH }], true)
  assert.deepEqual([moved.added.length, moved.changed.length, moved.removed.length], [0, 2, 0])
})
