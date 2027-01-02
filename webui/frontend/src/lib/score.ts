import type { Link, Note } from "@/lib/api"
import type { Grid } from "@/lib/rhythm"
import { drumOf, DRUMS, footnotes } from "./drums.ts"
import { graces, has, type Sound } from "./marks.ts"
import { printedBars, runAt, type Run } from "./repeats.ts"
import { barTicks, QUARTER, quarterOf, settle, SIXTEENTH, THIRD, tickAt, tripletsIn } from "./steps.ts"
import { text } from "./text.ts"

/** One moment of the staff. Positions and lengths are in ticks, see steps.ts. */
export type Chord = { at: number; length: number; notes: Note[] }
/** Where a drawn element stands, so the playhead can find it by id. */
export type Mark = { id: string; at: number }
export type Rest = Mark & { length: number }
export type Clef = { sign: "G" | "F" | "percussion"; line: number; octave: number }

/** Puts free-time notes on the grid: one voice, chords share a length, tiny gaps are closed. */
export function quantize(notes: Note[], grid: Grid, drums = false): Chord[] {
  const first = grid.firstBar * barTicks(grid)
  const end = (grid.lastBar + 1) * barTicks(grid)
  const triplets = tripletsIn(notes, grid)
  const step = (time: number) => settle(tickAt(grid, time), triplets)
  const smallest = (at: number) => (triplets.has(quarterOf(at)) ? THIRD : SIXTEENTH)
  const slots = new Map<number, Note[]>()
  for (const n of notes) {
    const at = Math.min(end - smallest(end - 1), Math.max(first, step(n.on)))
    const chord = slots.get(at) ?? []
    if (!chord.some((other) => other.p === n.p)) chord.push(n)
    slots.set(at, chord)
  }
  const starts = [...slots.keys()].sort((a, b) => a - b)
  return starts.map((at, i) => {
    const chord = slots.get(at)!.sort((a, b) => a.p - b.p)
    const lengths = chord.map((n) => Math.max(smallest(at), step(n.off) - step(n.on))).sort((a, b) => a - b)
    const room = (starts[i + 1] ?? end) - at
    if (drums) {
      // Hits have no length of their own: write them up to the next hit, but never across a beat.
      const group = grid.unit === 2 ? 18 : QUARTER
      const most = Math.min(room, group - (((at % group) + group) % group))
      return { at, notes: chord, length: most === 15 ? 12 : most }
    }
    const wanted = Math.max(smallest(at), settle(at + lengths[lengths.length >> 1], triplets) - at)
    return { at, notes: chord, length: room < wanted || (room - wanted <= smallest(at) && !chord.some((n) => n.exact)) ? room : wanted }
  })
}

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
const FIFTHS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5]

/** Key signature (sharps > 0, flats < 0) from how long each pitch class sounds. */
export function findKey(notes: Note[]) {
  const weight = new Array<number>(12).fill(0)
  for (const n of notes) weight[n.p % 12] += Math.min(2, n.off - n.on)
  let best = { score: -Infinity, fifths: 0 }
  for (let tonic = 0; tonic < 12; tonic++)
    for (const [profile, third] of [[MAJOR, 0], [MINOR, 3]] as const) {
      const mean = profile.reduce((a, b) => a + b) / 12
      const score = weight.reduce((sum, w, pc) => sum + w * (profile[(pc - tonic + 12) % 12] - mean), 0)
      if (score > best.score) best = { score, fifths: FIFTHS[(tonic + third) % 12] }
    }
  return best.fifths
}

const SHARP = [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [3, 0], [3, 1], [4, 0], [4, 1], [5, 0], [5, 1], [6, 0]]
const FLAT = [[0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0], [4, -1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]]
const NATURAL = [0, 2, 4, 5, 7, 9, 11]
const spell = (p: number, fifths: number) => {
  const [step, alter] = (fifths < 0 ? FLAT : SHARP)[p % 12]
  return { step, alter, octave: Math.floor(p / 12) - 1 }
}
const keyAlter = (step: number, fifths: number) =>
  fifths > 0 ? ([3, 0, 4, 1, 5, 2, 6].indexOf(step) < fifths ? 1 : 0) : [6, 2, 5, 1, 4, 0, 3].indexOf(step) < -fifths ? -1 : 0

