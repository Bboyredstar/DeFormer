import type { Chord } from "@/lib/score"
import type { Grid } from "@/lib/rhythm"
import type { Bar } from "@/lib/staff"
import { barTicks, tickTime } from "./steps.ts"

/** Size of the strip in pixels and where the staff stands on it. The server knows the same sizes (strip_video.py). */
export type Shape = { width: number; height: number; bars: number; clef: boolean; left: number; right: number; staffTop: number; staff: number }
export const SHAPES: Record<"16:9" | "9:16", Shape> = {
  "16:9": { width: 3840, height: 520, bars: 4, clef: true, left: 192, right: 3600, staffTop: 200, staff: 164 },
  "9:16": { width: 2160, height: 616, bars: 2, clef: false, left: 24, right: 2136, staffTop: 222, staff: 205 },
}
export const RATES = [25, 30, 50, 60]
const PAD = 8 // pixels kept free above and below the notes

export type Page = { from: number; bars: number; stops: { at: number; x: number }[] }

/** Pages from the first bar with a hit to the last one. Silence before and after gets no pages of its own. */
export function stripPages(chords: Chord[], size: number, perPage: number) {
  if (!chords.length) return []
  const first = Math.floor(chords[0].at / size)
  const last = Math.floor(chords.at(-1)!.at / size)
  return Array.from({ length: Math.ceil((last - first + 1) / perPage) }, (_, i) => {
    const from = first + i * perPage
    return { from, bars: Math.min(perPage, last - from + 1) }
  })
}

/** The largest staff that leaves everything inside the strip, and where its top line goes. */
export function fitStaff(shape: Shape, pages: { top: number; bottom: number; bars: Bar[] }[]) {
  const size = ({ bars: [b] }: { bars: Bar[] }) => b.staffBottom - b.staffTop
  const above = Math.max(0, ...pages.map((p) => (p.bars[0].staffTop - p.top) / size(p)))
  const below = Math.max(0, ...pages.map((p) => (p.bottom - p.bars[0].staffBottom) / size(p)))
  const staff = Math.min(shape.staff, (shape.height - 2 * PAD) / (above + 1 + below))
  return { staff, top: Math.max(PAD + above * staff, Math.min(shape.staffTop, shape.height - PAD - (1 + below) * staff)) }
}

/** Where the cursor passes: over every note, and straight across the bar lines between them. */
export function pageStops(bars: Bar[]) {
  return bars.flatMap((b, i) => (i < bars.length - 1 ? b.stops.slice(0, -1) : b.stops))
}

/** Seconds and pixels for the server. It waits at the left edge and glides in during the last beat before the first bar. */
export function cursorPath(pages: Page[], grid: Grid, left: number) {
  return pages.map(({ from, stops }, i) => {
    const start = tickTime(grid, from * barTicks(grid))
    const path = stops.map(({ at, x }) => [tickTime(grid, at), x] as [number, number])
    return { start, stops: i ? path : [[grid.timeAt(from * grid.perBar - 1), left] as [number, number], ...path] }
  })
}
