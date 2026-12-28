import { useEffect, useState } from "react"

import { Choice, Switch, Tools } from "@/components/controls"
import { DrumRules } from "@/components/drum-rules"
import { Sheet } from "@/components/sheet"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import type { Note } from "@/lib/api"
import { isHat, slotOf } from "@/lib/drum-rules"
import { DRUMS } from "@/lib/drums"
import type { Source } from "@/lib/player"
import { quantize, slotTime } from "@/lib/score"
import { canNotate, stemLabel } from "@/lib/stems"
import type { Studio } from "@/lib/studio"
import { text } from "@/lib/text"

export function StemChoice({ studio }: { studio: Studio }) {
  const { song, stem, setStem } = studio
  return (
    <Choice
      label={text.stem}
      value={String(stem)}
      onChange={(value) => setStem(Number(value))}
      options={song.stems.flatMap((s, i) => (canNotate(s, song.stems) ? [{ value: String(i), label: s.name === "drums" ? `${stemLabel(s.name)} (${text.experimental.toLowerCase()})` : stemLabel(s.name) }] : []))}
    />
  )
}

/** Shown until the stem has notes. */
export function Generate({ studio }: { studio: Studio }) {
  const stem = studio.song.stems[studio.stem].name
  const state = studio.job.tasks?.[`notes:${stem}`]
  const busy = state === "queued" || state === "running" || state === "done"
  return (
    <div className="mx-auto my-[12vh] max-w-md px-4 text-center">
      <h2 className="mb-2 text-2xl leading-tight font-semibold">{busy ? text.listening : text.sheetFor(stemLabel(stem))}</h2>
      <p className="mb-5 text-muted-foreground" role="status">
        {state === "error" ? text.generateFailed : busy ? (state === "queued" ? text.waiting : text.generateTime) : stem === "drums" ? text.drumsHint : text.sheetHint}
      </p>
      {busy ? (
        <Spinner className="mx-auto size-6" />
      ) : (
        <Button
          size="lg"
          onClick={async () => {
            if (!studio.grid.known) await studio.detect("rhythm")
            await studio.detect(`notes:${stem}`)
          }}
        >
          {state === "error" ? text.generateAgain : text.generate}
        </Button>
      )}
    </div>
  )
}

