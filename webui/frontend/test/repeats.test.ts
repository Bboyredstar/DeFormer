import assert from "node:assert/strict"
import { test } from "node:test"

import { findRuns, findSimilar, foldBar, printedBars } from "../src/lib/repeats.ts"
import type { Chord } from "../src/lib/score.ts"

const SIZE = 48
/** One letter is one bar with its own four notes; "~" holds the last note of the bar before into this one. */
function song(text: string): Chord[] {
  let id = 0
  const out: Chord[] = []
  ;[...text].forEach((letter, bar) => {
    if (letter === ".") return
    const p = letter.toLowerCase().charCodeAt(0)
    for (let i = 0; i < 4; i++) out.push({ at: bar * SIZE + i * 12, length: 12, notes: [{ id: id++, on: 0, off: 0, p: letter !== letter.toLowerCase() && i === 3 ? p + 40 : p }] })
  })
  return out
}
const runs = (text: string) => findRuns(song(text), 0, text.length - 1, SIZE).map((r) => [r.from, r.bars, r.times])

test("identical bars and phrases collapse, others do not", () => {
  assert.deepEqual(runs("abcd"), [])
  assert.deepEqual(runs("abbbc"), [[1, 1, 3]])
  assert.deepEqual(runs("abababc"), [[0, 2, 3]])
  assert.deepEqual(runs("xabcdabcdy"), [[1, 4, 2]])
})
test("the shortest print wins over the first repeat found", () => {
  assert.deepEqual(runs("aabcaabc"), [[0, 4, 2]])
  assert.deepEqual(runs("aaaa"), [[0, 1, 4]])
})
test("empty bars repeat too", () => assert.deepEqual(runs("a...b"), [[1, 1, 3]]))
test("a note held over the edge of a phrase stops the repeat", () => {
  const chords = song("abbc")
  chords.find((c) => c.at === SIZE + 36)!.length = 24
  chords.splice(chords.findIndex((c) => c.at === 2 * SIZE), 1)
  assert.deepEqual(findRuns(chords, 0, 3, SIZE), [])
  const twice = song("bb")
  twice[7].length = 24 // held out of the second pass only
  assert.deepEqual(findRuns(twice, 0, 2, SIZE), [])
})
test("the bar before bar 1 is never part of a repeat", () => {
  const chords = song("aaa").map((c) => ({ ...c, at: c.at - SIZE }))
  assert.deepEqual(findRuns(chords, -1, 1, SIZE), [{ from: 0, bars: 1, times: 2 }])
})
test("printed bars keep their real numbers and every bar finds its printed one", () => {
  const found = findRuns(song("cababd"), 0, 5, SIZE)
  assert.deepEqual(printedBars(found, 0, 5), [0, 1, 2, 5])
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((b) => foldBar(found, b)), [0, 1, 2, 1, 2, 5])
})

const similar = (text: string) => findSimilar(song(text), 0, text.length - 1, SIZE, false)
test("a phrase with one other note is suggested with the notes that differ", () => {
  const [found, ...more] = similar("xaAy")
  assert.equal(more.length, 0)
  assert.deepEqual([found.from, found.bars, found.before, found.after], [1, 1, 1, 1])
  assert.deepEqual(found.differs, { first: [7], second: [11] })
})
test("repeats next to a suggestion belong to it", () => {
  const [found] = similar("aaaAA")
  assert.deepEqual([found.from, found.bars, found.before, found.after], [0, 1, 3, 2])
})
test("a suggestion does not cut through an exact repeat", () => {
  const chords = song("xababAy")
  const found = findRuns(chords, 0, 6, SIZE)
  assert.deepEqual(found, [{ from: 1, bars: 2, times: 2 }])
  for (const s of findSimilar(chords, 0, 6, SIZE, false, found)) assert.ok((s.from - 1) % 2 === 0 || s.from > 4)
})
test("different or identical bars are not suggested", () => {
  assert.deepEqual(similar("abab"), [])
  assert.deepEqual(similar("abcd"), [])
})
