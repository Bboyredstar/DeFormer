import { useEffect, useRef, useState } from "react"
import { ChevronDownIcon, ChevronRightIcon, MusicIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { clock } from "@/lib/format"
import { audibleLevel } from "@/lib/mix"
import type { Grid } from "@/lib/rhythm"
import { canNotate, isSilent, stemColor, stemLabel } from "@/lib/stems"
import { useFrame, type LoopBars, type Studio } from "@/lib/studio"
import { text } from "@/lib/text"
import { cn } from "@/lib/utils"

function Wave({ peaks, color, zoom }: { peaks: number[]; color: string; zoom: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const draw = () => {
      const ratio = window.devicePixelRatio
      const width = (canvas.width = Math.min(8000, Math.round(canvas.clientWidth * ratio)))
      const height = (canvas.height = Math.round(canvas.clientHeight * ratio))
      const g = canvas.getContext("2d")!
      const bars = Math.min(peaks.length, Math.floor(canvas.clientWidth / 3))
      const top = Math.max(0.05, ...peaks)
      g.fillStyle = "rgba(18,20,24,.74)"
      for (let i = 0; i < bars; i++) {
        const from = Math.floor((i * peaks.length) / bars)
        const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / bars))
        let peak = 0
        for (let k = from; k < to; k++) peak = Math.max(peak, peaks[k])
        const h = Math.max(0.015, peak / top) * height * 0.86
        g.fillRect((i / bars) * width, (height - h) / 2, (width / bars) * 0.68, h)
      }
    }
    const watch = new ResizeObserver(draw)
    watch.observe(canvas)
    return () => watch.disconnect()
  }, [peaks, zoom])
  return <canvas ref={ref} className="block h-full w-full rounded-md" style={{ background: color }} />
}

function Ruler({ grid, loop, onLoop, onSeek }: { grid: Grid; loop: LoopBars; onLoop: (loop: LoopBars) => void; onSeek: (time: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; time: number; moved: boolean } | null>(null)
  const [width, setWidth] = useState(1000)
  const [draft, setDraft] = useState<LoopBars | null>(null)
  const drawn = draft ?? loop
  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    watch.observe(ref.current!)
    return () => watch.disconnect()
  }, [])
  const at = (e: React.PointerEvent) => {
    const box = ref.current!.getBoundingClientRect()
    return Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * grid.duration
  }
  const count = grid.lastBar - grid.firstBar + 1
  const every = [1, 2, 4, 8, 16, 32].find((n) => (width / count) * n >= (grid.known ? 28 : 40)) ?? 64
  // Bars differ in length, so a number is also left out when it would touch the one before.
  const numbered = new Set<number>()
  let free = -Infinity
  for (let bar = grid.firstBar; bar <= grid.lastBar; bar++) {
    const x = (grid.barTime(bar) / grid.duration) * width
    if ((bar - Math.max(0, grid.firstBar)) % every || x < free) continue
    numbered.add(bar)
    free = x + (grid.known ? 12 + 8 * String(grid.label(bar)).length : 40)
  }
  const place = (time: number) => `${(time / grid.duration) * 100}%`
  const from = grid.barTime(drawn.from)
  return (
    <div
      ref={ref}
      title={text.ruler}
      aria-label={text.ruler}
      className="relative h-10 cursor-crosshair touch-none bg-well select-none"
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, time: at(e), moved: false }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d || (!d.moved && Math.abs(e.clientX - d.x) < 6)) return
        d.moved = true
        const clamp = (bar: number) => Math.min(grid.lastBar, Math.max(grid.firstBar, bar))
        const [a, b] = [d.time, at(e)].sort((x, y) => x - y)
        // The song keeps playing undisturbed until the choice is made.
        setDraft({ on: true, from: clamp(grid.barAt(a)), to: clamp(grid.barAt(b)) })
      }}
      onPointerUp={() => {
        if (drag.current && !drag.current.moved) onSeek(drag.current.time)
        else if (draft) onLoop(draft)
        drag.current = null
        setDraft(null)
      }}
      onPointerCancel={() => {
        drag.current = null
        setDraft(null)
      }}
    >
      {Array.from({ length: count }, (_, i) => grid.firstBar + i).map((bar) => (
        <span
          key={bar}
          className={cn("pointer-events-none absolute top-0 border-l border-input pt-4.5 pl-1 text-xs text-muted-foreground tabular-nums", numbered.has(bar) ? "h-full" : "h-4")}
          style={{ left: place(grid.barTime(bar)) }}
        >
          {numbered.has(bar) && (grid.known ? grid.label(bar) : clock(grid.barTime(bar)))}
        </span>
      ))}
      <div
        className={cn("pointer-events-none absolute top-0 h-3 rounded-sm", drawn.on ? "bg-cycle" : "bg-[#6b6f78]")}
        style={{ left: place(from), width: place(grid.barTime(drawn.to + 1) - from) }}
      />
    </div>
  )
}

