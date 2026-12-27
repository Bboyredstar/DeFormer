import { useEffect, useMemo, useRef, useState } from "react"
import { DownloadIcon, HeadphonesIcon, PauseIcon, PlayIcon, VolumeXIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Slider } from "@/components/ui/slider"
import { Toggle } from "@/components/ui/toggle"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Waveform } from "@/components/waveform"
import { downloadUrl, message, type SongData } from "@/lib/api"
import { clock } from "@/lib/format"
import { Player } from "@/lib/player"
import { SILENT_DB, STEMS } from "@/lib/stems"
import { cn } from "@/lib/utils"

const flip = (set: Set<string>, name: string) => {
  const next = new Set(set)
  if (!next.delete(name)) next.add(name)
  return next
}

function Hint({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{children}</span>
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  )
}

export function Mixer({ song }: { song: SongData }) {
  const player = useMemo(() => new Player(song), [song])
  const [playing, setPlaying] = useState(false)
  const [second, setSecond] = useState(0)
  const [muted, setMuted] = useState(new Set<string>())
  const [solo, setSolo] = useState(new Set<string>())
  const cursor = useRef<HTMLDivElement>(null)

  const isAudible = (name: string) => (solo.size ? solo.has(name) : !muted.has(name))
  const top = useMemo(() => Math.max(0.02, ...song.stems.flatMap((s) => s.peaks)), [song])

  useEffect(() => {
    player.onChange = () => setPlaying(player.playing)
    player.onError = (error) => toast.error("Не удалось воспроизвести", { description: message(error) })
    let frame = 0
    const tick = () => {
      const time = player.time
      if (cursor.current) cursor.current.style.left = `${(100 * time) / song.duration}%`
      setSecond(Math.floor(time * 10) / 10)
      frame = requestAnimationFrame(tick)
    }
    tick()
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || (e.target as HTMLElement).closest("button,a,input,[role=slider],[role=listbox],[role=alertdialog]")) return
      e.preventDefault()
      player.toggle()
    }
    window.addEventListener("keydown", onKey)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("keydown", onKey)
      player.dispose()
    }
  }, [player, song])

  useEffect(() => {
    player.setAudible(song.stems.map((s) => (solo.size ? solo.has(s.name) : !muted.has(s.name))))
  }, [player, song, muted, solo])

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-center gap-4">
          <Button size="lg" className="w-32" onClick={() => player.toggle()}>
            {playing ? <PauseIcon /> : <PlayIcon />}
            {playing ? "Пауза" : "Слушать"}
          </Button>
          <Slider
            aria-label="Позиция"
            value={[second]}
            max={song.duration}
            step={0.1}
            onValueChange={([value]) => player.seek(value)}
          />
          <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
            {clock(second)} / {clock(song.duration)}
          </span>
        </div>

        <div className="relative flex flex-col gap-1 [--head:9.5rem] sm:[--head:17rem]">
          {song.stems.map((stem) => {
            const { label, color } = STEMS[stem.name] ?? { label: stem.name, color: "#64748b" }
            const silent = stem.db < SILENT_DB
            return (
              <div key={stem.name} className="grid grid-cols-[var(--head)_minmax(0,1fr)] items-center">
                <div className="flex flex-wrap items-center gap-1 pr-3 sm:flex-nowrap">
                  <span className="flex min-w-0 basis-full items-center gap-2 text-sm font-medium sm:flex-1 sm:basis-0">
                    <span className="size-2 shrink-0 rounded-full" style={{ background: color }} />
                    <span className={cn("leading-tight", silent && "font-normal text-muted-foreground")}>{label}</span>
                  </span>
                  <Hint text="Заглушить">
                    <Toggle
                      size="sm"
                      className="px-1.5"
                      aria-label={`Заглушить: ${label}`}
                      pressed={muted.has(stem.name)}
                      onPressedChange={() => setMuted((s) => flip(s, stem.name))}
                    >
                      <VolumeXIcon className={muted.has(stem.name) ? "text-destructive" : "text-muted-foreground"} />
                    </Toggle>
                  </Hint>
                  <Hint text="Слушать только эту дорожку">
                    <Toggle
                      size="sm"
                      className="px-1.5 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
                      aria-label={`Слушать только: ${label}`}
                      pressed={solo.has(stem.name)}
                      onPressedChange={() => setSolo((s) => flip(s, stem.name))}
                    >
                      <HeadphonesIcon />
                    </Toggle>
                  </Hint>
                  <Hint text="Скачать FLAC">
                    <Button asChild size="icon-sm" variant="ghost">
                      <a href={downloadUrl(song.id, stem.name)} aria-label={`Скачать: ${label}`}>
                        <DownloadIcon />
                      </a>
                    </Button>
                  </Hint>
                </div>
                <div
                  className={cn(
                    "relative h-14 cursor-pointer overflow-hidden rounded-md bg-muted/60 transition-opacity sm:h-11",
                    !isAudible(stem.name) && "opacity-30"
                  )}
                  onClick={(e) => {
                    const box = e.currentTarget.getBoundingClientRect()
                    player.seek(((e.clientX - box.left) / box.width) * song.duration)
                  }}
                >
                  <Waveform peaks={stem.peaks} top={top} color={color} />
                  {silent && (
                    <span className="absolute inset-y-0 right-2 my-auto h-fit rounded bg-card px-1.5 py-0.5 text-xs text-muted-foreground">
                      почти не слышно
                    </span>
                  )}
                </div>
              </div>
            )
          })}
          <div className="pointer-events-none absolute inset-y-0 right-0 left-(--head)">
            <div ref={cursor} className="absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-foreground" />
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
