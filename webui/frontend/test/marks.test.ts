import assert from "node:assert/strict"
import { test } from "node:test"

import { ALL_RULES, applyRules, conflict } from "../src/lib/drum-rules.ts"
import { fits, linkable, perform, soundLinks, toggleLink, toggleMark } from "../src/lib/marks.ts"
import { holdLengths } from "../src/lib/merge.ts"
import { findRuns, findSimilar } from "../src/lib/repeats.ts"
import { AS_DETECTED, Grid } from "../src/lib/rhythm.ts"
import { chooseClef, midi, musicXml, quantize } from "../src/lib/score.ts"
import { barTicks, tickTime } from "../src/lib/steps.ts"

type Marks = Parameters<typeof toggleMark>[0]
type Links = Parameters<typeof soundLinks>[0]
// 120 BPM, 4/4: a quarter lasts 0.5 s and has 12 ticks.
const beats = Array.from({ length: 33 }, (_, i) => i / 2)
const grid = new Grid({ beats, downbeats: beats.filter((_, i) => i % 4 === 0) }, AS_DETECTED, 16)
const size = barTicks(grid)
const note = (id: number, tick: number, length: number, p: number, marks?: Marks) => ({ id, on: tickTime(grid, tick), off: tickTime(grid, tick + length), p, exact: true, ...(marks && { marks }) })
const xml = (notes: ReturnType<typeof note>[], stem = "bass", links: Links = [], screen = false) =>
  musicXml(quantize(notes, grid, stem === "drums"), grid, { title: "t", part: "p", clef: chooseClef(stem, []), fifths: 0, links, screen })