export function Tracks({ studio, zoom, onNotes }: { studio: Studio; zoom: number; onNotes: (index: number) => void }) {
  const { song, grid, settings, setChannel, player, loop, setLoop } = studio
  const [open, setOpen] = useState(false)
  const roll = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const all = song.stems.map((stem, index) => ({ stem, index }))
  const silent = all.filter(({ stem }) => isSilent(stem, song.stems))
  const rows = [...all.filter((row) => !silent.includes(row)), ...(open ? silent : [])]

  useFrame(() => {
    const box = roll.current
    if (!box || !head.current) return
    const x = (player.time / song.duration) * box.scrollWidth
    head.current.style.transform = `translateX(${Math.min(x, box.scrollWidth - 2)}px)`
    if (player.playing && box.scrollWidth > box.clientWidth && (x < box.scrollLeft || x > box.scrollLeft + box.clientWidth * 0.95))
      box.scrollLeft = x - box.clientWidth * 0.1
  })

  return (
    <div className="grid grid-cols-[142px_minmax(0,1fr)] content-start md:grid-cols-[270px_minmax(0,1fr)]">
      <div className="border-r border-seam bg-bar">
        <div className="flex h-10 items-center px-3.5 text-sm text-muted-foreground">{text.tabs.stems}</div>
        {rows.map(({ stem, index }) => {
          const channel = settings.channels[index]
          const label = stemLabel(stem.name)
          return (
            <div
              key={stem.name}
              className="grid h-28 content-center gap-x-3 gap-y-1 border-t border-seam py-1.5 pr-2 pl-4 md:grid-cols-[minmax(0,1fr)_auto] md:pr-3"
              style={{ boxShadow: `inset 6px 0 ${stemColor(stem.name)}` }}
            >
              <strong className="truncate text-sm font-semibold md:text-[15px]">{label}</strong>
              <div className="flex gap-1">
                <Button
                  variant="secondary"
                  size="icon"
                  aria-pressed={channel.muted}
                  aria-label={`${text.mute}: ${label}`}
                  title={text.mute}
                  className="font-bold aria-pressed:bg-[#e2574c] aria-pressed:text-primary-foreground"
                  onClick={() => setChannel(index, { muted: !channel.muted, solo: false })}
                >
                  M
                </Button>
                <Button
                  variant="secondary"
                  size="icon"
                  aria-pressed={channel.solo}
                  aria-label={`${text.solo}: ${label}`}
                  title={text.solo}
                  className="font-bold aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                  onClick={() => setChannel(index, { solo: !channel.solo, muted: false })}
                >
                  S
                </Button>
              </div>
              <div className="flex h-7 items-center gap-2 text-xs text-muted-foreground">
                <span className="hidden w-16 shrink-0 md:inline">{text.volume}</span>
                <Slider aria-label={`${text.volume}: ${label}`} min={0} max={1} step={0.02} value={[channel.volume]} onValueChange={([volume]) => setChannel(index, { volume })} />
              </div>
              {canNotate(stem, song.stems) ? (
                <Button
                  variant="secondary"
                  size="sm"
                  className="hidden md:inline-flex"
                  title={stem.name === "drums" ? text.experimental : undefined}
                  onClick={() => onNotes(index)}
                >
                  <MusicIcon /> {text.stemNotes}
                </Button>
              ) : (
                <span className="hidden md:block" />
              )}
              <div className="hidden h-7 items-center gap-2 text-xs text-muted-foreground md:flex">
                <span className="w-16 shrink-0">{text.pan}</span>
                <Slider aria-label={`${text.pan}: ${label}`} min={-1} max={1} step={0.1} value={[channel.pan]} onValueChange={([pan]) => setChannel(index, { pan })} />
              </div>
            </div>
          )
        })}
      </div>
      <div ref={roll} className="relative overflow-x-auto overflow-y-hidden">
        <div className="relative" style={{ width: `${zoom * 100}%` }}>
          <Ruler grid={grid} loop={loop} onLoop={setLoop} onSeek={(time) => player.seek(time)} />
          <div
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              player.seek(((e.clientX - box.left) / box.width) * song.duration)
            }}
          >
            {rows.map(({ stem, index }) => (
              <div key={stem.name} className={cn("h-28 border-t border-seam bg-lane py-1.5", !audibleLevel(settings.channels, index) && "[&>canvas]:opacity-30")}>
                <Wave peaks={stem.peaks} color={stemColor(stem.name)} zoom={zoom} />
              </div>
            ))}
          </div>
          <div ref={head} className="pointer-events-none absolute inset-y-0 left-0 w-0.5 bg-white" />
        </div>
      </div>
      {silent.length > 0 && (
        <div className="col-span-2 flex flex-wrap items-center gap-x-3 border-t border-seam px-2 py-2 text-sm text-muted-foreground">
          <Button variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
            {text.silent(silent.length)}
          </Button>
          {open && <span className="px-2">{text.silentHint}</span>}
        </div>
      )}
    </div>
  )
}
