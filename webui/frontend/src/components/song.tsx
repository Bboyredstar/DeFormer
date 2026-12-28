import { useEffect, useMemo, useRef, useState } from "react"
import { MetronomeIcon, PauseIcon, PlayIcon, RepeatIcon, SkipBackIcon } from "lucide-react"

import { Switch } from "@/components/controls"
import { ExportDialog } from "@/components/export-dialog"
import { NotesView } from "@/components/notes-view"
import { report } from "@/lib/report"
import { PracticeView } from "@/components/practice-view"
import { RhythmDialog } from "@/components/rhythm-dialog"
import { Tracks } from "@/components/tracks"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Spinner } from "@/components/ui/spinner"
import { api, getJson, post, postJson, putJson, type DrumData, type Job, type Link, type Note, type RhythmData, type SongData, type StemDoc } from "@/lib/api"
import { ALL_RULES, applyRules, type DrumSettings, type Hidden } from "@/lib/drum-rules"
import { clock } from "@/lib/format"
import { perform, soundLinks } from "@/lib/marks"
import { silenced, withoutPart } from "@/lib/mix"
import { Player, type Settings } from "@/lib/player"
import { AS_DETECTED, Grid, type RhythmSettings } from "@/lib/rhythm"
import { canNotate, stemLabel } from "@/lib/stems"
import { useFrame, type LoopBars, type Studio, type Tab } from "@/lib/studio"
import { text } from "@/lib/text"
import { cn } from "@/lib/utils"

type Docs = Record<string, StemDoc>
type Loaded = { song: SongData; rhythm: RhythmData; docs: Docs; drums: DrumData }
type Props = { job: Job; tab: Tab; onTab: (tab: Tab) => void; exporting: boolean; onExporting: (open: boolean) => void; onChanged: () => void }

export function Song(props: Props) {
  const { id } = props.job
  const [data, setData] = useState<Loaded>()
  useEffect(() => {
    let current = true
    Promise.all([getJson<SongData>(`/${id}`), getJson<RhythmData>(`/${id}/rhythm`), getJson<Docs>(`/${id}/notes`), getJson<DrumData>(`/${id}/drums`)]).then(
      ([song, rhythm, docs, drums]) => current && setData({ song, rhythm, docs, drums }),
      report(text.openFailed)
    )
    return () => {
      current = false
    }
  }, [id])
  return data ? <Desk {...props} {...data} /> : <Spinner className="mx-auto my-[20vh] size-6" />
}

const notesOf = (docs: Docs): Record<string, Note[]> => Object.fromEntries(Object.entries(docs).map(([name, doc]) => [name, doc.notes]))
const complete = (saved: DrumSettings | null): DrumSettings => (saved ? { ...saved, rules: { ...ALL_RULES.rules, ...saved.rules } } : ALL_RULES)
const loopKey = (id: string) => `stemroom.loop.${id}`
/** The section chosen last time, or the first four bars, switched off. */
function savedLoop(id: string, grid: Grid): LoopBars {
  const fallback = { on: false, from: 0, to: Math.min(3, grid.lastBar) }
  try {
    const { on, from, to } = JSON.parse(localStorage.getItem(loopKey(id)) ?? "null") ?? fallback
    const fits = Number.isInteger(from) && Number.isInteger(to) && from >= grid.firstBar && from <= to && to <= grid.lastBar
    return fits ? { on: !!on, from, to } : fallback
  } catch {
    return fallback
  }
}

function Lcd({ studio }: { studio: Studio }) {
  const { grid, player, settings } = studio
  const bar = useRef<HTMLElement>(null)
  const time = useRef<HTMLElement>(null)
  useFrame(() => {
    const now = player.time
    const beat = Math.max(grid.firstBar * grid.perBar, Math.floor(grid.beatAt(now) + 1e-6))
    const inBar = ((beat % grid.perBar) + grid.perBar) % grid.perBar
    if (bar.current) bar.current.textContent = grid.known ? `${grid.label(Math.floor(beat / grid.perBar))}.${inBar + 1}` : "–"
    if (time.current) time.current.textContent = clock(now)
  })
  const cell = "min-w-12 text-lg leading-tight font-semibold tabular-nums"
  return (
    <dl className="order-first flex w-full justify-between gap-5 rounded-lg bg-[#17181b] px-4 py-1.5 md:order-none md:w-auto">
      {[
        { label: text.position, ref: bar },
        { label: text.time, ref: time },
        { label: text.tempo, value: grid.known ? Math.round(grid.bpm * settings.speed) : "–" },
        { label: text.meter, value: grid.known ? grid.meter : "–" },
      ].map(({ label, ref, value }) => (
        <div key={label} className="flex flex-col-reverse">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="flex"><b ref={ref} className={cell}>{value}</b></dd>
        </div>
      ))}
    </dl>
  )
}