/** Pitch -> diatonic staff position, counted like pitchAtStep. */
export const stepOfPitch = (p: number, fifths: number) => {
  const { step, octave } = spell(p, fifths)
  return octave * 7 + step
}
/** For example "B♭2". */
export const pitchName = (p: number, fifths: number) => {
  const { step, alter, octave } = spell(p, fifths)
  return `${"CDEFGAB"[step]}${["♭", "", "♯"][alter + 1]}${octave}`
}
/** Diatonic staff position (C0 = 0) -> pitch in the key. */
export const pitchAtStep = (step: number, fifths: number) =>
  12 * (Math.floor(step / 7) + 1) + NATURAL[((step % 7) + 7) % 7] + keyAlter(((step % 7) + 7) % 7, fifths)

export function chooseClef(stem: string, notes: Note[]): Clef {
  if (stem === "drums") return { sign: "percussion", line: 2, octave: 0 }
  if (stem === "bass") return { sign: "F", line: 4, octave: -1 }
  if (stem.endsWith("guitar")) return { sign: "G", line: 2, octave: -1 }
  const pitches = notes.map((n) => n.p).sort((a, b) => a - b)
  const middle = pitches[pitches.length >> 1] ?? 64
  if (middle >= 60) return { sign: "G", line: 2, octave: 0 }
  return stem === "vocals" ? { sign: "G", line: 2, octave: -1 } : { sign: "F", line: 4, octave: 0 }
}
/** Staff position of the bottom line, counted like pitchAtStep. */
export const bottomStep = (clef: Clef) => (clef.sign !== "F" ? 4 * 7 + 2 : 2 * 7 + 4) + clef.octave * 7

const TYPES: Record<number, [string, boolean]> = {
  48: ["whole", false], 36: ["half", true], 24: ["half", false], 18: ["quarter", true], 12: ["quarter", false],
  9: ["eighth", true], 6: ["eighth", false], 3: ["16th", false],
  8: ["quarter", false], 4: ["eighth", false], // inside a triplet
}
const inTriplet = (length: number) => length === 4 || length === 8

