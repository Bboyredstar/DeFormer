import type { Note } from "@/lib/api"
import type { Grid } from "@/lib/rhythm"
import { twoHands } from "./marks.ts"
import { stepper } from "./steps.ts"

/** What the model heard; see Note for v and ring. */
export type RawHit = Pick<Note, "id" | "on" | "p" | "v" | "ring">
export const RULES = ["repeat", "hat", "pedal", "hands"] as const
export type Rule = (typeof RULES)[number]
/** What a drummer can play. sticks: hits of the hands at once.   apart: drums that never sound together; the first one stays, the second goes.
 *  absent: drums that are not played in this recording. */
export type Limits = { rules: Record<Rule, boolean>; sticks: number; apart: [number, number][]; absent: number[] }
/** keep: hits the user brought back; no rule hides them again. */
export type DrumSettings = Limits & { keep: number[] }
export const ALL_RULES: DrumSettings = { rules: { repeat: true, hat: true, pedal: true, hands: true }, sticks: 2, apart: [[49, 42]], absent: [], keep: [] }
/** Settings saved by an earlier version lack the newer parts. */
export const complete = (saved: Partial<DrumSettings> | null, base: DrumSettings = ALL_RULES): DrumSettings => ({ ...base, ...saved, rules: { ...base.rules, ...saved?.rules } })
/** by: the drum that stays instead, for drums that never sound together. */
export type Hidden = { note: Note; rule: Rule | "apart" | "absent"; by?: number }

const [SNARE, CLOSED, PEDAL, OPEN] = [38, 42, 44, 46]
const CYMBALS = [CLOSED, OPEN, 51, 53, 49, 52]
const HANDS = [SNARE, ...CYMBALS, 50, 47, 43]
const FASTEST = 0.06 // seconds; one drum cannot be struck twice sooner than this
const CLEARLY_LOUDER = 10 // strength
const RINGS = -11 // dB; measured: closed hi-hats usually fall below -18, open ones stay above -8

export const isHat = (p: number) => p === CLOSED || p === PEDAL || p === OPEN

type Hit = Pick<Note, "p" | "marks">
/** Sticks needed to play these hits at once. A flam or a roll on one drum takes both. */
function handsFor(hits: Hit[]) {
  const drums = new Map<number, number>()
  for (const h of hits) if (HANDS.includes(h.p)) drums.set(h.p, Math.max(drums.get(h.p) ?? 1, twoHands(h) ? 2 : 1))
  return [...drums.values()].reduce((a, b) => a + b, 0)
}

/** Why this drum cannot join the drums already on a step, or null when it can. */
export function conflict(hit: Hit, others: Hit[], { rules, sticks, apart }: Limits): "same" | "apart" | Rule | null {
  const { p } = hit
  const has = (...any: number[]) => others.some((o) => any.includes(o.p))
  if (has(p)) return "same"
  if (rules.hat && ((p === CLOSED && has(OPEN, PEDAL)) || ((p === OPEN || p === PEDAL) && has(CLOSED)))) return "hat"
  if (rules.pedal && ((p === OPEN && has(PEDAL)) || (p === PEDAL && has(OPEN)))) return "pedal"
  if (apart.some(([a, b]) => (p === a && has(b)) || (p === b && has(a)))) return "apart"
  if (rules.hands && HANDS.includes(p) && handsFor([hit, ...others]) > sticks) return "hands"
  return null
}

/**
 * Hides hits that a drummer could not play. It never changes the notes: hits that the user added, changed or
 * brought back always stay, and switching a rule off shows its hits again.
 */
export function applyRules(notes: Note[], raw: RawHit[] | null, { rules, sticks, apart, absent, keep }: DrumSettings, grid: Grid) {
  const heard = new Map(raw?.map((h) => [h.id, h]))
  const hidden = new Map<number, Hidden>()
  const model = (n: Note) => {
    const h = heard.get(n.id)
    return h && !n.marks?.length && h.p === n.p && Math.abs(h.on - n.on) < 0.002 ? h : undefined
  }
  const fixed = (n: Note) => keep.includes(n.id) || (!!raw && !model(n))
  const strength = (n: Note) => model(n)?.v ?? 64
  const hide = (note: Note, rule: Hidden["rule"], by?: number) => hidden.set(note.id, { note, rule, by })
  /** Hides the loser, unless the user wants it; then the other one goes. */
  const settle = (loser: Note, winner: Note, rule: Hidden["rule"]) => {
    if (!fixed(loser)) hide(loser, rule, winner.p)
    else if (!fixed(winner)) hide(winner, rule, loser.p)
  }
  const sorted = [...notes].sort((a, b) => a.on - b.on)
  const stepOf = stepper(notes, grid)
  for (const n of sorted) if (absent.includes(n.p) && !fixed(n)) hide(n, "absent")

  if (rules.repeat) {
    const last = new Map<number, Note>()
    for (const n of sorted) {
      if (hidden.has(n.id)) continue
      const before = last.get(n.p)
      if (before && (n.on - before.on < FASTEST || stepOf(n) === stepOf(before)))
        settle(...((strength(n) > strength(before) ? [before, n] : [n, before]) as [Note, Note]), "repeat")
      if (!hidden.has(n.id)) last.set(n.p, n)
    }
  }

  const steps = new Map<number, Note[]>()
  for (const n of sorted) {
    const at = stepOf(n)
    steps.set(at, [...(steps.get(at) ?? []), n])
  }
  for (const step of steps.values()) {
    const find = (p: number) => step.find((n) => n.p === p && !hidden.has(n.id))
    // The pairs are the user's choice, so they come before the rules that choose by loudness.
    for (const [stays, goes] of apart) {
      const [a, b] = [find(stays), find(goes)]
      if (a && b && a !== b) settle(b, a, "apart")
    }
    if (rules.hat) {
      const [closed, open] = [find(CLOSED), find(OPEN)]
      if (closed && open) {
        const louder = strength(open) - strength(closed)
        const ring = model(open)?.ring ?? model(closed)?.ring ?? -Infinity
        const isOpen = Math.abs(louder) > CLEARLY_LOUDER ? louder > 0 : ring > RINGS
        if (isOpen) settle(closed, open, "hat")
        else settle(open, closed, "hat")
      }
      const [stick, pedal] = [find(CLOSED), find(PEDAL)]
      if (stick && pedal) {
        if (strength(pedal) > strength(stick)) settle(stick, pedal, "hat")
        else settle(pedal, stick, "hat")
      }
    }
    if (rules.pedal) {
      const [pedal, open] = [find(PEDAL), find(OPEN)]
      if (pedal && open) settle(pedal, open, "pedal")
    }
    if (rules.hands) {
      let hands = step.filter((n) => HANDS.includes(n.p) && !hidden.has(n.id))
      while (handsFor(hands) > sticks) {
        // Cymbals leak into a snare hit more often than the other way round.
        const bleed = hands.some((n) => CYMBALS.includes(n.p) && !fixed(n))
        const free = hands.filter((n) => !fixed(n) && !(bleed && n.p === SNARE))
        if (!free.length) break
        const weakest = free.reduce((a, b) => (strength(b) < strength(a) ? b : a))
        hide(weakest, "hands")
        hands = hands.filter((n) => n !== weakest)
      }
    }
  }
  return { kept: notes.filter((n) => !hidden.has(n.id)), hidden: [...hidden.values()].sort((a, b) => a.note.on - b.note.on) }
}
