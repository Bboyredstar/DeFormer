import { Choice, Switch, Tools } from "@/components/controls"
import { Generate, StemChoice } from "@/components/notes-view"
import { Sheet } from "@/components/sheet"
import { Slider } from "@/components/ui/slider"
import type { Studio } from "@/lib/studio"
import { text } from "@/lib/text"

export function PracticeView({ studio }: { studio: Studio }) {
  const { song, grid, settings, set, setChannel, stem: index, loop, setLoop } = studio
  const stem = song.stems[index].name
  if (!studio.notes[stem])
    return (
      <>
        <Tools><StemChoice studio={studio} /></Tools>
        <Generate studio={studio} />
      </>
    )
  const channel = settings.channels[index]
  const bars = Array.from({ length: grid.lastBar - grid.firstBar + 1 }, (_, i) => ({ value: String(grid.firstBar + i), label: String(grid.label(grid.firstBar + i)) }))
  const pick = (from: number, to: number) => {
    setLoop({ on: true, from, to })
    studio.player.seek(grid.barTime(from))
  }
  return (
    <>
      <Tools>
        <StemChoice studio={studio} />
        <div className="flex w-full items-center gap-3 sm:w-64">
          <span className="text-sm text-muted-foreground">{text.speed}</span>
          <Slider aria-label={text.speed} min={0.5} max={1} step={0.05} value={[settings.speed]} onValueChange={([speed]) => set({ speed })} />
          <output className="w-16 text-right text-2xl font-semibold tabular-nums">{Math.round(settings.speed * 100)}%</output>
        </div>
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          {text.fromBar}
          <Choice label={text.fromBar} value={String(loop.from)} options={bars} onChange={(v) => pick(Number(v), Math.max(Number(v), loop.to))} />
          {text.toBar}
          <Choice label={text.toBar} value={String(loop.to)} options={bars} onChange={(v) => pick(Math.min(Number(v), loop.from), Number(v))} />
        </span>
        <Switch on={channel.muted} onClick={() => setChannel(index, { muted: !channel.muted, solo: false })}>{text.muteMine}</Switch>
        <Switch on={settings.countIn} onClick={() => set({ countIn: !settings.countIn })}>{text.countIn}</Switch>
      </Tools>
      <Sheet studio={studio} stem={stem} scale={52} showLoop />
    </>
  )
}
