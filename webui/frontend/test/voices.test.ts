import assert from "node:assert/strict"
import { test } from "node:test"

import { AS_DETECTED, Grid } from "../src/lib/rhythm.ts"
import { chooseClef, musicXml, quantize } from "../src/lib/score.ts"
import { tickTime } from "../src/lib/steps.ts"

// 120 BPM, 4/4: a quarter lasts 0.5 s and has 12 ticks.
const beats = Array.from({ length: 17 }, (_, i) => i / 2)
const grid = new Grid({ beats, downbeats: beats.filter((_, i) => i % 4 === 0) }, AS_DETECTED, 8)
const hit = (id: number, tick: number, p: number) => ({ id, on: tickTime(grid, tick), off: tickTime(grid, tick) + 0.1, p })
const score = (notes: ReturnType<typeof hit>[]) => musicXml(quantize(notes, grid, true), grid, { title: "t", part: "p", clef: chooseClef("drums", []), fifths: 0 })
const bar = (xml: string, n: number) => xml.split("<measure")[n]
const notes = (xml: string) => xml.match(/<note .*?<\/note>/g) ?? []
const sum = (list: string[]) => list.reduce((all, n) => all + (n.includes("<chord/>") ? 0 : Number(/<duration>(\d+)/.exec(n)![1])), 0)

test("hands have stems up, kick and pedal share one stem down", () => {
  const first = bar(score([hit(1, 0, 38), hit(2, 6, 42), hit(3, 0, 36), hit(4, 0, 44)]).xml, 1)
  const [hands, feet] = first.split("<backup><duration>48</duration></backup>").map(notes)
  const stem = (id: number, list: string[]) => /<stem>(\w+)/.exec(list.find((n) => n.includes(`id="n${id}-0"`))!)![1]
  assert.deepEqual([stem(1, hands), stem(2, hands), stem(3, feet), stem(4, feet)], ["up", "up", "down", "down"])
  assert.match(feet.find((n) => n.includes('id="n4-0"') || n.includes('id="n3-0"'))!, /<type>quarter/)
  assert.ok(feet.some((n) => n.includes("<chord/>")))
  assert.equal(sum(hands), 48)
  assert.equal(sum(feet), 48)
})
test("a kick under two eighths is a quarter and does not cut the hands", () => {
  const first = bar(score([hit(1, 0, 42), hit(2, 6, 42), hit(3, 3, 36)]).xml, 1)
  assert.match(first, /id="n1-0".*?<type>eighth/)
  assert.match(first, /id="n3-0"><unpitched>.*?<type>eighth<\/type><dot\/>/)
})
test("rests are printed once: with the hands, or with feet that play alone", () => {
  const { xml } = score([hit(1, 0, 38), hit(2, 0, 36), hit(3, 48, 36)])
  const shown = (n: number) => notes(bar(xml, n)).filter((x) => x.includes("<rest") && !x.includes('print-object="no"')).map((x) => (x.includes("<voice>2") ? 2 : 1))
  assert.ok(shown(1).length && shown(1).every((v) => v === 1))
  assert.ok(shown(2).length && shown(2).every((v) => v === 2))
  assert.deepEqual(shown(3), [1])
  assert.ok(!bar(xml, 3).includes("<backup>"))
})
test("each position has one mark, in order, and a hit wins over a rest", () => {
  const { marks } = score([hit(1, 0, 38), hit(2, 12, 36), hit(3, 24, 38), hit(4, 0, 36)])
  const at = marks.map((m) => m.at)
  assert.deepEqual(at, [...new Set(at)].sort((a, b) => a - b))
  assert.equal(marks.find((m) => m.at === 12)!.id, "n2-0")
})
