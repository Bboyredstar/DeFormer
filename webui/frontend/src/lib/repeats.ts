import type { Link } from "@/lib/api"
import type { Chord } from "@/lib/score"

/** `bars` bars from bar `from` on, played `times` times in a row. */
export type Run = { from: number; bars: number; times: number }
/** Two neighbouring phrases that differ in a few notes. `before` and `after` say how often each stands in a row. */
export type Similar = { from: number; bars: number; before: number; after: number; differs: { first: number[]; second: number[] } }

const LONGEST = 8 // bars in one repeated phrase

/** What stands in each bar, and whether a note is held over the line in front of it. */
function read(chords: Chord[], first: number, last: number, size: number, links: Link[]) {
  const bars = Array.from({ length: last - first + 1 }, () => ({ items: [] as Chord[], held: false }))
  for (const c of chords) {
    const from = Math.floor(c.at / size)
    const to = Math.floor((c.at + c.length - 1) / size)
    for (let b = from; b <= to; b++) {
      const bar = bars[b - first]
      if (!bar) continue
      bar.items.push(c)
      if (b > from) bar.held = true
    }
  }
  const where = new Map(links.length ? chords.flatMap((c) => c.notes.map((n) => [n.id, { at: c.at, p: n.p }] as const)) : [])
  const joins = new Map<number, string>()
  for (const { kind, a, b } of links) {
    const [from, to] = [where.get(a), where.get(b)]
    if (!from || !to) continue
    joins.set(a, `${joins.get(a) ?? ""}${kind}${to.at - from.at}:${to.p}`)
    // Joined notes stay in one phrase.
    for (let bar = Math.floor(from.at / size) + 1; bar <= Math.floor(to.at / size); bar++) if (bars[bar - first]) bars[bar - first].held = true
  }
  /** All that is written at a note, apart from its place and length. */
  const written = (n: Chord["notes"][number]) => [n.p, ...[...(n.marks ?? [])].sort(), joins.get(n.id) ?? ""].join("/")
  const keys = bars.map(({ items }, i) =>
    items.map((c) => `${c.at - (first + i) * size},${c.length},${c.notes.map(written).join("+")}`).join(" ")
  )
  return { bars, keys, written }
}

/** Exact repeats of neighbouring phrases, chosen so that as few bars as possible are printed. No note may be held over the edge of a phrase. */
export function findRuns(chords: Chord[], firstBar: number, lastBar: number, size: number, links: Link[] = []): Run[] {
  const { bars, keys } = read(chords, firstBar, lastBar, size, links)
  const count = keys.length
  const free = (i: number) => i >= count || !bars[i].held
  const cost = new Array<number>(count + 1).fill(0)
  const pick = new Array<Run | null>(count).fill(null)
  for (let i = count - 1; i >= 0; i--) {
    cost[i] = cost[i + 1] + 1
    if (firstBar + i < 0 || !free(i)) continue
    for (let bars = 1; bars <= LONGEST; bars++) {
      const again = (k: number) => i + (k + 1) * bars <= count && free(i + (k + 1) * bars) && keys.slice(i, i + bars).every((key, q) => key === keys[i + k * bars + q])
      if (!free(i + bars)) continue
      for (let times = 2; again(times - 1); times++) {
        const printed = bars + 0.1 + cost[i + bars * times]
        if (printed < cost[i] - 1e-9) {
          cost[i] = printed
          pick[i] = { from: firstBar + i, bars, times }
        }
      }
    }
  }
  const runs: Run[] = []
  for (let i = 0; i < count; ) {
    const run = pick[i]
    if (run) runs.push(run)
    i += run ? run.bars * run.times : 1
  }
  return runs
}

export const runAt = (runs: Run[], bar: number) => runs.find((r) => bar >= r.from && bar < r.from + r.bars * r.times)

/** The printed bar that stands for this bar. */
export function foldBar(runs: Run[], bar: number) {
  const run = runAt(runs, bar)
  return run ? run.from + ((bar - run.from) % run.bars) : bar
}

export const printedBars = (runs: Run[], firstBar: number, lastBar: number) =>
  Array.from({ length: lastBar - firstBar + 1 }, (_, i) => firstBar + i).filter((bar) => foldBar(runs, bar) === bar)

/** Neighbouring phrases of 1, 2 or 4 bars that are nearly the same: at most a quarter of their notes differ. */
export function findSimilar(chords: Chord[], firstBar: number, lastBar: number, size: number, drums: boolean, runs: Run[] = [], links: Link[] = []): Similar[] {
  const { bars, keys, written } = read(chords, firstBar, lastBar, size, links)
  const count = keys.length
  const free = (i: number) => {
    // A phrase must not cut through an exact repeat that is already there.
    const run = runAt(runs, firstBar + i)
    return i >= count || (!bars[i].held && !(run && (firstBar + i - run.from) % run.bars))
  }
  const same = (a: number, b: number, length: number) => a >= 0 && b + length <= count && keys.slice(a, a + length).every((key, q) => key === keys[b + q])
  const compare = (a: number, b: number, length: number) => {
    const notes = (from: number) => {
      const start = (firstBar + from) * size
      const found = new Map<string, number>()
      for (const c of new Set(bars.slice(from, from + length).flatMap((bar) => bar.items)))
        // Drum hits have no length of their own.
        for (const n of c.notes) found.set(`${c.at - start},${written(n)}${drums ? "" : `,${c.length}`}`, n.id)
      return found
    }
    const [one, two] = [notes(a), notes(b)]
    const only = (x: Map<string, number>, y: Map<string, number>) => [...x].filter(([key]) => !y.has(key)).map(([, id]) => id)
    return { first: only(one, two), second: only(two, one), size: Math.max(one.size, two.size) }
  }
  const out: Similar[] = []
  for (let i = Math.max(0, -firstBar); i < count; ) {
    let found: Similar | null = null
    for (const length of [4, 2, 1]) {
      const b = i + length
      if (b + length > count || !free(i) || !free(b) || !free(b + length) || same(i, b, length)) continue
      if (length > 1 && same(i, i + 1, length - 1)) continue // the same bar over and over: compare single bars
      const { first, second, size: all } = compare(i, b, length)
      const changes = Math.max(first.length, second.length)
      if (!changes || all < 3 || changes > Math.max(1, all / 4)) continue
      let [before, after] = [1, 1]
      while (same(i - before * length, i, length) && free(i - before * length)) before++
      while (same(b, b + after * length, length) && free(b + (after + 1) * length)) after++
      found = { from: firstBar + i - (before - 1) * length, bars: length, before, after, differs: { first, second } }
      break
    }
    if (found) out.push(found)
    i = found ? found.from - firstBar + (found.before + found.after) * found.bars : i + 1
  }
  return out
}
