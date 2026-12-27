import { useRef, useState } from "react"

import { Check, Choice } from "@/components/controls"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import { AS_DETECTED, METERS, type Meter } from "@/lib/rhythm"
import type { Studio } from "@/lib/studio"
import { text } from "@/lib/text"

function Tempo({ studio }: { studio: Studio }) {
  const { grid, rhythm, setRhythm } = studio
  const [typed, setTyped] = useState<string | null>(null)
  const taps = useRef<number[]>([])
  const constant = (bpm: number) => setRhythm({ ...rhythm, tempo: 1, bpm: Math.min(300, Math.max(30, Math.round(bpm * 10) / 10)) })
  const scale = (by: 0.5 | 2) => {
    if (rhythm.bpm) return constant(rhythm.bpm * by)
    const tempo = rhythm.tempo * by
    if (tempo === 0.5 || tempo === 1 || tempo === 2) setRhythm({ ...rhythm, tempo, shift: 0 })
  }
  const commit = () => {
    const value = Number(typed)
    if (typed !== null && value >= 30 && value <= 300) constant(value)
    setTyped(null)
  }
  const tap = () => {
    const now = performance.now()
    if (now - (taps.current.at(-1) ?? 0) > 2000) taps.current = []
    taps.current.push(now)
    const n = taps.current.length
    if (n > 3) constant((60000 * (n - 1)) / (now - taps.current[0]))
  }
  return (
    <div className="grid gap-1.5">
      <label htmlFor="bpm" className="text-sm font-medium">{text.bpmLabel}</label>
      <div className="flex flex-wrap gap-2">
        <Input id="bpm" inputMode="decimal" className="h-9 w-24 bg-well" value={typed ?? String(Math.round(grid.bpm * 10) / 10)} onChange={(e) => setTyped(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
        <Button variant="secondary" size="lg" disabled={!rhythm.bpm && rhythm.tempo === 0.5} onClick={() => scale(0.5)}>{text.half}</Button>
        <Button variant="secondary" size="lg" disabled={!rhythm.bpm && rhythm.tempo === 2} onClick={() => scale(2)}>{text.double}</Button>
        <Button variant="secondary" size="lg" onClick={tap}>{text.tap}</Button>
      </div>
      <p className="text-sm text-muted-foreground">{text.tapHint}</p>
    </div>
  )
}

export function RhythmDialog({ studio, open, onOpenChange }: { studio: Studio; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { grid, rhythm, setRhythm, settings, set } = studio
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={text.rhythmTitle} description={text.rhythmHint}>
      <Tempo studio={studio} />
      <div className="grid gap-1.5">
        <label htmlFor="meter" className="text-sm font-medium capitalize">{text.meter}</label>
        <Choice id="meter" label={text.meter} className="w-24" value={grid.meter} options={METERS.map((m) => ({ value: m, label: m }))} onChange={(m) => setRhythm({ ...rhythm, meter: m as Meter, shift: 0 })} />
      </div>
      <div className="grid gap-1.5">
        <span className="text-sm font-medium">{text.firstBeat}</span>
        <div className="flex items-center gap-3">
          <Button variant="secondary" size="lg" onClick={() => setRhythm({ ...rhythm, shift: (rhythm.shift - 1) % grid.perBar })}>{text.earlier}</Button>
          <span className="min-w-24 text-center text-sm">{rhythm.shift ? text.shifted(rhythm.shift) : text.asDetected}</span>
          <Button variant="secondary" size="lg" onClick={() => setRhythm({ ...rhythm, shift: (rhythm.shift + 1) % grid.perBar })}>{text.later}</Button>
        </div>
      </div>
      <div className="grid gap-2.5">
        <span className="text-sm font-medium">{text.metronomeVolume}</span>
        <Slider aria-label={text.metronomeVolume} min={0} max={1} step={0.05} value={[settings.metronomeVolume]} onValueChange={([metronomeVolume]) => set({ metronomeVolume })} />
      </div>
      <Check checked={settings.countIn} onChange={(countIn) => set({ countIn })}>{text.countInLong}</Check>
      <div className="flex flex-wrap justify-between gap-2">
        <Button variant="secondary" size="lg" onClick={() => setRhythm(AS_DETECTED)}>{text.restore}</Button>
        <Button size="lg" onClick={() => onOpenChange(false)}>{text.done}</Button>
      </div>
    </Dialog>
  )
}
