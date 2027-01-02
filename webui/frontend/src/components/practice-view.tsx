import { useState } from "react"
import { XIcon } from "lucide-react"

import { Switch, Tools } from "@/components/controls"
import { Generate, StemChoice } from "@/components/notes-view"
import { Sheet } from "@/components/sheet"
import { BarField } from "@/components/bar-range"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import type { Studio } from "@/lib/studio"
import { text } from "@/lib/text"

export function PracticeView({ studio }: { studio: Studio }) {
  const { song, grid, settings, set, stem: index, loop, setLoop } = studio
  const [selecting, setSelecting] = useState(false)
  const [anchored, setAnchored] = useState(false)
  const stem = song.stems[index].name
  if (!studio.notes[stem])
    return (
      <>
        <Tools><StemChoice studio={studio} /></Tools>
        <Generate studio={studio} />
      </>
    )
  const choose = (from: number, to: number) => {
    setLoop({ on: true, from, to })
    setSelecting(false)
    setAnchored(false)
    if (!studio.playing) studio.player.seek(grid.barTime(from))
  }
  return (
    <>
      <Tools>
        <StemChoice studio={studio} />
        <div className="flex w-full items-center gap-3 sm:w-64">
          <span className="text-sm text-muted-foreground">{text.speed}</span>
          <Slider aria-label={text.speed} min={0.5} max={1} step={0.05} value={[settings.speed]} onValueChange={([speed]) => set({ speed })} />
          <output className="min-w-18 shrink-0 text-right text-2xl font-semibold tabular-nums">{Math.round(settings.speed * 100)}%</output>
        </div>
        <Switch on={studio.mutePart} onClick={() => studio.setMutePart(!studio.mutePart)}>{text.muteMine}</Switch>
        <Switch on={settings.countIn} onClick={() => set({ countIn: !settings.countIn })}>{text.countIn}</Switch>
        <Switch on={settings.countInRepeat} onClick={() => set({ countInRepeat: !settings.countInRepeat })}>{text.countInRepeat}</Switch>
        <div className="flex w-full flex-wrap items-center gap-2 text-sm">
          <Switch on={selecting} onClick={() => { setSelecting(!selecting); setAnchored(false) }}>{text.selectBars}</Switch>
          <label className="flex items-center gap-2 text-muted-foreground">
            {text.fromBar}
            <BarField label={text.fromBar} studio={studio} bar={loop.from} onChange={(from) => choose(from, Math.max(from, loop.to))} />
          </label>
          <label className="flex items-center gap-2 text-muted-foreground">
            {text.toBar}
            <BarField label={text.toBarLabel} studio={studio} bar={loop.to} onChange={(to) => choose(Math.min(loop.from, to), to)} />
          </label>
          {selecting ? (
            <strong role="status">{anchored ? text.lastTap : text.firstTap}</strong>
          ) : loop.on ? (
            <span className="flex items-center gap-1 rounded-lg bg-cycle py-0.5 pr-0.5 pl-3 font-semibold text-primary-foreground">
              <span role="status">{text.looping(grid.label(loop.from), grid.label(loop.to))}</span>
              <Button variant="ghost" size="icon" className="text-primary-foreground hover:bg-black/15 hover:text-primary-foreground dark:hover:bg-black/15" aria-label={text.clearLoop} title={text.clearLoop} onClick={() => setLoop({ ...loop, on: false })}>
                <XIcon />
              </Button>
            </span>
          ) : (
            <span className="text-muted-foreground">
              <span className="pointer-coarse:hidden">{text.sectionHint}</span>
              <span className="hidden pointer-coarse:inline">{text.sectionHintTouch}</span>
            </span>
          )}
        </div>
      </Tools>
      <Sheet studio={studio} stem={stem} scale={52} onLoop={choose} selecting={selecting} onAnchor={setAnchored} />
    </>
  )
}