/** Splits a length into printable values without hiding the beats. */
function values(at: number, length: number, bar: number, compound: boolean, triplet: (at: number) => boolean) {
  const out: number[] = []
  const group = compound ? 18 : QUARTER
  const end = at + length
  while (length > 0) {
    const inside = at % group
    if (triplet(at) && (inside || length < QUARTER)) {
      out.push(Math.min(length, QUARTER - inside))
      at += out.at(-1)!
      length = end - at
      continue
    }
    // Stop before a triplet that this length only partly fills.
    const free = triplet(end) && end % QUARTER ? length - (end % QUARTER) : length
    const limit = inside ? group - inside : bar - at
    const allowed = compound ? [36, 18, 12, 9, 6, 3] : [48, 36, 24, 18, 12, 9, 6, 3]
    const value = allowed.find((v) => v <= free && v <= limit && (inside % 6 === 0 || v <= 9) && !(v === 18 && !compound && inside))!
    out.push(value)
    at += value
    length -= value
  }
  return out
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/** Numbers overlapping slurs apart, as MusicXML wants. */
function numberLinks(links: Link[], chords: Chord[], shown: (at: number) => boolean) {
  const place = new Map(chords.flatMap((c) => c.notes.map((n) => [n.id, c] as const)))
  const ends: number[] = []
  return links
    .flatMap((l) => {
      const [a, b] = [place.get(l.a), place.get(l.b)]
      return a && b && a.at < b.at && shown(a.at) && shown(b.at) ? [{ ...l, from: a.at, to: b.at }] : []
    })
    .sort((x, y) => x.from - y.from)
    .map((l) => {
      let i = ends.findIndex((end) => end < l.from)
      if (i < 0) i = ends.length
      ends[i] = l.to
      return { ...l, number: i + 1 }
    })
}

/** Kick and pedal hi-hat. They are written as a voice of their own, with stems down. */
export const isFoot = (p: number) => p === 36 || p === 44

/** The hits of one voice, each written up to the next hit of that voice, but never across a beat. */
function voiceOf(chords: Chord[], mine: (p: number) => boolean, group: number): Chord[] {
  const own = chords.flatMap((c) => {
    const notes = c.notes.filter((n) => mine(n.p))
    return notes.length ? [{ ...c, notes }] : []
  })
  return own.map((c, i) => {
    const most = Math.min((own[i + 1]?.at ?? Infinity) - c.at, group - (((c.at % group) + group) % group))
    return { ...c, length: most === 15 ? 12 : most }
  })
}

type Printed = { at: number; length: number; chord: Chord | null; start: boolean; stop: boolean; id: string }

export function musicXml(chords: Chord[], grid: Grid, info: { title: string; part: string; credit?: string; clef: Clef; fifths: number; runs?: Run[]; only?: { from: number; bars: number }; links?: Link[]; screen?: boolean; strip?: { clef: boolean } }) {
  const { clef, fifths, runs = [], only, links = [], screen, strip } = info
  const printed = printedBars(runs, grid.firstBar, grid.lastBar).filter((bar) => !only || (bar >= only.from && bar < only.from + only.bars))
  const drums = clef.sign === "percussion"
  const size = barTicks(grid)
  const compound = grid.meter === "6/8"
  const [beats, type] = grid.meter.split("/")
  // A start or an end off the sixteenth grid can only be a third of a quarter.
  const triplets = new Set(chords.flatMap((c) => [c.at, c.at + c.length]).filter((at) => at % SIXTEENTH).map(quarterOf))
  /** One mark for each position: a note, or a rest where nothing sounds. */
  const marks = new Map<number, Mark & { rest: boolean }>()
  const rests: Rest[] = []
  const group = compound ? 18 : QUARTER
  const voices = drums ? [voiceOf(chords, (p) => !isFoot(p), group), voiceOf(chords, isFoot, group)] : [chords]
  const joins = numberLinks(links, chords, (at) => printed.includes(Math.floor(at / size)))
  const bars: string[] = []
  for (const bar of printed) {
    const from = bar * size
    const sounding = voices.map((voice) => voice.some((c) => c.at < from + size && c.at + c.length > from))
    /** One voice of this bar. Rests are printed only in the voice that leads: the hands, or the feet when they play alone. */
    const write = (own: Chord[], number: number) => {
      const quiet = number !== (sounding[0] || !sounding[1] ? 0 : 1)
      const stem = drums ? `<stem>${number ? "down" : "up"}</stem>` : ""
      const items: Printed[] = []
      let at = from
      const put = (to: number, chord: Chord | null) => {
        for (const length of values(at - from, to - at, size, compound, (inBar) => triplets.has(quarterOf(from + inBar)))) {
          const id = chord ? `n${chord.notes[0].id}-${at - chord.at}` : `${number ? "q" : "r"}${at - from}-${bar + 1}`
          items.push({ at, length, chord, id, start: !!chord && at + length < chord.at + chord.length, stop: !!chord && at > chord.at })
          if (chord ? marks.get(at)?.rest !== false : !quiet && !marks.has(at)) marks.set(at, { id, at, rest: !chord })
          if (!chord && !quiet) rests.push({ id, at, length })
          at += length
        }
      }
      for (const chord of own) {
        const a = Math.max(from, chord.at)
        const b = Math.min(from + size, chord.at + chord.length)
        if (b <= a) continue
        if (a > at) put(a, null)
        put(b, chord)
      }
      if (at < from + size) put(from + size, null)

      // Beams join eighths and sixteenths inside one beat.
      const beams = items.map(() => ["", ""])
      for (let i = 0; i < items.length; ) {
        let j = i
        const key = Math.floor((items[i].at - from) / group)
        while (j < items.length && items[j].chord && items[j].length < QUARTER && items[j].length !== 8 && Math.floor((items[j].at - from) / group) === key) j++
        if (j - i > 1) {
          for (let k = i; k < j; k++) {
            beams[k][0] = k === i ? "begin" : k === j - 1 ? "end" : "continue"
            if (items[k].length > SIXTEENTH) continue
            const before = k > i && items[k - 1].length === SIXTEENTH
            const after = k < j - 1 && items[k + 1].length === SIXTEENTH
            beams[k][1] = before && after ? "continue" : after ? "begin" : before ? "end" : k > i ? "backward hook" : "forward hook"
          }
        }
        i = Math.max(j, i + 1)
      }

      const seen = new Map<number, number>()
      const body = items.map((item, i) => {
        const [name, dot] = TYPES[item.length]
        const third = inTriplet(item.length)
        const change = third ? "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>" : ""
        const tuplet = !third ? "" : item.at % QUARTER === 0 ? '<tuplet type="start" bracket="yes"/>' : (item.at + item.length) % QUARTER === 0 ? '<tuplet type="stop"/>' : ""
        const signs = (extra: string) => (extra ? `<notations>${extra}</notations>` : "")
        const tail = `<duration>${item.length}</duration>`
        const shape = `<voice>${number + 1}</voice><type>${name}</type>${dot ? "<dot/>" : ""}`
        if (!item.chord) {
          const whole = item.length === size
          return `<note id="${item.id}"${quiet ? ' print-object="no"' : ""}><rest${whole ? ' measure="yes"' : ""}/>${tail}${whole ? `<voice>${number + 1}</voice>` : shape + change + signs(tuplet)}</note>`
        }
        const first = !item.stop
        const { notes } = item.chord
        // Grace strokes are small notes in front of the hit; several drums end on the same one.
        const most = first ? Math.max(...notes.map(graces)) : 0
        const small = Array.from({ length: most }, (_, i) => {
          const beam = most > 1 ? [1, 2].map((l) => `<beam number="${l}">${i === 0 ? "begin" : i === most - 1 ? "end" : "continue"}</beam>`).join("") : ""
          return notes.filter((n) => graces(n) >= most - i).map((n, k) => {
            const drum = drumOf(n.p)
            return `<note id="g${n.id}-${i}"><grace${most === 1 ? ' slash="yes"' : ""}/>${k ? "<chord/>" : ""}<unpitched><display-step>${drum.step}</display-step><display-octave>${drum.octave}</display-octave></unpitched>` +
              `<instrument id="P1-I${drum.midi}"/><voice>${number + 1}</voice><type>${most === 1 ? "eighth" : "16th"}</type>${stem}${drum.head ? `<notehead>${drum.head}</notehead>` : ""}${k ? "" : beam}</note>`
          }).join("")
        }).join("")
        // Accents, dots and tremolo strokes belong to the whole chord.
        const flags = item.length >= QUARTER || item.length === 8 ? 0 : item.length > SIXTEENTH ? 1 : 2
        const any = (mark: "accent" | "staccato" | "roll") => notes.some((n) => has(n, mark))
        const played =
          (any("roll") ? `<ornaments><tremolo type="single">${3 - flags}</tremolo></ornaments>` : "") +
          (first && (any("accent") || any("staccato")) ? `<articulations>${any("accent") ? "<accent/>" : ""}${any("staccato") ? "<staccato/>" : ""}</articulations>` : "")
        const letters: string[] = []
        const joinsOf = (id: number) => joins.map((l) => {
          const [starts, stops] = [l.a === id && (l.kind === "slide" ? !item.start : first), l.b === id && first]
          if (!starts && !stops) return ""
          const kind = starts ? "start" : "stop"
          if (l.kind === "slide") return `<slide type="${kind}" number="${l.number}" line-type="solid"/>`
          const slur = `<slur type="${kind}" number="${l.number}"/>`
          if (l.kind === "slur") return slur
          const [tag, letter] = l.kind === "hammer" ? ["hammer-on", "H"] : ["pull-off", "P"]
          if (starts) letters.push(letter)
          return `${slur}<technical><${tag} type="${kind}" number="${l.number}">${starts ? letter : ""}</${tag}></technical>`
        }).join("")
        const written = notes
          .map((n, k) => {
            if (drums) {
              const drum = drumOf(n.p)
              return (
                `<note id="n${n.id}-${item.at - item.chord!.at}">${k ? "<chord/>" : ""}<unpitched><display-step>${drum.step}</display-step><display-octave>${drum.octave}</display-octave></unpitched>` +
                `${tail}<instrument id="P1-I${drum.midi}"/>${shape}${change}${stem}${drum.head || has(n, "ghost") ? `<notehead${has(n, "ghost") ? ' parentheses="yes"' : ""}>${drum.head ?? "normal"}</notehead>` : ""}` +
                `${k ? "" : beams[i].map((b, l) => (b ? `<beam number="${l + 1}">${b}</beam>` : "")).join("") + signs(tuplet + played)}</note>`
              )
            }
            const { step, alter, octave } = spell(n.p, fifths)
            const line = octave * 7 + step
            const sign = item.stop || (seen.get(line) ?? keyAlter(step, fifths)) === alter ? "" : ["flat", "natural", "sharp"][alter + 1]
            seen.set(line, alter)
            const tie = (tag: string) => `${item.stop ? `<${tag} type="stop"/>` : ""}${item.start ? `<${tag} type="start"/>` : ""}`
            return (
              `<note id="n${n.id}-${item.at - item.chord!.at}">${k ? "<chord/>" : ""}<pitch><step>${"CDEFGAB"[step]}</step>` +
              `${alter ? `<alter>${alter}</alter>` : ""}<octave>${octave}</octave></pitch>${tail}${tie("tie")}${shape}` +
              `${sign ? `<accidental>${sign}</accidental>` : ""}${change}` +
              (k ? "" : beams[i].map((b, l) => (b ? `<beam number="${l + 1}">${b}</beam>` : "")).join("")) +
              `${signs(tie("tied") + joinsOf(n.id) + (k ? "" : tuplet + played))}</note>`
            )
          })
          .join("")
        // The engraver on the screen leaves these letters out; other programs write them from <technical>.
        const above = screen && letters.length ? `<direction placement="above"><direction-type><words font-style="normal">${letters[0]}</words></direction-type></direction>` : ""
        return above + small + written
      })
      return body.join("")
    }
    const body = write(voices[0], 0) + (sounding[1] ? `<backup><duration>${size}</duration></backup>${write(voices[1], 1)}` : "")
    const head =
      bar === printed[0]
        ? `<attributes><divisions>${QUARTER}</divisions><key><fifths>${fifths}</fifths></key><time${strip ? ' print-object="no"' : ""}><beats>${beats}</beats><beat-type>${type}</beat-type></time>` +
          `<clef${strip && !strip.clef ? ' print-object="no"' : ""}><sign>${clef.sign}</sign><line>${clef.line}</line>${clef.octave ? `<clef-octave-change>${clef.octave}</clef-octave-change>` : ""}</clef></attributes>` +
          (only ? "" : `<direction placement="above"><direction-type><metronome><beat-unit>${compound ? "eighth" : "quarter"}</beat-unit><per-minute>${Math.round(grid.bpm)}</per-minute></metronome></direction-type><sound tempo="${(grid.bpm * grid.unit) / 4}"/></direction>`)
        : ""
    // The first pass is printed between repeat signs; later bars keep their real numbers.
    const run = runAt(runs, bar)
    const opens = run?.from === bar
      ? '<barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>' +
        `<direction placement="above"><direction-type><words font-weight="bold">${escape(text.times(run.times))}</words></direction-type></direction>`
      : ""
    const closes = run && bar === run.from + run.bars - 1
      ? `<barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward" times="${run.times}"/></barline>`
      : bar === grid.lastBar && !only ? '<barline location="right"><bar-style>light-heavy</bar-style></barline>' : ""
    bars.push(`<measure number="${grid.label(bar)}"${bar < 0 ? ' implicit="yes"' : ""}>${head}${opens}${body}${closes}</measure>`)
  }
  const kit = drums
    ? DRUMS.map((d) => `<score-instrument id="P1-I${d.midi}"><instrument-name>${escape(text.drums[d.midi])}</instrument-name></score-instrument>`).join("") +
      DRUMS.map((d) => `<midi-instrument id="P1-I${d.midi}"><midi-channel>10</midi-channel><midi-unpitched>${d.midi + 1}</midi-unpitched></midi-instrument>`).join("")
    : ""
  const signs: Record<string, string> = { cross: "+", diamond: "\u25C6" }
  const notes = drums && !screen && !only && !strip ? footnotes(chords.flatMap((c) => c.notes)) : []
  const footnote = notes.length
    ? `<credit page="1"><credit-words default-x="600" default-y="50" justify="center" valign="bottom">${escape(notes.map((d) => `${signs[d.head!]} ${text.drums[d.midi]}`).join("    "))}</credit-words></credit>`
    : ""
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n` +
    `<score-partwise version="4.0"><work><work-title>${escape(info.title)}</work-title></work>` +
    `<identification>${info.credit ? `<rights>${escape(info.credit)}</rights>` : ""}<encoding><software>Stemroom</software></encoding></identification>${footnote}` +
    `<part-list><score-part id="P1"><part-name>${escape(info.part)}</part-name>${kit}</score-part></part-list><part id="P1">${bars.join("\n")}</part></score-partwise>`
  return { xml, marks: [...marks.values()].sort((a, b) => a.at - b.at), rests, printed }
}

/** MIDI file whose tempo follows the grid, so bars line up in any DAW. */
export function midi(notes: Sound[], grid: Grid, name: string, program: number | "drums") {
  const channel = program === "drums" ? 9 : 0
  const TICKS = 480
  const perBeat = (TICKS * grid.unit) / 4
  const origin = grid.firstBar * grid.perBar
  const tick = (time: number) => Math.max(0, Math.round((grid.beatAt(time) - origin) * perBeat))
  const events: { at: number; order: number; bytes: number[] }[] = []
  const ascii = [...new TextEncoder().encode(name)].slice(0, 100)
  const [beats, type] = grid.meter.split("/").map(Number)
  events.push({ at: 0, order: 0, bytes: [0xff, 3, ascii.length, ...ascii] })
  events.push({ at: 0, order: 0, bytes: [0xff, 0x58, 4, beats, Math.log2(type), 24, 8] })
  if (program !== "drums") events.push({ at: 0, order: 0, bytes: [0xc0, program] })
  for (let b = origin; b < (grid.lastBar + 1) * grid.perBar; b++) {
    const micro = Math.round(((grid.timeAt(b + 1) - grid.timeAt(b)) * 1e6 * 4) / grid.unit)
    events.push({ at: (b - origin) * perBeat, order: 1, bytes: [0xff, 0x51, 3, (micro >> 16) & 255, (micro >> 8) & 255, micro & 255] })
  }
  for (const n of notes) {
    const on = tick(n.on)
    events.push({ at: on, order: 3, bytes: [0x90 | channel, n.p, Math.min(127, Math.round(90 * (n.level ?? 1)))] }, { at: Math.max(on + 20, tick(n.off)), order: 2, bytes: [0x80 | channel, n.p, 0] })
  }
  events.sort((a, b) => a.at - b.at || a.order - b.order)
  const track: number[] = []
  let now = 0
  for (const e of events) {
    let delta = e.at - now
    const digits = [delta & 127]
    while ((delta >>= 7)) digits.unshift((delta & 127) | 128)
    track.push(...digits, ...e.bytes)
    now = e.at
  }
  track.push(0, 0xff, 0x2f, 0)
  const u32 = (v: number) => [(v >> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255]
  return new Blob([new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, TICKS >> 8, TICKS & 255, 0x4d, 0x54, 0x72, 0x6b, ...u32(track.length), ...track])], { type: "audio/midi" })
}
