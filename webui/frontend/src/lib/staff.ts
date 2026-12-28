/** Where the engraver put one bar, in pixels relative to the drawing. Stops are the positions (ticks) whose x is known. */
export type Bar = { left: number; right: number; top: number; bottom: number; staffTop: number; staffBottom: number; stops: { at: number; x: number }[] }
/** One printed notehead: the note, how far into the note it stands (tied notes have several), and its centre. */
export type Head = { id: number; offset: number; x: number; y: number }

/** The bar under a point, or the nearest one on that line. */
export function nearestBar(bars: Bar[], x: number, y: number) {
  const away = (v: number, a: number, b: number) => Math.max(0, a - v, v - b)
  let best = { index: 0, distance: Infinity }
  bars.forEach((b, index) => {
    const distance = away(y, b.top, b.bottom) * 1000 + away(x, b.left, b.right)
    if (distance < best.distance) best = { index, distance }
  })
  return best.index
}

export function tickAtX({ stops }: Bar, x: number) {
  const i = Math.max(0, Math.min(stops.length - 2, stops.findLastIndex((s) => s.x <= x)))
  const [a, b] = [stops[i], stops[i + 1]]
  return a.at + Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x))) * (b.at - a.at)
}

export function xAtTick({ stops }: Bar, tick: number) {
  const i = Math.max(0, Math.min(stops.length - 2, stops.findLastIndex((s) => s.at <= tick)))
  const [a, b] = [stops[i], stops[i + 1]]
  return a.x + ((tick - a.at) / (b.at - a.at)) * (b.x - a.x)
}

/** Pixels between a line and the space next to it. */
export const stepHeight = (bar: Bar) => (bar.staffBottom - bar.staffTop) / 8
/** Lines and spaces above the bottom line. */
export const stepAtY = (bar: Bar, y: number) => Math.round((bar.staffBottom - y) / stepHeight(bar))
export const yAtStep = (bar: Bar, step: number) => bar.staffBottom - step * stepHeight(bar)

/** The notehead at a point. `reach` is how far from its centre a click still counts, across and up. */
export function headAt(heads: Head[], x: number, y: number, reach: { across: number; up: number }) {
  let best: { head: Head | null; distance: number } = { head: null, distance: 1 }
  for (const head of heads) {
    const distance = Math.hypot((head.x - x) / reach.across, (head.y - y) / reach.up)
    if (distance <= best.distance) best = { head, distance }
  }
  return best.head
}
