import type { Job } from "@/lib/api"
import { text } from "@/lib/text"

export const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

export const roughly = (seconds: number) =>
  seconds < 90 ? text.underTwoMinutes : seconds < 5400 ? text.minutes(Math.round(seconds / 60)) : text.hours((seconds / 3600).toFixed(1))

/** "1:20" or "80" -> seconds; null when it is not a time ("1:99" is not). */
export const parseClock = (value: string) => {
  const match = /^(?:(\d{1,3}):([0-5]\d)|(\d{1,5}))$/.exec(value.trim())
  return match ? (match[3] ? Number(match[3]) : Number(match[1]) * 60 + Number(match[2])) : null
}

/** The name of a file without what says its type. */
export const titleOf = (name: string) => name.replace(/\.(mp3|m4a|aac|wav|flac|ogg|aiff?)$/i, "")

/** The model works on 4 s windows; this is how many a fragment needs. */
export const windowCount = (length: number, overlap: number) =>
  length <= 4 ? 1 : 1 + Math.ceil((length - 4) / (4 * (1 - overlap)))

export const percent = (job: Job) => (job.windows ? Math.round((100 * job.done) / job.windows) : 0)

export const save = (blob: Blob, name: string) => {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}
