export type Status = "queued" | "running" | "done" | "cancelled" | "error"

export type Job = {
  id: string
  name: string
  status: Status
  done: number
  windows: number
  duration?: number
  error?: string
  cancel?: boolean
}

export type Stem = { name: string; db: number; peaks: number[] }
export type SongData = Job & { duration: number; rate: number; stems: Stem[] }

export async function api(path: string, init?: RequestInit) {
  const response = await fetch(`/api/jobs${path}`, init)
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.detail === "string" ? body.detail : "Сервер не ответил")
  }
  return response
}

export const downloadUrl = (id: string, name: string) => `/api/jobs/${id}/download/${name}`

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
