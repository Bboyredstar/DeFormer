import type { DrumSettings } from "@/lib/drum-rules"
import type { Detected, RhythmSettings } from "@/lib/rhythm"
import type { StemRule } from "@/lib/stem-rules"
import { text } from "./text.ts"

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
  /** "drums": a recording of drums alone, which is not split. */
  kind?: "song" | "drums"
  tasks?: Record<string, TaskState>
  credit?: { artist: string; page: string; license: string; licenseUrl: string }
}

export type Stem = { name: string; db: number; peaks: number[] }
export type SongData = Job & { duration: number; rate: number; stems: Stem[] }
/** Times are seconds in the recording, so a corrected rhythm never moves or erases a note.
 *  low: the pitch check disagrees. exact: the user chose this length. triplet: the user put it on a triplet, so its quarter is written in three.
 *  v: strength, 0-127, and ring (hi-hats): how loud the sound stays until the next hi-hat, in dB below its attack; only the model sets them. */
export type Note = { id: number; on: number; off: number; p: number; low?: boolean; exact?: boolean; triplet?: boolean; v?: number; ring?: number; marks?: Mark[] }
export type Mark = "flam" | "drag" | "ruff" | "roll" | "accent" | "ghost" | "staccato"
/** Joins two notes by their ids. */
export type Link = { kind: "slur" | "slide" | "hammer" | "pull"; a: number; b: number }
export type Sensitivity = "less" | "normal" | "more"
export type Heard = { notes: Note[]; sensitivity?: Sensitivity | null }
/** The notes of one stem. raw: what the model heard. made: raw after the rules, before the user's edits; null means raw itself.
 *  take: a newer run of the model that waits for the user's decision. rev: guards against overwriting a newer version. */
export type StemDoc = { notes: Note[]; links: Link[]; rev: number; made: Note[] | null; raw: Heard | null; take: Heard | null; rules: StemRule[] }
export type Version = { number: number; time: number; reason: "rules" | "listen" | "restore"; count: number }

export async function api(path: string, init?: RequestInit) {
  const response = await fetch(`/api/jobs${path}`, init)
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.detail === "string" ? (text.server[body.detail] ?? body.detail) : text.noAnswer)
  }
  return response
}

export const getJson = async <T>(path: string) => (await (await api(path)).json()) as T
export const putJson = (path: string, body: unknown) =>
  api(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
export const post = (path: string, body?: FormData) => api(path, { method: "POST", body })
export const postJson = (path: string, body: unknown) =>
  api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })

export type RhythmData = { detected: Detected | null; settings: RhythmSettings | null }
export type DrumData = { settings: DrumSettings | null }
export const downloadUrl = (id: string, name: string) => `/api/jobs/${id}/download/${name}`
export const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
