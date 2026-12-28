import { useEffect, useRef } from "react"

import type { Job, Note, SongData } from "@/lib/api"
import type { DrumSettings, Hidden, RawHit } from "@/lib/drum-rules"
import type { Player, Settings } from "@/lib/player"
import type { Grid, RhythmSettings } from "@/lib/rhythm"

export type Tab = "stems" | "notes" | "practice"
/** Bars from..to, both included. */
export type LoopBars = { on: boolean; from: number; to: number }

/** Everything the three screens share about the open song. */
export type Studio = {
  job: Job
  song: SongData
  grid: Grid
  rhythm: RhythmSettings
  setRhythm: (next: RhythmSettings) => void
  settings: Settings
  set: (change: Partial<Settings>) => void
  setChannel: (index: number, change: Partial<Settings["channels"][number]>) => void
  /** Practice only: the part on the stand is silent. */
  mutePart: boolean
  setMutePart: (on: boolean) => void
  loop: LoopBars
  setLoop: (next: LoopBars) => void
  player: Player
  playing: boolean
  stem: number
  setStem: (index: number) => void
  /** All stored notes, and the ones to draw, play and export: drum rules hide some hits. */
  notes: Record<string, Note[]>
  shown: Record<string, Note[]>
  drums: { raw: RawHit[] | null; settings: DrumSettings; hidden: Hidden[] }
  setDrums: (next: DrumSettings) => void
  editNotes: (stem: string, next: Note[]) => void
  undo: (stem: string) => void
  canUndo: (stem: string) => boolean
  saving: boolean
  detect: (task: string) => Promise<void>
}

/** Calls back on every animation frame with the newest closure. */
export function useFrame(callback: () => void) {
  const latest = useRef(callback)
  useEffect(() => {
    latest.current = callback
  })
  useEffect(() => {
    let id = 0
    const tick = () => {
      latest.current()
      id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [])
}