function Desk({ job, tab, onTab, exporting, onExporting, onChanged, song, rhythm: saved, docs: savedDocs, drums: savedDrums }: Props & Loaded) {
  const [detected, setDetected] = useState(saved.detected)
  const [rhythm, setRhythmState] = useState<RhythmSettings>(saved.settings ?? AS_DETECTED)
  const [notes, setNotes] = useState(() => notesOf(savedDocs))
  const [docs, setDocs] = useState(savedDocs)
  /** The stored version of each stem's notes. The server refuses changes made to an older one. */
  const revs = useRef<Record<string, number>>(Object.fromEntries(Object.entries(savedDocs).map(([name, doc]) => [name, doc.rev])))
  const [drumSettings, setDrumSettings] = useState<DrumSettings>(() => complete(savedDrums.settings))
  const [history, setHistory] = useState<Record<string, { notes: Note[]; links: Link[] }[]>>({})
  const [unsaved, setUnsaved] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [adjusting, setAdjusting] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [stem, setStem] = useState(() => {
    const usable = song.stems.flatMap((s, i) => (canNotate(s, song.stems) ? [i] : [])).sort((a, b) => Number(song.stems[a].name === "drums") - Number(song.stems[b].name === "drums"))
    return usable.find((i) => savedDocs[song.stems[i].name]) ?? usable[0] ?? 0
  })
  const grid = useMemo(() => new Grid(detected, rhythm, song.duration), [detected, rhythm, song.duration])
  const [loop, setLoop] = useState(() => savedLoop(job.id, grid))
  useEffect(() => localStorage.setItem(loopKey(job.id), JSON.stringify(loop)), [job.id, loop])
  const heard = docs.drums?.made ?? docs.drums?.raw?.notes ?? null
  const { shown, hidden } = useMemo<{ shown: Record<string, Note[]>; hidden: Hidden[] }>(() => {
    if (!notes.drums) return { shown: notes, hidden: [] }
    const { kept, hidden } = applyRules(notes.drums, heard, drumSettings, grid)
    return { shown: { ...notes, drums: kept }, hidden }
  }, [notes, heard, drumSettings, grid])
  const sounds = useMemo(() => Object.fromEntries(Object.entries(shown).map(([name, list]) => [name, perform(list, docs[name]?.links ?? [], grid, name)])), [shown, docs, grid])
  const [mix, setMix] = useState(() => ({
    channels: song.stems.map((): Settings["channels"][number] => ({ volume: 1, pan: 0, muted: false, solo: false, source: "recording" })),
    metronome: false,
    metronomeVolume: 0.7,
    countIn: false,
    countInRepeat: false,
    speed: 1,
  }))
  const [mutePart, setMutePart] = useState(false)
  const settings = useMemo<Settings>(() => {
    const clamp = (bar: number) => Math.min(grid.lastBar, Math.max(grid.firstBar, bar))
    return {
      ...mix,
      channels: withoutPart(mix.channels, tab === "practice" && mutePart ? stem : null),
      speed: tab === "practice" ? mix.speed : 1,
      countInRepeat: tab === "practice" && mix.countInRepeat,
      grid,
      notes: song.stems.map((s) => sounds[s.name]),
      loop: loop.on ? { from: grid.barTime(clamp(loop.from)), to: grid.barTime(clamp(loop.to) + 1) } : null,
    }
  }, [mix, grid, sounds, loop, tab, song.stems, mutePart, stem])

  const [player] = useState(() => new Player(song, settings))
  useEffect(() => {
    player.listen(() => setPlaying(player.playing), report(text.playFailed))
    return () => player.dispose()
  }, [player])
  useEffect(() => player.update(settings), [player, settings])

  // Results of background detection arrive through the job's task list.
  const finished = Object.entries(job.tasks ?? {}).filter(([, state]) => state === "done").map(([task]) => task).sort().join()
  useEffect(() => {
    if (!finished) return
    getJson<RhythmData>(`/${job.id}/rhythm`).then((r) => setDetected((old) => old ?? r.detected), () => {})
    getJson<Docs>(`/${job.id}/notes`).then((all) => {
      for (const [name, doc] of Object.entries(all)) revs.current[name] ??= doc.rev
      setNotes((old) => ({ ...notesOf(all), ...old }))
      setDocs((old) => Object.fromEntries(Object.entries(all).map(([name, doc]) => [name, old[name] ? { ...old[name], take: doc.take } : doc])))
    }, () => {})
  }, [finished, job.id])

  const queue = useRef<Promise<unknown>>(Promise.resolve())
  /** Changes reach the server one after another. */
  const send = (work: () => Promise<unknown>, failed: string) => {
    setUnsaved((n) => n + 1)
    const sent = queue.current.then(work).then(() => {}, report(failed)).finally(() => setUnsaved((n) => n - 1))
    queue.current = sent
    return sent
  }
  const store = (path: string, body: unknown) => void send(() => putJson(`/${job.id}/${path}`, body), text.saveFailed)
  const put = (name: string, next: Note[], links: Link[]) => {
    setNotes((old) => ({ ...old, [name]: next }))
    if (links !== docs[name].links) setDocs((old) => ({ ...old, [name]: { ...old[name], links } }))
    void send(async () => {
      const saved = await putJson(`/${job.id}/notes/${name}`, { notes: next, links, rev: revs.current[name] })
      revs.current[name] = (await saved.json()).rev
    }, text.saveFailed)
  }
  /** Replaces a stem's notes on the server and shows the result. Undo starts anew; the versions lead back. */
  const replace = (name: string, path: string, body: () => object) =>
    send(async () => {
      await postJson(`/${job.id}/${path}`, { ...body(), rev: revs.current[name] })
      const [all, drums] = await Promise.all([getJson<Docs>(`/${job.id}/notes`), getJson<DrumData>(`/${job.id}/drums`)])
      revs.current[name] = all[name].rev
      setDocs((old) => ({ ...old, [name]: all[name] }))
      setNotes((old) => ({ ...old, [name]: all[name].notes }))
      setHistory((old) => ({ ...old, [name]: [] }))
      if (name === "drums") setDrumSettings(complete(drums.settings))
    }, text.replaceFailed)

  const studio: Studio = {
    job, song, grid, rhythm, settings, mutePart, setMutePart, loop, setLoop, player, playing, stem, setStem, notes, shown,
    docs,
    setRules: (name, rules) => {
      setDocs((old) => ({ ...old, [name]: { ...old[name], rules } }))
      store(`rules/${name}`, { rules })
    },
    regenerate: (name, { notes, links, made, raw, keep }, reason) => replace(name, `regenerate/${name}`, () => ({ notes, links, made, raw, keep: name === "drums" ? keep : null, reason })),
    restore: (name, version) => replace(name, `versions/${name}/${version}`, () => ({})),
    discardTake: (name) => send(() => api(`/${job.id}/take/${name}`, { method: "DELETE" }).then(() => setDocs((old) => ({ ...old, [name]: { ...old[name], take: null } }))), text.saveFailed),
    nextId: (name) => [notes[name], docs[name]?.raw?.notes, docs[name]?.made].flatMap((list) => list ?? []).reduce((max, n) => Math.max(max, n.id), -1) + 1,
    drums: { settings: drumSettings, hidden },
    setDrums: (next) => {
      setDrumSettings(next)
      store("drums", next)
    },
    setRhythm: (next) => {
      setRhythmState(next)
      store("rhythm", next)
    },
    set: (change) => setMix((old) => ({ ...old, ...change })),
    setChannel: (index, change) => setMix((old) => ({ ...old, channels: old.channels.map((c, i) => (i === index ? { ...c, ...change } : c)) })),
    editNotes: (name, next, links = docs[name].links) => {
      setHistory((old) => ({ ...old, [name]: [...(old[name] ?? []), { notes: notes[name], links: docs[name].links }].slice(-100) }))
      put(name, next, soundLinks(links, next))
    },
    undo: (name) => {
      const last = history[name]?.at(-1)
      if (!last) return
      setHistory((old) => ({ ...old, [name]: old[name].slice(0, -1) }))
      put(name, last.notes, last.links)
    },
    canUndo: (name) => !!history[name]?.length,
    saving: unsaved > 0,
    detect: (task, sensitivity = "normal") => post(`/${job.id}/detect/${task}?sensitivity=${sensitivity}`).then(onChanged, report(task === "rhythm" ? text.rhythmFailed : text.generateFailed)),
  }

  const toggleLoop = () => setLoop({ ...loop, on: !loop.on })
  const toggleMetronome = () => studio.set({ metronome: !mix.metronome })
  useEffect(() => {
    const typing = (e: KeyboardEvent) => (e.target as HTMLElement).closest("input:not([type=checkbox]),[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[role=combobox]")
    const down = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.code === "Space") {
        e.preventDefault()
        if (!e.repeat) player.toggle()
      } else if (e.code === "KeyC") toggleLoop()
      else if (e.code === "KeyK" && grid.known) toggleMetronome()
    }
    // Otherwise the browser also presses the focused button.
    const up = (e: KeyboardEvent) => e.code === "Space" && !typing(e) && e.preventDefault()
    window.addEventListener("keydown", down)
    window.addEventListener("keyup", up)
    return () => {
      window.removeEventListener("keydown", down)
      window.removeEventListener("keyup", up)
    }
  })

  // A solo or mute set on another screen, or on a stem that is folded away, must never look like lost sound.
  const quiet = silenced(mix.channels)
  const names = (list: number[]) => (list.length > 3 ? text.stemCount(list.length) : list.map((i) => stemLabel(song.stems[i].name)).join(", "))
  const hearAll = () => setMix((old) => ({ ...old, channels: old.channels.map((c) => ({ ...c, muted: false, solo: false, volume: c.volume || 1 })) }))
  const finding = ["queued", "running"].includes(job.tasks?.rhythm ?? "")
  return (
    <>
      <div className="z-20 flex flex-wrap items-center gap-2 border-b border-seam bg-bar px-3 py-2 md:sticky md:top-0 md:gap-3 md:px-4">
        <Button size="lg" title="Space" className="fixed right-3 bottom-3 z-30 h-12 w-32 shadow-xl md:static md:h-10 md:w-26 md:shadow-none" onClick={() => player.toggle()}>
          {playing ? <PauseIcon /> : <PlayIcon />} {playing ? text.pause : text.play}
        </Button>
        <Button variant="secondary" size="lg" onClick={() => player.seek(settings.loop?.from ?? 0)}><SkipBackIcon /> {text.toStart}</Button>
        <Switch on={loop.on} title="C" className="aria-pressed:bg-cycle" onClick={toggleLoop}><RepeatIcon /> {text.loop}</Switch>
        <Lcd studio={studio} />
        {grid.known ? (
          <>
            <Switch on={mix.metronome} title="K" onClick={toggleMetronome}><MetronomeIcon /> {text.metronome}</Switch>
            <Button variant="secondary" size="lg" onClick={() => setAdjusting(true)}>{text.adjustRhythm}</Button>
          </>
        ) : (
          <Button variant="secondary" size="lg" disabled={finding} title={text.rhythmMissing} onClick={() => studio.detect("rhythm")}>
            {finding && <Spinner />} {finding ? text.findingBeats : text.findBeats}
          </Button>
        )}
        {quiet && (
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <span role="status">{"only" in quiet ? text.onlyPlays(names(quiet.only)) : text.mutedNow(names(quiet.muted))}</span>
            <Button variant="secondary" onClick={hearAll}>{text.hearAll}</Button>
          </div>
        )}
        {tab === "stems" && (
          <label className="ml-auto hidden w-44 items-center gap-3 text-sm text-muted-foreground md:flex">
            {text.zoom}
            <Slider aria-label={text.zoom} min={1} max={Math.max(4, Math.round(song.duration / 15))} step={0.1} value={[zoom]} onValueChange={([z]) => setZoom(z)} />
          </label>
        )}
      </div>
      <div className={cn("flex-1", tab === "stems" && "bg-desk")}>
        {tab === "stems" && <Tracks studio={studio} zoom={zoom} onNotes={(index) => { setStem(index); onTab("notes") }} />}
        {tab === "notes" && <NotesView key={stem} studio={studio} />}
        {tab === "practice" && <PracticeView studio={studio} />}
      </div>
      <RhythmDialog studio={studio} open={adjusting} onOpenChange={setAdjusting} />
      <ExportDialog studio={studio} open={exporting} onOpenChange={onExporting} />
    </>
  )
}
