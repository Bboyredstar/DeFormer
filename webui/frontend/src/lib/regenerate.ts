import type { Link, Note, StemDoc } from "@/lib/api"
import type { Grid } from "@/lib/rhythm"
import { applyStemRules, type StemRule } from "./stem-rules.ts"
import { barTicks, SIXTEENTH, tickTime } from "./steps.ts"

const NEAR = 0.05 // seconds; two runs of the model place the same note closer than this

/** Whether two notes say the same, apart from their ids. The end of a drum hit means nothing. */
export const same = (a: Note, b: Note, drums: boolean) =>
  a.p === b.p && Math.abs(a.on - b.on) < 1e-4 && (drums || Math.abs(a.off - b.off) < 1e-4) &&
  !a.low === !b.low && !a.exact === !b.exact && !a.triplet === !b.triplet && (a.marks ?? []).join() === (b.marks ?? []).join()

/** What the user did to the notes since they were made. */
export function findEdits(notes: Note[], made: Note[], drums: boolean) {
  const before = new Map(made.map((n) => [n.id, n]))
  const now = new Set(notes.map((n) => n.id))
  return {
    added: notes.filter((n) => !before.has(n.id)),
    changed: notes.flatMap((n) => (before.has(n.id) && !same(n, before.get(n.id)!, drums) ? [{ was: before.get(n.id)!, now: n }] : [])),
    deleted: made.filter((n) => !now.has(n.id)),
  }
}

/** Seconds that an edited note can have been moved by and still count as the same one. */
const MOVED = 0.5
/** Compares two lists for the preview: by pitch and time, then by id. */
export function compare(before: Note[], after: Note[], drums: boolean) {
  const free = new Set(before)
  const ids = new Map(before.map((n) => [n.id, n]))
  const pairs = new Map<Note, Note>()
  // Two runs hear the same hit a few milliseconds apart, which nobody can see in the notes.
  const alike = (now: Note, was: Note) => same(drums && Math.abs(now.on - was.on) < 0.03 ? { ...now, on: was.on } : now, was, drums)
  const pair = (now: Note, was: Note | undefined) => was && free.delete(was) && pairs.set(now, was)
  const byId = (near: number) => {
    for (const n of after) {
      const was = ids.get(n.id)
      if (was && !pairs.has(n) && Math.abs(was.on - n.on) < near) pair(n, was)
    }
  }
  // A new recognition numbers its notes anew, so an id counts only where the note has hardly moved, and the same pitch nearby comes first.
  for (const n of after) pair(n, nearest(n, free))
  byId(NEAR)
  byId(MOVED)
  return {
    added: after.filter((n) => !pairs.has(n)),
    changed: after.filter((n) => pairs.has(n) && !alike(n, pairs.get(n)!)),
    removed: [...free],
  }
}

function nearest(n: Note, list: Iterable<Note>) {
  let best: Note | undefined
  for (const o of list) if (o.p === n.p && Math.abs(o.on - n.on) <= NEAR && (!best || Math.abs(o.on - n.on) < Math.abs(best.on - n.on))) best = o
  return best
}

export type Choice = {
  /** From the notes the model heard before, or from its newest run. */
  source: "rules" | "take"
  /** Only these bars get new notes; null is the whole song. */
  bars: [number, number] | null
  /** Notes the user added, changed or deleted stay that way. */
  keepEdits: boolean
}
export type Plan = { notes: Note[]; links: Link[]; made: Note[]; raw: StemDoc["raw"]; keep: number[]; edits: number }

/** Makes new notes for a stem from what the model heard, the rules and the user's edits. Nothing is stored here. */
export function plan(doc: StemDoc, notes: Note[], rules: StemRule[], brought: number[], grid: Grid, drums: boolean, { source, bars, keepEdits }: Choice): Plan | null {
  const heard = source === "take" ? doc.take : doc.raw
  if (!heard) return null
  // Without a stored original, the first run stands in for it: the model gives the same notes, with the same ids, every time.
  const old = doc.raw?.notes ?? heard.notes
  const made = doc.made ?? old
  const top = (...lists: Note[][]) => lists.flat().reduce((max, n) => Math.max(max, n.id), -1) + 1
  const shift = source === "take" && doc.raw ? top(old, made, notes) : 0
  const model = shift ? heard.notes.map((n) => ({ ...n, id: n.id + shift })) : heard.notes

  // A little early, so a note played just before the bar line belongs to the bar where it is written.
  const edge = (bar: number) => tickTime(grid, bar * barTicks(grid) - SIXTEENTH / 2)
  const inside = (n: Note) => !bars || (n.on >= edge(bars[0]) && n.on < edge(bars[1] + 1))
  const fresh = applyStemRules(model, rules, grid).notes.filter(inside)
  const { added, changed, deleted } = findEdits(notes, made, drums)
  const mine = { added: added.filter(inside), changed: changed.filter((c) => inside(c.was)), deleted: deleted.filter(inside) }

  const free = new Set(fresh)
  const ids = new Map(fresh.map((n) => [n.id, n]))
  /** The new note that is the same as this old one. */
  const twin = (n: Note) => {
    const found = [ids.get(n.id), nearest(n, free)].find((o) => o && free.has(o))
    if (found) free.delete(found)
    return found
  }
  const origin = new Map(made.map((n) => [n.id, n]))
  const rest = notes.filter((n) => !inside(origin.get(n.id) ?? n))
  const moved = new Map<number, number>(rest.map((n) => [n.id, n.id]))
  const placed: Note[] = []
  const backs: number[] = []
  if (keepEdits) {
    const changes = mine.changed.map((c) => ({ ...c, twin: twin(c.was) }))
    mine.deleted.forEach(twin)
    const extra = mine.added.map((n) => ({ now: n, twin: nearest(n, free) }))
    extra.forEach((e) => e.twin && free.delete(e.twin))
    const taken = new Set([...rest, ...model, ...old].map((n) => n.id))
    let next = top([...model], old, made, notes)
    for (const { now, twin } of [...changes, ...extra]) {
      const id = twin?.id ?? (taken.has(now.id) ? next++ : now.id)
      placed.push({ ...now, id })
      moved.set(now.id, id)
    }
  }
  const untouched = [...free]
  for (const n of notes) {
    if (moved.has(n.id) || !inside(n)) continue
    const now = ids.get(n.id) ?? nearest(n, untouched)
    if (now) moved.set(n.id, now.id)
  }
  for (const id of brought) {
    const n = origin.get(id)
    if (n && inside(n) && !keepEdits) continue
    if (moved.has(id)) backs.push(moved.get(id)!)
  }
  const result = [...rest, ...placed, ...untouched].sort((a, b) => a.on - b.on || a.p - b.p)
  const there = new Set(result.map((n) => n.id))
  return {
    notes: result,
    links: doc.links.flatMap((l) => (there.has(moved.get(l.a) ?? -1) && there.has(moved.get(l.b) ?? -1) ? [{ ...l, a: moved.get(l.a)!, b: moved.get(l.b)! }] : [])),
    made: [...made.filter((n) => !inside(n)), ...fresh].sort((a, b) => a.on - b.on || a.p - b.p),
    raw: source === "rules" ? null
      : bars && doc.raw ? { notes: [...old.filter((n) => !inside(n)), ...model.filter(inside)].sort((a, b) => a.on - b.on), sensitivity: null }
      : { notes: model, sensitivity: heard.sensitivity },
    keep: backs,
    edits: mine.added.length + mine.changed.length + mine.deleted.length,
  }
}
