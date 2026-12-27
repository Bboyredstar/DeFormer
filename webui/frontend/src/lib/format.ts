import type { Job } from "@/lib/api"

export const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

export const roughly = (seconds: number) =>
  seconds < 90
    ? "меньше двух минут"
    : seconds < 5400
      ? `около ${Math.round(seconds / 60)} мин`
      : `около ${(seconds / 3600).toFixed(1).replace(".", ",")} ч`

/** "1:20" or "80" -> seconds; null when it is not a time. */
export const parseClock = (text: string) => {
  const parts = text.trim().split(":")
  if (parts.length > 2 || parts.some((p) => !/^\d+$/.test(p))) return null
  return parts.reduce((total, p) => total * 60 + Number(p), 0)
}

/** The model works on 4 s windows; this is how many a fragment needs. */
export const windowCount = (length: number, overlap: number) =>
  length <= 4 ? 1 : 1 + Math.ceil((length - 4) / (4 * (1 - overlap)))

export const percent = (job: Job) => (job.windows ? Math.round((100 * job.done) / job.windows) : 0)
