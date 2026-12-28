import assert from "node:assert/strict"
import { test } from "node:test"

import { audibleLevel, flowsInto, silenced, withoutPart, type Channel } from "../src/lib/mix.ts"
import { Player, type Settings } from "../src/lib/player.ts"
import { AS_DETECTED, Grid } from "../src/lib/rhythm.ts"

const channel: Channel = { volume: 1, pan: 0, muted: false, solo: false, source: "recording" }
const mixer = (...changes: Partial<Channel>[]) => changes.map((c) => ({ ...channel, ...c }))

test("muting my part leaves the mixer as it was and wins over solo", () => {
  const all = mixer({ solo: true }, {}, { muted: true })
  const now = withoutPart(all, 0)
  assert.deepEqual(now.map((_, i) => audibleLevel(now, i)), [0, 1, 0])
  assert.deepEqual(all, mixer({ solo: true }, {}, { muted: true }))
  assert.equal(withoutPart(all, null), all)
})
test("the reason for silence names solo and muted stems", () => {
  assert.equal(silenced(mixer({}, {})), null)
  assert.deepEqual(silenced(mixer({}, { solo: true }, { muted: true })), { only: [1] })
  assert.deepEqual(silenced(mixer({ muted: true }, {}, { volume: 0 })), { muted: [0, 2] })
})
test("a loop is taken over without a cut only when prepared sound stays inside it", () => {
  assert.ok(flowsInto({ from: 1, to: 9 }, 3, 4))
  assert.ok(!flowsInto({ from: 1, to: 3.5 }, 3, 4))
  assert.ok(!flowsInto({ from: 5, to: 9 }, 3, 4))
  assert.ok(!flowsInto({ from: 1, to: 9 }, 3, 2), "already jumped back")
})

// A sound card without sound: it records when each piece of the recording plays.
const RATE = 8000
type Played = { from: number; to: number }
let now = 0
let played: { from: number; to: number }[] = []
class Param {
  setTargetAtTime() {}
  setValueAtTime() {}
  exponentialRampToValueAtTime() {}
}
class Node {
  gain = new Param()
  pan = new Param()
  connect(to: unknown) { return to }
}
class Source extends Node {
  entry: Played = { from: Infinity, to: Infinity }
  length: number
  onended = () => {}
  constructor(_: unknown, { buffer }: { buffer: { length: number } }) { super(); this.length = buffer.length / RATE }
  start(at: number) { played.push(Object.assign(this.entry, { from: at, to: at + this.length })) }
  stop(at = now) { this.entry.to = Math.min(this.entry.to, Math.max(this.entry.from, at)) }
}
class Oscillator extends Node { onended = () => {}; start() {} stop() {} }
const cards: Context[] = []
class Context extends Node {
  destination = {}
  state = "running"
  resumed = 0
  onstatechange = () => {}
  constructor() { super(); cards.push(this) }
  get currentTime() { return now }
  resume() { this.resumed++; this.state = "running"; return Promise.resolve() }
  close() { return Promise.resolve() }
  createGain() { return new Node() }
  createStereoPanner() { return new Node() }
  createBuffer(_: number, length: number) { return { length, copyToChannel() {} } }
}
Object.assign(globalThis, { AudioContext: Context, GainNode: Node, OscillatorNode: Oscillator, AudioBufferSourceNode: Source })
globalThis.fetch = (async () => {
  await new Promise((r) => setTimeout(r, 120)) // a slow disk
  return new Response(new Int16Array(4 * RATE * 2).fill(9000))
}) as unknown as typeof fetch

const song = { id: "x", duration: 40, rate: RATE, stems: [{ name: "bass", db: 0, peaks: [] }] } as never
const grid = new Grid(null, AS_DETECTED, 40)
const settings = (loop: Settings["loop"], speed = 1): Settings => ({ channels: [channel], notes: [undefined], grid, metronome: false, metronomeVolume: 1, countIn: false, countInRepeat: false, loop, speed })
const wait = async (ms: number) => {
  const end = performance.now() + ms
  let last = performance.now()
  while (last < end) {
    await new Promise((r) => setTimeout(r, 4))
    const at = performance.now()
    now += (at - last) / 1000
    last = at
  }
}
/** The longest hole in the sound between two moments. */
function hole(from: number, to: number) {
  let covered = from
  let worst = 0
  for (const p of played.filter((p) => p.to > p.from).sort((a, b) => a.from - b.from)) {
    if (p.from >= to) break
    worst = Math.max(worst, p.from - covered)
    covered = Math.max(covered, p.to)
  }
  return Math.max(worst, to - covered)
}
for (const speed of [1, 0.5])
  test(`the sound never stops while the loop moves, at ${speed * 100}%`, async (t) => {
    played = []
    const player = new Player(song, settings(null, speed))
    t.after(() => player.dispose())
    player.toggle()
    await wait(700)
    const start = now
    // The loop closes around the playhead, jumps far away again and again, and is cleared.
    for (const loop of [{ from: 0, to: 3 }, { from: 0, to: 6 }, { from: 9, to: 10 }, { from: 17, to: 18 }, { from: 25, to: 26 }, { from: 33, to: 34 }, null]) {
      player.update(settings(loop, speed))
      await wait(90)
    }
    await wait(900)
    assert.ok(player.playing)
    const longest = hole(start, now)
    assert.ok(longest < 0.002, `silent for ${longest.toFixed(3)} s`)
  })
test("a loop that already holds the playhead does not restart the sound", async (t) => {
  played = []
  const player = new Player(song, settings(null))
  t.after(() => player.dispose())
  player.toggle()
  await wait(500)
  const before = played.map((p) => p.to)
  player.update(settings({ from: 0, to: 20 }))
  await wait(100)
  assert.deepEqual(played.slice(0, before.length).map((p) => p.to), before)
})
test("pausing during a jump silences the old sound too", async (t) => {
  played = []
  const player = new Player(song, settings(null))
  t.after(() => player.dispose())
  player.toggle()
  await wait(500)
  player.seek(30)
  player.pause()
  assert.ok(played.every((p) => p.to <= Math.max(p.from, now)))
})
test("sound that the system stops while playing is started again", async (t) => {
  const player = new Player(song, settings(null))
  t.after(() => player.dispose())
  player.toggle()
  await wait(300)
  const card = cards.at(-1)!
  const before = card.resumed
  card.state = "interrupted"
  card.onstatechange()
  assert.equal(card.resumed, before + 1)
  player.pause()
  card.state = "suspended"
  card.onstatechange()
  assert.equal(card.resumed, before + 1, "not while paused")
})
