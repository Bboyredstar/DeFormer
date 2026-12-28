import type { DrumSettings, RawHit } from "@/lib/drum-rules"
import type { Detected, RhythmSettings } from "@/lib/rhythm"
import { text } from "@/lib/text"

export type Status = "queued" | "running" | "done" | "cancelled" | "error"
export type TaskState = "queued" | "running" | "done" | "error"

export type Job = {
  id: string
  name: string
  status: Status
  done: number
  windows: number
  duration?: number
  error?: string
  cancel?: boolean
  tasks?: Record<string, TaskState>
  credit?: { artist: string; page: string; license: string; licenseUrl: string }
}

export type Stem = { name: string; db: number; peaks: number[] }
export type SongData = Job & { duration: number; rate: number; stems: Stem[] }
/** Times are seconds in the recording, so a corrected rhythm never moves or erases a note.
 *  low: the pitch check disagrees. exact: the user chose this length. triplet: the user put it on a triplet, so its quarter is written in three. */
export type Note = { id: number; on: number; off: number; p: number; low?: boolean; exact?: boolean; triplet?: boolean }

export async function api(path: string, init?: RequestInit) {
  const response = await fetch(`/api/jobs${path}`, init)
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.detail === "string" ? body.detail : text.noAnswer)
  }
  return response
}

export const getJson = async <T>(path: string) => (await (await api(path)).json()) as T
export const putJson = (path: string, body: unknown) =>
  api(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
export const post = (path: string, body?: FormData) => api(path, { method: "POST", body })

export type RhythmData = { detected: Detected | null; settings: RhythmSettings | null }
export type DrumData = { raw: RawHit[] | null; settings: DrumSettings | null }
export const downloadUrl = (id: string, name: string) => `/api/jobs/${id}/download/${name}`
export const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