const count = (s: string, what: RegExp) => s.match(what)?.length ?? 0
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`)
/** Velocities of the note-ons in a MIDI file, in order. */
async function velocities(sounds: ReturnType<typeof perform>, drums = true) {
  const bytes = new Uint8Array(await midi(sounds, grid, "", drums ? "drums" : 33).arrayBuffer())
  const on = drums ? 0x99 : 0x90
  return [...bytes].flatMap((b, i) => (b === on && bytes[i + 1] < 128 && bytes[i + 2] > 0 && bytes[i + 2] < 128 ? [bytes[i + 2]] : []))
}

for (const [mark, strokes] of [["flam", 1], ["drag", 2], ["ruff", 3]] as const)
  test(`${mark}: ${strokes} small notes before the hit, heard softer and before it, and written to MIDI`, async () => {
    const notes = [note(1, 0, 12, 36), note(2, 12, 12, 38, [mark])]
    const s = xml(notes, "drums").xml
    assert.equal(count(s, /<grace/g), strokes)
    assert.equal(count(s, /slash="yes"/g), strokes === 1 ? 1 : 0)
    assert.ok(s.indexOf('id="g2-0"') < s.indexOf('id="n2-0"'))
    const sounds = perform(notes, [], grid, "drums").filter((x) => x.p === 38)
    assert.equal(sounds.length, strokes + 1)
    near(sounds.at(-1)!.on, 0.5)
    for (const g of sounds.slice(0, -1)) assert.ok(g.on < 0.5 && g.on > 0.39 && g.level! < 0.5)
    const v = await velocities(perform(notes, [], grid, "drums"))
    assert.equal(v.length, strokes + 2)
    assert.ok(v.slice(1, -1).every((x) => x < 50) && v.at(-1) === 90)
  })
test("a grace stroke never falls before the start of the song", () => {
  assert.ok(perform([note(1, 0, 12, 38, ["ruff"])], [], grid, "drums").every((s) => s.on >= 0))
})
test("roll: tremolo strokes on the note, and fast hits for its whole length", async () => {
  const notes = [note(1, 0, 24, 38, ["roll"]), note(2, 24, 12, 38)]
  assert.match(xml(notes, "drums").xml, /<tremolo type="single">\d<\/tremolo>/)
  const sounds = perform(notes, [], grid, "drums")
  assert.ok(sounds.length > 8)
  assert.ok(sounds.slice(0, -1).every((s) => s.on < 1 && s.off <= 1))
  assert.equal((await velocities(sounds)).length, sounds.length)
})
test("accent is louder and ghost softer, in the sound and in MIDI", async () => {
  const notes = [note(1, 0, 12, 38, ["accent"]), note(2, 12, 12, 38, ["ghost"]), note(3, 24, 12, 38)]
  const s = xml(notes, "drums").xml
  assert.equal(count(s, /<accent\/>/g), 1)
  assert.equal(count(s, /<notehead parentheses="yes">normal/g), 1)
  const [a, g, plain] = await velocities(perform(notes, [], grid, "drums"))
  assert.ok(a > plain && plain > 2 * g, `${a} ${plain} ${g}`)
})
test("a ghost hi-hat keeps its cross", () => {
  assert.match(xml([note(1, 0, 12, 42, ["ghost"])], "drums").xml, /<notehead parentheses="yes">x</)
})
test("staccato: a dot, and half the length", () => {
  const notes = [note(1, 0, 12, 40, ["staccato"]), note(2, 12, 12, 41)]
  assert.equal(count(xml(notes).xml, /<staccato\/>/g), 1)
  near(perform(notes, [], grid, "bass")[0].off, 0.25)
})
test("marks that exclude each other replace each other", () => {
  assert.deepEqual(toggleMark(["flam", "accent"], "drag"), ["accent", "drag"])
  assert.deepEqual(toggleMark(["accent"], "ghost"), ["ghost"])
  assert.deepEqual(toggleMark(["flam"], "flam"), [])
})

for (const [kind, p, tag] of [["slur", 45, "slur"], ["slide", 45, "slide"], ["hammer", 45, "hammer-on"], ["pull", 35, "pull-off"]] as const)
  test(`${kind}: starts and stops once, also over a bar line, and joins the sound`, () => {
    const notes = [note(1, 36, 9, 40), note(2, 48, 12, p)]
    const links = [{ kind, a: 1, b: 2 }]
    const s = xml(notes, "bass", links).xml
    for (const type of ["start", "stop"]) assert.equal(count(s, new RegExp(`<${tag} type="${type}"`, "g")), 1)
    const [a, b] = perform(notes, links, grid, "bass")
    near(a.off, b.on)
    assert.equal(a.to, kind === "slide" ? p : undefined)
    assert.equal(b.level, kind === "slur" ? undefined : 0.7)
  })
test("the letters H and P are words on the screen only", () => {
  const notes = [note(1, 0, 12, 40), note(2, 12, 12, 45)]
  const links = [{ kind: "hammer" as const, a: 1, b: 2 }]
  assert.match(xml(notes, "bass", links, true).xml, /<words[^>]*>H<\/words>/)
  assert.doesNotMatch(xml(notes, "bass", links).xml, /<words[^>]*>H<\/words>/)
})
test("a chain of links gives every slur its own start and stop", () => {
  const notes = [0, 1, 2, 3].map((i) => note(i, i * 12, 12, 40 + i))
  const links = [0, 1, 2].map((i) => ({ kind: "slur" as const, a: i, b: i + 1 }))
  const s = xml(notes, "bass", links).xml
  assert.deepEqual([count(s, /<slur type="start"/g), count(s, /<slur type="stop"/g)], [3, 3])
})
test("links go when a note is deleted, or moved so that they no longer fit", () => {
  const [a, b] = [note(1, 0, 12, 40), note(2, 12, 12, 45)]
  const links = [{ kind: "hammer" as const, a: 1, b: 2 }]
  assert.deepEqual(soundLinks(links, [a, b]), links)
  assert.deepEqual(soundLinks(links, [a]), [])
  assert.deepEqual(soundLinks(links, [a, { ...b, p: 38 }]), [])
  assert.deepEqual(soundLinks(links, [{ ...a, on: 3, off: 4 }, b]), [])
  assert.ok(!fits("slide", a, { ...b, p: 40 }, [a, b]))
  const between = note(3, 6, 3, 50)
  assert.deepEqual(soundLinks(links, [a, between, b]), [])
  assert.equal(soundLinks([{ kind: "slur", a: 1, b: 2 }], [a, between, b]).length, 1)
})
test("two notes have one link at a time", () => {
  const one = toggleLink([], "slur", 1, 2)
  assert.deepEqual(toggleLink(one, "slide", 1, 2), [{ kind: "slide", a: 1, b: 2 }])
  assert.deepEqual(toggleLink(one, "slur", 1, 2), [])
})
test("hammer-ons and pull-offs are for bass and guitar only", () => {
  assert.ok(linkable("bass").includes("hammer") && linkable("electric_guitar").includes("pull"))
  assert.deepEqual(linkable("vocals"), ["slur", "slide"])
  assert.deepEqual(linkable("drums"), [])
})

const rules = ALL_RULES
test("a flam or a roll takes both hands, the feet stay free", () => {
  assert.equal(conflict({ p: 38, marks: ["flam"] }, [{ p: 42 }], rules), "hands")
  assert.equal(conflict({ p: 42 }, [{ p: 38, marks: ["roll"] }], rules), "hands")
  assert.equal(conflict({ p: 38, marks: ["flam"] }, [{ p: 36 }], rules), null)
  assert.equal(conflict({ p: 38, marks: ["accent"] }, [{ p: 42 }], rules), null)
  assert.equal(conflict({ p: 38, marks: ["flam"] }, [{ p: 42 }], { ...rules, rules: { ...rules.rules, hands: false } }), null)
})
test("the rules never hide a hit the user marked, nor its small notes", () => {
  const raw = [note(1, 0, 3, 38), note(2, 3, 3, 38), note(3, 12, 3, 38)]
  for (const mark of ["flam", "drag", "ruff", "roll"] as const) {
    const notes = raw.map((n) => ({ ...n, marks: [mark] }))
    assert.equal(applyRules(notes, raw, ALL_RULES, grid).kept.length, 3)
  }
})

const bars = (marks: Record<number, Marks>) => Array.from({ length: 12 }, (_, i) => note(i, i * 12, 12, 40 + (i % 4), marks[i]))
test("bars that differ in a mark are not repeats, but similar", () => {
  const same = quantize(bars({}), grid)
  assert.equal(findRuns(same, 0, 2, size)[0].times, 3)
  const other = quantize(bars({ 9: ["accent"] }), grid)
  const runs = findRuns(other, 0, 2, size)
  assert.equal(runs[0].times, 2)
  assert.equal(findSimilar(other, 0, 2, size, false, runs).length, 1)
})
test("bars that differ in a link are not repeats", () => {
  const chords = quantize(bars({}), grid)
  assert.equal(findRuns(chords, 0, 2, size, [{ kind: "slur", a: 0, b: 1 }])[0]?.from, 1)
  const all = [0, 4, 8].map((i) => ({ kind: "slur" as const, a: i, b: i + 1 }))
  assert.equal(findRuns(chords, 0, 2, size, all)[0].times, 3)
})

test("a deleted note leaves a rest of its length; the note before does not grow", () => {
  const notes = [note(1, 0, 12, 40), note(2, 12, 12, 41), note(3, 24, 12, 42)]
  const next = holdLengths(quantize(notes, grid), notes.filter((n) => n.id !== 2), grid)
  assert.deepEqual(quantize(next, grid).map((c) => [c.at, c.length]), [[0, 12], [24, 12]])
  const { rests } = xml(next)
  assert.deepEqual([rests[0].at, rests[0].length], [12, 12])
})
test("lengths become dots and ties, over beats and bar lines", () => {
  const dotted = xml([note(1, 0, 18, 40), note(2, 18, 6, 41)]).xml
  assert.match(dotted, /<type>quarter<\/type><dot\/>/)
  const across = xml([note(1, 36, 24, 40)]).xml
  assert.deepEqual([count(across, /<tied type="start"/g), count(across, /<tied type="stop"/g)], [1, 1])
})
test("a slur over several notes closes the small gaps between them, but keeps rests", () => {
  const notes = [note(1, 0, 11, 40), note(2, 12, 11, 41), note(3, 24, 6, 42), note(4, 36, 12, 43)]
  const [a, b, c] = perform(notes, [{ kind: "slur", a: 1, b: 4 }], grid, "bass")
  near(a.off, 0.5)
  near(b.off, 1)
  near(c.off, 1.25)
})
test("the stack and the ride bell have signs of their own and a footnote in the file for other programs", () => {
  const hits = [52, 53, 49, 51].map((p, id) => note(id, id * 12, 12, p))
  const file = xml(hits, "drums").xml
  assert.deepEqual([...file.matchAll(/<notehead>([^<]+)/g)].map((m) => m[1]), ["cross", "diamond", "x", "x"])
  assert.match(file, /<credit-words[^>]*>◆ [^<]+ {4}\+ [^<]+<\/credit-words>/)
  assert.doesNotMatch(xml(hits.slice(2), "drums").xml, /<credit/)
  assert.doesNotMatch(xml(hits, "drums", [], true).xml, /<credit/)
})
