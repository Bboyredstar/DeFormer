import type { Link, Mark, Note } from "@/lib/api"
import type { Grid } from "@/lib/rhythm"
import { quantize } from "./score.ts"
import { tickTime } from "./steps.ts"

/** Grace strokes in front of the hit. */
export const GRACES: Partial<Record<Mark, number>> = { flam: 1, drag: 2, ruff: 3 }
export const DRUM_MARKS: Mark[] = ["flam", "drag", "ruff", "roll", "accent", "ghost"]
export const PITCH_MARKS: Mark[] = ["accent", "staccato"]
export const LINKS: Link["kind"][] = ["slur", "slide", "hammer", "pull"]
/** Only one of each group fits on a note. */
const GROUPS: Mark[][] = [["flam", "drag", "ruff", "roll"], ["accent", "ghost"], ["staccato"]]

type Marked = { marks?: Mark[] }
export const has = (n: Marked, mark: Mark) => !!n.marks?.includes(mark)
export const graces = (n: Marked) => Math.max(0, ...(n.marks ?? []).map((m) => GRACES[m] ?? 0))
/** These strokes take both sticks. */
export const twoHands = (n: Marked) => graces(n) > 0 || has(n, "roll")

export function toggleMark(marks: Mark[] = [], mark: Mark): Mark[] {
  if (marks.includes(mark)) return marks.filter((m) => m !== mark)
  const group = GROUPS.find((g) => g.includes(mark))!
  return [...marks.filter((m) => !group.includes(m)), mark]
}

export const linkable = (stem: string) => (stem === "drums" ? [] : LINKS.filter((k) => stem === "bass" || stem.endsWith("guitar") || k === "slur" || k === "slide"))
const TOGETHER = 0.04 // seconds; notes this close belong to one chord
/** Whether two of the notes can be joined like this; a comes first. Only a slur may pass over other notes. */
export const fits = (kind: Link["kind"], a: Note, b: Note, notes: Note[]) =>
  a.on < b.on &&
  (kind === "slur" ||
    ((kind === "slide" ? a.p !== b.p : kind === "hammer" ? b.p > a.p : b.p < a.p) && !notes.some((n) => n.on > a.on + TOGETHER && n.on < b.on - TOGETHER)))

/** Drops links whose notes are gone or no longer fit, so that none is ever left hanging. */
export function soundLinks(links: Link[], notes: Note[]) {
  if (!links.length) return links
  const ids = new Map(notes.map((n) => [n.id, n]))
  return links.filter((l) => {
    const [a, b] = [ids.get(l.a), ids.get(l.b)]
    return a && b && fits(l.kind, a, b, notes)
  })
}
/** Sets or removes a link; two notes have at most one. */
export function toggleLink(links: Link[], kind: Link["kind"], a: number, b: number) {
  const others = links.filter((l) => l.a !== a || l.b !== b)
  return links.some((l) => l.a === a && l.b === b && l.kind === kind) ? others : [...others, { kind, a, b }]
}

/** One sound. level: 1 is a plain note. to: the pitch it slides to at its end. */
export type Sound = { on: number; off: number; p: number; level?: number; to?: number }
const APART = 0.032 // seconds between grace strokes
const FASTEST_ROLL = 0.055
const CLOSABLE = 0.15 // seconds; joined notes sound without a gap, but a rest between them stays

/** What is heard and exported to MIDI: grace strokes, rolls, accents and joined notes as single sounds. */
export function perform(notes: Note[], links: Link[], grid: Grid, stem: string): Sound[] {
  if (!links.length && !notes.some((n) => n.marks?.length)) return notes
  const drums = stem === "drums"
  const chords = notes.some((n) => has(n, "roll")) ? new Map(quantize(notes, grid, drums).flatMap((c) => c.notes.map((n) => [n.id, c] as const))) : null
  const ids = new Map(notes.map((n) => [n.id, n]))
  const from = new Map(links.map((l) => [l.a, l]))
  const into = new Map(links.map((l) => [l.b, l]))
  const slurs = links.flatMap((l) => (l.kind === "slur" ? [[ids.get(l.a)!, ids.get(l.b)!]] : []))
  const onsets = links.length ? notes.map((n) => n.on).sort((a, b) => a - b) : []
  const out: Sound[] = []
  for (const n of notes) {
    const level = has(n, "accent") ? 1.35 : has(n, "ghost") ? 0.35 : 1
    const strokes = graces(n)
    for (let i = strokes; i > 0; i--) {
      const on = n.on - i * APART
      if (on >= 0) out.push({ on, off: on + 0.03, p: n.p, level: level * (strokes === 1 ? 0.45 : 0.4) })
    }
    const chord = chords?.get(n.id)
    if (has(n, "roll") && chord) {
      const length = Math.max(2 * FASTEST_ROLL, tickTime(grid, chord.at + chord.length) - tickTime(grid, chord.at))
      const count = Math.max(2, Math.floor(length / FASTEST_ROLL))
      for (let i = 0; i < count; i++) out.push({ on: n.on + (i * length) / count, off: n.on + ((i + 0.8) * length) / count, p: n.p, level: level * (i ? 0.6 : 0.9) })
      continue
    }
    const link = from.get(n.id)
    const next = link && ids.get(link.b)
    const joined = into.get(n.id)
    const sound: Sound = { on: n.on, off: has(n, "staccato") ? n.on + (n.off - n.on) / 2 : n.off, p: n.p }
    if ((next && link.kind !== "slur") || slurs.some(([a, b]) => n.on > a.on - TOGETHER && n.on < b.on - TOGETHER)) {
      const following = onsets.find((on) => on > n.on + TOGETHER)
      if (following !== undefined && following - sound.off < CLOSABLE && !has(n, "staccato")) sound.off = following
    }
    if (next && link.kind === "slide") sound.to = next.p
    const soft = joined && joined.kind !== "slur" ? 0.7 : 1
    if (level * soft !== 1) sound.level = level * soft
    out.push(sound)
  }
  return out.sort((a, b) => a.on - b.on)
}