export function NotesView({ studio }: { studio: Studio }) {
  const { song, grid, settings, setChannel, stem: index } = studio
  const stem = song.stems[index].name
  const notes = studio.notes[stem] as Note[] | undefined
  const [picked, setPicked] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const [length, setLength] = useState(4)
  const [drum, setDrum] = useState(38)
  const drums = stem === "drums"
  const shown = studio.shown[stem] as Note[] | undefined
  const note = shown?.find((n) => n.id === picked)
  const chord = note && quantize(shown!, grid, drums).find((c) => c.notes.includes(note))

  // The same pitch found twice on one sixteenth is drawn once, so both change together.
  const slot = (n: Note) => slotOf(n, grid)
  const same = (n: Note) => n.id === picked || (!!note && n.p === note.p && slot(n) === slot(note))
  // An edit settles its step: hits that the drum rules had hidden there do not come back in its place.
  const buried = new Set(drums && note ? studio.drums.hidden.filter((h) => slot(h.note) === slot(note)).map((h) => h.note.id) : [])
  const change = (edit: (n: Note) => Note) => notes && studio.editNotes(stem, notes.filter((n) => !buried.has(n.id)).map((n) => (same(n) ? edit(n) : n)))
  const setDrumOf = (p: number) => {
    if (!note || p === note.p) return
    // A hi-hat has one state, so the chosen one replaces the others on its step.
    const gone = (n: Note) => buried.has(n.id) || (!same(n) && slot(n) === slot(note) && (n.p === p || (isHat(p) && isHat(n.p))))
    studio.editNotes(stem, notes!.filter((n) => !gone(n)).map((n) => (n === note ? { ...n, p } : n)).filter((n) => n.id === note.id || !same(n)))
  }
  const move = (by: number) => change((n) => ({ ...n, p: Math.min(108, Math.max(21, n.p + by)), low: false }))
  const remove = () => {
    if (!note) return
    studio.editNotes(stem, notes!.filter((n) => !same(n) && !buried.has(n.id)))
    setPicked(null)
  }
  const undo = () => {
    studio.undo(stem)
    setPicked(null)
  }
  const resize = (value: number) => {
    setLength(value)
    if (!note || !chord) return
    // A chord has one length on the staff, so all its notes change together.
    const off = slotTime(grid, chord.at + value)
    studio.editNotes(stem, notes!.map((n) => (chord.notes.includes(n) ? { ...n, off: Math.max(n.on + 0.03, off), exact: true } : n)))
  }
  const add = (at: number, pitch: number) => {
    const step = drums || length % 2 ? 1 : 2
    const p = drums ? drum : pitch
    const place = Math.round(at / step) * step
    const on = Math.max(0, slotTime(grid, place))
    if (drums) {
      const twin = shown!.find((n) => n.p === p && slot(n) === place)
      if (twin) return setPicked(twin.id)
    }
    const rest = drums ? notes!.filter((n) => slot(n) !== place || !(n.p === p || (isHat(p) && isHat(n.p)))) : notes!
    const id = Math.max(-1, ...notes!.map((n) => n.id)) + 1
    studio.editNotes(stem, [...rest, { id, on, off: drums ? on + 0.1 : Math.max(on + 0.03, slotTime(grid, place + length)), p, exact: !drums }].sort((a, b) => a.on - b.on))
    setPicked(id)
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,[role=dialog],[role=slider],[role=listbox],[role=combobox]")) return
      if (e.code === "KeyZ" && (e.metaKey || e.ctrlKey)) undo()
      else if (note && !drums && e.code === "ArrowUp") move(e.shiftKey ? 12 : 1)
      else if (note && !drums && e.code === "ArrowDown") move(e.shiftKey ? -12 : -1)
      else if (note && (e.code === "Delete" || e.code === "Backspace")) remove()
      else if (e.code === "Escape") {
        setAdding(false)
        setPicked(null)
      } else return
      e.preventDefault()
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  })

  if (!notes)
    return (
      <>
        <Tools><StemChoice studio={studio} /></Tools>
        <Generate studio={studio} />
      </>
    )
  const sources: [Source, string][] = [["recording", text.recording], ["notes", text.notesOnly], ["both", text.both]]
  const low = notes.filter((n) => n.low).length
  const lasts = chord ? chord.length : length
  return (
    <>
      <Tools>
        <StemChoice studio={studio} />
        <div role="group" aria-label={text.hear} className="flex gap-1 md:mr-3">
          {sources.map(([source, label]) => (
            <Switch key={source} on={settings.channels[index].source === source} onClick={() => setChannel(index, { source })}>
              {label}
            </Switch>
          ))}
        </div>
        <Switch on={adding} onClick={() => { setAdding(!adding); setPicked(null) }}>{drums ? text.addHits : text.add}</Switch>
        {drums ? (
          <Choice
            label={text.drum}
            value={String(note?.p ?? drum)}
            onChange={(value) => {
              setDrum(Number(value))
              setDrumOf(Number(value))
            }}
            options={DRUMS.map((d) => ({ value: String(d.midi), label: text.drums[d.midi] }))}
          />
        ) : (
        <>
        <Button variant="secondary" size="lg" disabled={!note} onClick={() => move(1)} title="↑, Shift+↑: octave">{text.higher}</Button>
        <Button variant="secondary" size="lg" disabled={!note} onClick={() => move(-1)} title="↓, Shift+↓: octave">{text.lower}</Button>
        <Choice
          label={text.length}
          value={String(text.lengths[lasts] ? lasts : length)}
          onChange={(value) => resize(Number(value))}
          options={Object.entries(text.lengths).map(([value, label]) => ({ value, label }))}
        />
        </>
        )}
        {note?.low && <Button variant="secondary" size="lg" onClick={() => change((n) => ({ ...n, low: false }))}>{text.noteOk}</Button>}
        <Button variant="secondary" size="lg" disabled={!note} onClick={remove} title="Delete">{drums ? text.removeHit : text.remove}</Button>
        <Button variant="secondary" size="lg" disabled={!studio.canUndo(stem)} onClick={undo} title="Cmd/Ctrl+Z">{text.undo}</Button>
        <p className="w-full text-sm text-muted-foreground">
          {drums && `${text.experimental}. `}{text.draft}{low > 0 && `, ${text.unsure(low)}`}. {drums ? (adding ? text.addHitHint : text.selectHitHint) : adding ? text.addHint : text.selectHint} <span role="status">{studio.saving ? text.saving : studio.canUndo(stem) ? text.saved : ""}</span>
        </p>
      </Tools>
      {drums && <DrumRules studio={studio} />}
      <Sheet studio={studio} stem={stem} scale={45} picked={picked} onPick={setPicked} onAdd={adding ? add : undefined} showLow />
    </>
  )
}
