import { useEffect, useMemo, useState } from "react"

import { Choice, Switch, Tools } from "@/components/controls"
import { DrumMenu } from "@/components/drum-menu"
import { DrumRules } from "@/components/drum-rules"
import { Sheet, type Editor } from "@/components/sheet"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import type { Note } from "@/lib/api"
import { conflict, isHat } from "@/lib/drum-rules"
import { DRUMS, drumStep } from "@/lib/drums"
import type { Source } from "@/lib/player"
import { quantize } from "@/lib/score"
import { canNotate, stemLabel } from "@/lib/stems"
import { barTicks, QUARTER, SIXTEENTH, snapTick, stepper, THIRD, tickAt, tickTime, tripletsIn } from "@/lib/steps"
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

/** All hi-hat states are one instrument. */
const instrument = (p: number) => (isHat(p) ? 0 : p)
const SNAP_KEY = "stemroom.snap"
type Menu = { x: number; y: number; at: number; first: number; id?: number }

export function NotesView({ studio }: { studio: Studio }) {
  const { song, grid, settings, setChannel, player, stem: index } = studio
  const stem = song.stems[index].name
  const notes = studio.notes[stem] as Note[] | undefined
  const [picked, setPicked] = useState<number | null>(null)
  const [length, setLength] = useState(QUARTER)
  const [snap, setSnapState] = useState(() => {
    const saved = Number(localStorage.getItem(SNAP_KEY))
    return text.snaps[saved] && !(saved === THIRD && grid.unit === 2) ? saved : SIXTEENTH
  })
  const [menu, setMenu] = useState<Menu | null>(null)
  const drums = stem === "drums"
  const shown = studio.shown[stem] as Note[] | undefined
  const note = shown?.find((n) => n.id === picked)
  const chords = useMemo(() => (shown ? quantize(shown, grid, drums) : []), [shown, grid, drums])
  const chordOf = (n: Note) => chords.find((c) => c.notes.includes(n))
  const chord = note && chordOf(note)
  const setSnap = (value: number) => {
    setSnapState(value)
    localStorage.setItem(SNAP_KEY, String(value))
    if ((value === THIRD) !== (length % SIXTEENTH > 0)) setLength(value === THIRD ? THIRD : QUARTER)
  }

  /** A note that would start on this tick; thirds of a quarter need the triplet mark. */
  const placed = (at: number, p: number, lasts = 0): Note => {
    const on = Math.max(0, tickTime(grid, at))
    return { id: -1, on, off: on + 0.1, p, triplet: at % SIXTEENTH !== 0 || lasts % SIXTEENTH !== 0 }
  }
  /** What shares the step of a note, apart from the note itself: written notes, and hits that a rule hides. */
  const around = (n: Note, without?: Note) => {
    const step = stepper([...shown!.filter((o) => o.id !== without?.id), n], grid)
    const before = stepper(shown!, grid)
    const here = (other: Note) => other.id !== n.id && other.id !== without?.id && step(other) === step(n)
    // The same pitch found twice on one step is drawn once, so its twin counts as the same note.
    const twin = (other: Note) => !!without && other.p === without.p && before(other) === before(without)
    return { visible: shown!.filter((o) => here(o) && !twin(o)), hidden: drums ? studio.drums.hidden.map((h) => h.note).filter(here) : [], twins: shown!.filter((o) => o.id !== without?.id && twin(o)) }
  }
  const reason = (n: Note, without?: Note) => {
    const others = around(n, without).visible.map((o) => o.p)
    const why = drums ? conflict(n.p, others, studio.drums.settings.rules) : others.includes(n.p) ? "same" : null
    return why && { same: text.taken, hands: text.tooMany, hat: text.hatTaken, pedal: text.hatTaken, repeat: text.taken }[why]
  }

  /** Puts a new or changed note in place of `old`. Hits that rules had hidden around it do not come back in its place. */
  const place = (next: Note, old?: Note) => {
    const { hidden, twins } = around(next, old)
    const gone = new Set([...twins, ...hidden.filter((h) => instrument(h.p) === instrument(next.p)), ...(old ? around(old, old).hidden : [])].map((n) => n.id))
    if (old) gone.add(old.id)
    studio.editNotes(stem, [...notes!.filter((n) => !gone.has(n.id)), next].sort((a, b) => a.on - b.on))
    setPicked(next.id)
    player.sound(stem, next.p)
  }
  const add = (at: number, p: number) => {
    const id = Math.max(-1, ...notes!.map((n) => n.id)) + 1
    const next = { ...placed(at, p, drums ? 0 : length), id }
    if (!drums) Object.assign(next, { off: Math.max(next.on + 0.03, tickTime(grid, at + length)), exact: true })
    if (reason(next)) return setPicked(shown!.find((n) => n.p === p && around(next).visible.includes(n))?.id ?? null)
    place(next)
  }
  const setPitch = (p: number) => note && p !== note.p && place({ ...note, p, low: false }, note)
  const move = (by: number) => {
    if (!note) return
    const p = Math.min(108, Math.max(21, note.p + by))
    if (!reason({ ...note, p }, note)) setPitch(p)
  }
  /** The note after a move: it keeps its length, and its exact time when only the pitch changed. */
  const moved = (n: Note, at: number, p: number): Note => {
    const same = { ...n, p, low: p === n.p && n.low }
    if (at === chordOf(n)?.at) return same
    let lasts = tickAt(grid, n.off) - tickAt(grid, n.on)
    const third = Math.round(lasts) === THIRD || Math.round(lasts) === 2 * THIRD
    const triplet = at % SIXTEENTH !== 0 || (!!n.triplet && third && snap === THIRD)
    if (n.triplet && !triplet && third) lasts = Math.round(lasts) * 1.5
    const on = Math.max(0, tickTime(grid, at))
    return { ...same, on, off: drums ? on + 0.1 : Math.max(on + 0.03, tickTime(grid, at + lasts)), triplet }
  }
  const find = (id: number) => shown!.find((n) => n.id === id)!
  const nudge = (by: 1 | -1) => {
    if (!note || !chord) return
    const at = by > 0 ? (Math.floor(chord.at / snap) + 1) * snap : (Math.ceil(chord.at / snap) - 1) * snap
    if (at < grid.firstBar * barTicks(grid) || at >= (grid.lastBar + 1) * barTicks(grid)) return
    const next = moved(note, at, note.p)
    if (!reason(next, note)) place(next, note)
  }
  const remove = () => {
    if (!note) return
    const { hidden, twins } = around(note, note)
    const gone = new Set([note, ...hidden, ...twins].map((n) => n.id))
    studio.editNotes(stem, notes!.filter((n) => !gone.has(n.id)))
    setPicked(null)
    setMenu(null)
  }
  const undo = () => {
    studio.undo(stem)
    setPicked(null)
  }
  const resize = (value: number) => {
    setLength(value)
    if (!note || !chord) return
    // A chord has one length on the staff, so all its notes change together.
    const off = tickTime(grid, chord.at + value)
    const triplet = chord.at % SIXTEENTH !== 0 || value % SIXTEENTH !== 0
    studio.editNotes(stem, notes!.map((n) => (chord.notes.includes(n) ? { ...n, off: Math.max(n.on + 0.03, off), exact: true, triplet } : n)))
  }

  /** Opens the ring of drums for a new hit, or for one that is there. The drum nearest to the click comes first, if it can be used. */
  const openMenu = (x: number, y: number, at: number, p: number, hit?: Note) => {
    const usable = (drum: number) => !reason(hit ? { ...hit, p: drum } : placed(at, drum), hit)
    const distance = (drum: number) => Math.abs(drumStep(drum) - drumStep(p)) + (drum === p ? -1 : 0)
    const first = hit?.p ?? DRUMS.map((d) => d.midi).filter(usable).sort((a, b) => distance(a) - distance(b))[0] ?? p
    setMenu({ x, y, at, first, id: hit?.id })
  }
  const editor: Editor = {
    snap, picked,
    onNote: (id, { x, y }) => {
      setPicked(id)
      const n = find(id)
      if (drums) openMenu(x, y, 0, n.p, n)
      else player.sound(stem, n.p)
    },
    onEmpty: ({ at, p, x, y }) => {
      if (!drums) return add(at, p)
      setPicked(null)
      openMenu(x, y, at, p)
    },
    onMove: (id, at, p) => place(moved(find(id), at, p), find(id)),
    reason: (id, at, p) => reason(moved(find(id), at, p), find(id)),
  }
  const addAtPlayhead = (e: React.MouseEvent) => {
    const last = (grid.lastBar + 1) * barTicks(grid) - snap
    const at = Math.max(grid.firstBar * barTicks(grid), Math.min(last, snapTick(tickAt(grid, player.time), snap, tripletsIn(shown!, grid))))
    if (!drums) {
      const pitches = shown!.map((n) => n.p).sort((a, b) => a - b)
      return add(at, note?.p ?? pitches[pitches.length >> 1] ?? 60)
    }
    const r = e.currentTarget.getBoundingClientRect()
    openMenu(r.left + r.width / 2, r.bottom, at, 38)
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.closest("input,[role=dialog],[role=menu],[role=slider],[role=listbox],[role=combobox]")) return
      if (e.code === "KeyZ" && (e.metaKey || e.ctrlKey)) undo()
      else if (e.metaKey || e.ctrlKey || e.altKey) return
      else if (note && !drums && e.code === "ArrowUp") move(e.shiftKey ? 12 : 1)
      else if (note && !drums && e.code === "ArrowDown") move(e.shiftKey ? -12 : -1)
      else if (note && e.code === "ArrowRight") nudge(1)
      else if (note && e.code === "ArrowLeft") nudge(-1)
      else if (note && drums && e.code === "Enter" && !target.closest("button,a")) {
        const r = document.querySelector(`[id^="n${note.id}-"] .notehead`)?.getBoundingClientRect()
        if (r) openMenu(r.left + r.width / 2, r.top + r.height / 2, 0, note.p, note)
      } else if (note && (e.code === "Delete" || e.code === "Backspace")) remove()
      else if (e.code === "Escape") setPicked(null)
      else return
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
  const hit = menu?.id === undefined ? undefined : find(menu.id)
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
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          {text.snap}
          <Choice label={text.snap} value={String(snap)} onChange={(value) => setSnap(Number(value))} options={[12, 6, 3, 4].filter((v) => v !== THIRD || grid.unit === 4).map((v) => ({ value: String(v), label: text.snaps[v] }))} />
        </label>
        <Button variant="secondary" size="lg" onClick={addAtPlayhead}>{text.addNow}</Button>
        {drums ? (
          <Choice
            label={text.drum}
            className="w-36"
            disabled={!note}
            placeholder={text.drum}
            value={note ? String(note.p) : ""}
            onChange={(value) => value && setPitch(Number(value))}
            options={DRUMS.map((d) => ({ value: String(d.midi), label: text.drums[d.midi], disabled: !!note && !!reason({ ...note, p: d.midi }, note) }))}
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
        {note?.low && <Button variant="secondary" size="lg" onClick={() => studio.editNotes(stem, notes.map((n) => (n === note ? { ...n, low: false } : n)))}>{text.noteOk}</Button>}
        <Button variant="secondary" size="lg" disabled={!note} onClick={remove} title="Delete">{drums ? text.removeHit : text.remove}</Button>
        <Button variant="secondary" size="lg" disabled={!studio.canUndo(stem)} onClick={undo} title="Cmd/Ctrl+Z">{text.undo}</Button>
        <p className="w-full text-sm text-muted-foreground">
          {drums && `${text.experimental}. `}{text.draft}{low > 0 && `, ${text.unsure(low)}`}. {drums ? text.selectHitHint : text.selectHint} <span className="hidden any-pointer-coarse:inline">{text.touchHint} </span>{snap === THIRD && text.tripletHint} <span role="status">{studio.saving ? text.saving : text.saved}</span>
        </p>
      </Tools>
      {drums && <DrumRules studio={studio} />}
      <Sheet studio={studio} stem={stem} scale={45} editor={editor} />
      {menu && (
        <DrumMenu
          key={`${menu.x},${menu.y}`}
          x={menu.x} y={menu.y} first={menu.first} current={hit?.p}
          reason={(p) => reason(hit ? { ...hit, p } : placed(menu.at, p), hit)}
          onChoose={(p) => {
            setMenu(null)
            if (!hit) add(menu.at, p)
            else if (p !== hit.p) place({ ...hit, p }, hit)
            else player.sound(stem, p)
          }}
          onRemove={hit && remove}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  )
}
