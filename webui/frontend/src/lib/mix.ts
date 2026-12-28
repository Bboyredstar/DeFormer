export type Source = "recording" | "notes" | "both"
export type Channel = { volume: number; pan: number; muted: boolean; solo: boolean; source: Source }

export const audibleLevel = (all: Channel[], i: number) =>
  (all.some((c) => c.solo) ? all[i].solo : !all[i].muted) ? all[i].volume : 0

/** "Mute my part" silences the part that is practised now, and only while practising: the mixer stays as it was. */
export const withoutPart = (all: Channel[], part: number | null) =>
  part === null ? all : all.map((c, i) => (i === part ? { ...c, muted: true, solo: false } : c))

/** Why some stems are silent: only the solo ones play, or some are muted. Null when all can be heard. */
export function silenced(all: Channel[]): { only: number[] } | { muted: number[] } | null {
  const numbers = all.map((_, i) => i)
  if (all.some((c) => c.solo)) return { only: numbers.filter((i) => all[i].solo) }
  const muted = numbers.filter((i) => !audibleLevel(all, i))
  return muted.length ? { muted } : null
}

/**
 * Whether playback can take over a new loop without a cut. `time` is heard now; the sound up to `next` is already
 * on its way. If that sound leaves the new range, or has already jumped back, playback has to start again.
 */
export const flowsInto = (range: { from: number; to: number }, time: number, next: number) =>
  time >= range.from - 0.01 && next >= time && next < range.to
