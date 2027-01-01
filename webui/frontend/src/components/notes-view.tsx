import { useEffect, useMemo, useState } from "react"
import { RefreshCwIcon, RepeatIcon } from "lucide-react"

import { BarRange } from "@/components/bar-range"
import { Choice, Switch, Tools } from "@/components/controls"
import { DrumMenu } from "@/components/drum-menu"
import { NewNotes } from "@/components/new-notes"
import { makeScore, Sheet, type Editor } from "@/components/sheet"
import { SimilarBars } from "@/components/similar-bars"
import { StemRules } from "@/components/stem-rules"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import type { Link, Mark, Note } from "@/lib/api"
import { loadCompact, saveCompact, type CompactView } from "@/lib/compact"
import { conflict, isHat } from "@/lib/drum-rules"
import { DRUMS, drumStep } from "@/lib/drums"
import { DRUM_MARKS, fits, has, linkable, perform, PITCH_MARKS, toggleLink, toggleMark } from "@/lib/marks"
import { holdLengths, merge } from "@/lib/merge"
import type { Source } from "@/lib/mix"
import { pedalOnBeats } from "@/lib/pedal"
import { findSimilar, foldBar, runAt, type Run } from "@/lib/repeats"
import { chooseClef, type Chord, type Rest } from "@/lib/score"
import { canNotate, stemLabel } from "@/lib/stems"
import { barTicks, lengthName, QUARTER, SIXTEENTH, snapTick, stepper, THIRD, tickAt, tickTime, tripletsIn } from "@/lib/steps"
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
/** `next` takes the place of `old`; without `old` it is new, without `next` the old note goes. `join` sets or removes a link. */
const NO_LINKS: Link[] = []

type Change = { next?: Note; old?: Note; join?: Link }
/** What to do in one pass of a repeat; `shift` is its distance to the printed pass in ticks. */
type Edit = (shift: number) => Change[]
const nameOf = (run: Run) => `${run.from}.${run.bars}.${run.times}`

/** Starts a new run of the model. Its notes wait under the toolbar until the user has looked at them. */
function ListenAgain({ studio, stem }: { studio: Studio; stem: string }) {
  const [open, setOpen] = useState(false)
  const { raw } = studio.docs[stem]
  const now = raw && (raw.sensitivity === undefined ? "normal" : raw.sensitivity)
  const state = studio.job.tasks?.[`notes:${stem}`]
  const busy = state === "queued" || state === "running"
  return (
    <>
      <Button size="lg" disabled={busy} onClick={() => setOpen(true)}>{busy ? <Spinner /> : <RefreshCwIcon />} {busy ? text.listeningAgain : text.listenAgain}</Button>
      {state === "error" && <span role="alert" className="text-sm">{text.generateFailed}</span>}
      <Dialog open={open} onOpenChange={() => setOpen(false)} title={text.listenAgain} description={text.listenChoice}>
        {(["less", "normal", "more"] as const).map((s) => (
          <Button key={s} size="lg" variant={s === (now ?? "normal") ? "default" : "secondary"} onClick={() => {
            studio.detect(`notes:${stem}`, s)
            setOpen(false)
          }}>{text.sensitivities[s]}{s === now && ` ${text.sameAsNow}`}</Button>
        ))}
      </Dialog>
    </>
  )
}

export function NotesView({ studio }: { studio: Studio }) {
  const { song, grid, settings, setChannel, player, stem: index } = studio
  const stem = song.stems[index].name
  const notes = studio.notes[stem] as Note[] | undefined
  const [picked, setPickedState] = useState<number | null>(null)
  const [also, setAlso] = useState<number | null>(null)
  const [joining, setJoining] = useState(false) // the next note the user clicks is the second of a pair
  const [rest, setRest] = useState<Rest | null>(null)
  const setPicked = (id: number | null) => {
    setPickedState(id)
    setAlso(null)
    setJoining(false)
    setRest(null)
  }
  const links = studio.docs[stem]?.links ?? NO_LINKS
  const [length, setLength] = useState(QUARTER)
  const [snap, setSnapState] = useState(() => {
    const saved = Number(localStorage.getItem(SNAP_KEY))
    return text.snaps[saved] && !(saved === THIRD && grid.unit === 2) ? saved : SIXTEENTH
  })
  const [menu, setMenu] = useState<Menu | null>(null)
  /** The bars that get a pedal hi-hat on every beat: null is all of them, undefined means the dialog is closed. */
  const [pedal, setPedal] = useState<[number, number] | null>()
  const [rulesOpen, setRulesOpen] = useState(false)
  const [preview, setPreview] = useState<"rules" | "take" | null>(null)
  const drums = stem === "drums"
  const shown = studio.shown[stem] as Note[] | undefined
  const note = shown?.find((n) => n.id === picked)
  const [compact, setCompactState] = useState(() => loadCompact(studio.job.id, stem))
  const score = useMemo(
    () => (shown ? makeScore({ shown: { [stem]: shown }, grid, job: studio.job, docs: studio.docs }, stem, compact.on) : { chords: [] as Chord[], runs: [] as Run[], links: NO_LINKS, printed: [], clef: chooseClef(stem, []), fifths: 0 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, links, grid, stem, compact.on]
  )
  const { chords, runs } = score
  const similar = useMemo(
    () => (compact.on ? findSimilar(chords, grid.firstBar, grid.lastBar, barTicks(grid), drums, runs, links).filter((x) => !compact.left.includes(`${x.from}.${x.bars}`)) : []),
    [chords, runs, links, grid, drums, compact]
  )
  const [asking, setAsking] = useState<{ run: Run; edit: Edit; sound: boolean } | null>(null)
  const [which, setWhich] = useState(0)
  /** Repeats for which the user chose to change every pass. */
  const [everywhere, setEverywhere] = useState<string[]>([])
  const setCompact = (view: CompactView) => {
    setCompactState(view)
    saveCompact(studio.job.id, stem, view)
    setPicked(null)
  }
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
    const others = around(n, without).visible
    const why = drums ? conflict(n, others, studio.drums.settings) : others.some((o) => o.p === n.p) ? "same" : null
    return why && { same: text.taken, hands: text.tooMany, hat: text.hatTaken, pedal: text.hatTaken, apart: text.notTogether, repeat: text.taken }[why]
  }

  const hear = (n: Note) => player.sound(stem, perform([n], [], grid, stem))
  /** One undo step. Hits that rules had hidden around a changed note do not come back in its place. */
  const commit = (changes: Change[], sound = true) => {
    const gone = new Set<number>()
    let id = studio.nextId(stem)
    const added = changes.flatMap(({ next, old }) => {
      if (old) [old, ...around(old, old).hidden, ...around(old, old).twins].forEach((n) => gone.add(n.id))
      if (!next) return []
      around(next, old).hidden.filter((h) => instrument(h.p) === instrument(next.p)).forEach((n) => gone.add(n.id))
      return [next.id < 0 ? { ...next, id: id++ } : next]
    })
    const next = [...notes!.filter((n) => !gone.has(n.id)), ...added].sort((a, b) => a.on - b.on)
    // Where a note goes there is a rest; the note before it does not grow into it.
    const hold = !drums && changes.some((c) => c.old && !c.next)
    const joins = changes.flatMap((c) => c.join ?? [])
    studio.editNotes(stem, hold ? holdLengths(chords, next, grid) : next, joins.reduce((all, j) => toggleLink(all, j.kind, j.a, j.b), links))
    if (joins.length) return
    setPicked(added[0]?.id ?? null)
    if (sound && added[0]) hear(added[0])
  }
  const barOf = (at: number) => Math.floor(at / barTicks(grid))
  const pass = (run: Run) => run.bars * barTicks(grid)
  const all = (run: Run, edit: Edit) => Array.from({ length: run.times }, (_, i) => edit(i * pass(run))).flat()
  /** Changes the notes at a printed position. In a repeat it first asks, once, which passes to change. */
  const change = (at: number, edit: Edit, sound = true) => {
    const run = runAt(runs, barOf(at))
    if (!run) commit(edit(0), sound)
    else if (everywhere.includes(nameOf(run))) commit(all(run, edit), sound)
    else {
      setWhich(0)
      setAsking({ run, edit, sound })
    }
  }
  /** The same note in another pass of its repeat. */
  const copyOf = (n: Note, shift: number) => (shift ? chords.find((c) => c.at === chordOf(n)!.at + shift)!.notes.find((o) => o.p === n.p)! : n)
  /** A note may not leave or enter a printed repeat: it would then have to change in some passes only. */
  const crosses = (from: number, at: number) => runAt(runs, barOf(from)) !== runAt(runs, barOf(at)) || foldBar(runs, barOf(at)) !== barOf(at)

  const add = (at: number, p: number, lasts = length) => {
    const fresh = (shift: number): Note => {
      const next = placed(at + shift, p, drums ? 0 : lasts)
      return drums ? next : { ...next, off: Math.max(next.on + 0.03, tickTime(grid, at + shift + lasts)), exact: true }
    }
    const next = fresh(0)
    if (reason(next)) return setPicked(shown!.find((n) => n.p === p && around(next).visible.includes(n))?.id ?? null)
    change(at, (shift) => [{ next: fresh(shift) }])
  }
  const setPitch = (n: Note, p: number) => {
    if (p !== n.p) change(chordOf(n)!.at, (shift) => [{ old: copyOf(n, shift), next: { ...copyOf(n, shift), p, low: false } }])
  }
  const move = (by: number) => {
    if (!note) return
    const p = Math.min(108, Math.max(21, note.p + by))
    if (!reason({ ...note, p }, note)) setPitch(note, p)
  }
  /** The note after a move: it keeps its length, and its exact time when only the pitch changed. */
  const moved = (n: Note, at: number, p: number, like = n): Note => {
    const same = { ...n, p, low: p === n.p && n.low }
    if (at === chordOf(n)?.at) return same
    let lasts = tickAt(grid, like.off) - tickAt(grid, like.on)
    const third = Math.round(lasts) === THIRD || Math.round(lasts) === 2 * THIRD
    const triplet = at % SIXTEENTH !== 0 || (!!n.triplet && third && snap === THIRD)
    if (n.triplet && !triplet && third) lasts = Math.round(lasts) * 1.5
    const on = Math.max(0, tickTime(grid, at))
    return { ...same, on, off: drums ? on + 0.1 : Math.max(on + 0.03, tickTime(grid, at + lasts)), triplet }
  }
  const find = (id: number) => shown!.find((n) => n.id === id)!
  const refuse = (n: Note, at: number, p: number) => (crosses(chordOf(n)!.at, at) ? text.acrossRepeat : reason(moved(n, at, p), n))
  const relocate = (n: Note, at: number, p: number) =>
    change(chordOf(n)!.at, (shift) => [{ old: copyOf(n, shift), next: moved(copyOf(n, shift), at + shift, p, n) }])
  const nudge = (by: 1 | -1) => {
    if (!note || !chord) return
    const at = by > 0 ? (Math.floor(chord.at / snap) + 1) * snap : (Math.ceil(chord.at / snap) - 1) * snap
    if (at < grid.firstBar * barTicks(grid) || at >= (grid.lastBar + 1) * barTicks(grid)) return
    if (!refuse(note, at, note.p)) relocate(note, at, note.p)
  }
  const remove = () => {
    if (!note) return
    change(chordOf(note)!.at, (shift) => [{ old: copyOf(note, shift) }])
    setMenu(null)
  }
  const addPedal = () => {
    // "The whole recording" means from the first hit to the last, not the silence around them.
    const [from, to] = pedal ?? (chords.length ? [barOf(chords[0].at), barOf(chords.at(-1)!.at)] : [grid.firstBar, grid.lastBar])
    const added = pedalOnBeats(shown!, grid, from, to, studio.drums.settings, studio.nextId(stem))
    if (added.length) studio.editNotes(stem, [...notes!, ...added].sort((a, b) => a.on - b.on))
    setPicked(null)
    setPedal(undefined)
  }
  const undo = () => {
    studio.undo(stem)
    setPicked(null)
  }
  const resize = (value: number) => {
    setLength(value)
    if (!note || !chord) return
    // A chord has one length on the staff, so all its notes change together.
    const triplet = chord.at % SIXTEENTH !== 0 || value % SIXTEENTH !== 0
    const together = [note, ...chord.notes.filter((n) => n !== note)]
    change(chord.at, (shift) => together.map((n) => {
      const old = copyOf(n, shift)
      return { old, next: { ...old, off: Math.max(old.on + 0.03, tickTime(grid, chord.at + shift + value)), exact: true, triplet } }
    }), false)
  }

  const setMark = (mark: Mark) => {
    if (!note) return
    change(chordOf(note)!.at, (shift) => {
      const old = copyOf(note, shift)
      return [{ old, next: { ...old, marks: toggleMark(old.marks, mark) } }]
    })
  }
  const markReason = (mark: Mark) => (note && !has(note, mark) ? reason({ ...note, marks: toggleMark(note.marks, mark) }, note) : null)
  const second = shown?.find((n) => n.id === also)
  const pair = note && second && ([note, second].sort((a, b) => a.on - b.on) as [Note, Note])
  const join = (kind: Link["kind"]) => {
    if (!pair) return
    const [a, b] = pair
    change(chordOf(a)!.at, (shift) => [{ join: { kind, a: copyOf(a, shift).id, b: copyOf(b, shift).id } }], false)
  }
  const pairReason = pair && (chordOf(pair[0]) === chordOf(pair[1]) || crosses(chordOf(pair[0])!.at, chordOf(pair[1])!.at))
  /** Shift and an arrow choose the second note from the keyboard. */
  const extend = (by: 1 | -1) => {
    const from = chordOf(second ?? note!)!
    const to = chords[chords.indexOf(from) + by]
    if (to) setAlso(to.notes.at(-1)!.id === picked ? null : to.notes.at(-1)!.id)
  }
  const fillRest = () => {
    if (!rest) return
    const before = chords.findLast((c) => c.at < rest.at) ?? chords.find((c) => c.at > rest.at)
    add(rest.at, before?.notes.at(-1)!.p ?? 60, rest.length)
  }

  /** Opens the ring of drums for a new hit, or for one that is there. The drum nearest to the click comes first, if it can be used. */
  const openMenu = (x: number, y: number, at: number, p: number, hit?: Note) => {
    const usable = (drum: number) => !reason(hit ? { ...hit, p: drum } : placed(at, drum), hit)
    const distance = (drum: number) => Math.abs(drumStep(drum) - drumStep(p)) + (drum === p ? -1 : 0)
    const first = hit?.p ?? DRUMS.map((d) => d.midi).filter(usable).sort((a, b) => distance(a) - distance(b))[0] ?? p
    setMenu({ x, y, at, first, id: hit?.id })
  }
  const editor: Editor = {
    snap, picked, also, rest: rest?.id ?? null,
    onRest: drums ? undefined : (r) => { setPicked(null); setRest(r) },
    onLength: drums ? undefined : resize,
    onNote: (id, extend) => {
      if (!drums && note && (extend || joining)) {
        setAlso(id === picked ? null : id)
        return setJoining(false)
      }
      setPicked(id)
      if (!drums && !player.playing) hear(find(id))
    },
    onEmpty: () => setPicked(null),
    onHoldNote: drums ? (id, { x, y }) => {
      setPicked(id)
      openMenu(x, y, 0, find(id).p, find(id))
    } : undefined,
    onHold: ({ at, p, x, y }) => {
      if (!drums) return add(at, p)
      setPicked(null)
      openMenu(x, y, at, p)
    },
    onMove: (id, at, p) => relocate(find(id), at, p),
    reason: (id, at, p) => refuse(find(id), at, p),
  }
  const addAtPlayhead = (e: React.MouseEvent) => {
    const last = (grid.lastBar + 1) * barTicks(grid) - snap
    const now = Math.max(grid.firstBar * barTicks(grid), Math.min(last, snapTick(tickAt(grid, player.time), snap, tripletsIn(shown!, grid))))
    const at = now + (foldBar(runs, barOf(now)) - barOf(now)) * barTicks(grid)
    if (!drums) {
      const pitches = shown!.map((n) => n.p).sort((a, b) => a - b)
      return add(at, note?.p ?? pitches[pitches.length >> 1] ?? 60)
    }
    const r = e.currentTarget.getBoundingClientRect()
    openMenu(r.left + r.width / 2, r.bottom, at, 38)
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (preview) return
      const target = e.target as HTMLElement
      if (target.closest("input,[role=dialog],[role=menu],[role=slider],[role=listbox],[role=combobox]")) return
      if (e.code === "KeyZ" && (e.metaKey || e.ctrlKey)) undo()
      else if (e.metaKey || e.ctrlKey || e.altKey) return
      else if (note && !drums && e.code === "ArrowUp") move(e.shiftKey ? 12 : 1)
      else if (note && !drums && e.code === "ArrowDown") move(e.shiftKey ? -12 : -1)
      else if (note && !drums && e.shiftKey && e.code === "ArrowRight") extend(1)
      else if (note && !drums && e.shiftKey && e.code === "ArrowLeft") extend(-1)
      else if (rest && e.code === "Enter" && !target.closest("button,a")) fillRest()
      else if (note && e.code === "ArrowRight") nudge(1)
      else if (note && e.code === "ArrowLeft") nudge(-1)
      else if (note && drums && e.code === "Enter" && !target.closest("button,a")) {
        const r = document.querySelector(`.editable [id^="n${note.id}-"] .notehead`)?.getBoundingClientRect()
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
  if (preview) return <NewNotes studio={studio} stem={stem} source={preview} onClose={() => { setPreview(null); setPicked(null) }} />
  const sources: [Source, string][] = [["recording", text.recording], ["notes", text.notesOnly], ["both", text.both]]
  const low = notes.filter((n) => n.low).length
  const lasts = chord ? chord.length : length
  const barsOf = (run: Run, first: number, count: number) => text.bars(grid.label(run.from + first * run.bars), grid.label(run.from + (first + count) * run.bars - 1))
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
        <ListenAgain studio={studio} stem={stem} />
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
            onChange={(value) => note && value && setPitch(note, Number(value))}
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
        <Button variant="secondary" size="lg" disabled={!note} onClick={remove} title="Delete">{drums ? text.removeHit : text.toRest}</Button>
        {rest && <Button size="lg" onClick={fillRest} title="Enter">{text.toNote}</Button>}
        <Button variant="secondary" size="lg" disabled={!studio.canUndo(stem)} onClick={undo} title="Cmd/Ctrl+Z">{text.undo}</Button>
        <Switch on={compact.on} onClick={() => setCompact({ ...compact, on: !compact.on })}><RepeatIcon /> {text.compact}</Switch>
        <p className="w-full text-sm text-muted-foreground">
          {drums && `${text.experimental}. `}{text.draft}{low > 0 && `, ${text.unsure(low)}`}. {drums ? text.selectHitHint : text.selectHint} <span className="hidden any-pointer-coarse:inline">{text.touchHint} </span>{snap === THIRD && text.tripletHint} <span role="status">{studio.saving ? text.saving : text.saved}</span>
        </p>
        <div className="flex w-full flex-wrap items-center gap-1.5">
          {(drums ? DRUM_MARKS : PITCH_MARKS).map((mark) => (
            <Switch key={mark} size="default" on={!!note && has(note, mark)} disabled={!note || !!markReason(mark)} title={markReason(mark) ?? text.markHints[mark]} onClick={() => setMark(mark)}>{text.marks[mark]}</Switch>
          ))}
          {drums && <Button variant="secondary" className="ml-3" disabled={!grid.known} onClick={() => setPedal(null)}>{text.pedal}</Button>}
          {!drums && (
            <>
              <Switch size="default" className="ml-3" on={joining} disabled={!note} title="Shift + ← →" onClick={() => setJoining(!joining)}>{text.twoNotes}</Switch>
              {linkable(stem).map((kind) => (
                <Switch key={kind} size="default" on={!!pair && links.some((l) => l.a === pair[0].id && l.b === pair[1].id && l.kind === kind)}
                  disabled={!pair || pairReason || !fits(kind, ...pair, shown!)} title={pairReason ? text.notJoinable : text.linkHints[kind]} onClick={() => join(kind)}>{text.links[kind]}</Switch>
              ))}
            </>
          )}
          <span role="status" className="text-sm">{joining ? text.twoNotesNow : rest ? text.restChosen(lengthName(rest.length, text.lengths)) : ""}</span>
        </div>
        {compact.on && <p className="w-full text-sm">{runs.length ? text.compactHint(grid.lastBar - grid.firstBar + 1, score.printed.length) : similar.length ? text.compactNone : text.compactNothing}</p>}
      </Tools>
      {compact.on && (
        <SimilarBars
          studio={studio} score={score} list={similar}
          onKeep={(x, keep) => {
            const next = merge(notes, shown!, x, keep, grid, drums, studio.nextId(stem), links)
            studio.editNotes(stem, next.notes, next.links)
            setPicked(null)
          }}
          onLeave={(x) => setCompact({ ...compact, left: [...compact.left, `${x.from}.${x.bars}`] })}
        />
      )}
      <StemRules studio={studio} stem={stem} open={rulesOpen} onOpen={setRulesOpen} onPreview={setPreview} />
      <Sheet studio={studio} stem={stem} scale={45} compact={compact.on} editor={editor} />
      <Dialog open={!!asking} onOpenChange={() => setAsking(null)} title={text.repeatTitle} description={asking ? text.repeatHint(asking.run.times, barsOf(asking.run, 0, asking.run.times)) : undefined}>
        {asking && (
          <>
            <Button size="lg" onClick={() => {
              setEverywhere([...everywhere, nameOf(asking.run)])
              commit(all(asking.run, asking.edit), asking.sound)
              setAsking(null)
            }}>{text.repeatAll(asking.run.times)}</Button>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="lg" variant="secondary" className="flex-1" onClick={() => {
                commit(asking.edit(which * pass(asking.run)), asking.sound)
                setAsking(null)
              }}>{text.repeatOne}</Button>
              <Choice label={text.repeatWhich} className="flex-1" value={String(which)} onChange={(value) => setWhich(Number(value))}
                options={Array.from({ length: asking.run.times }, (_, i) => ({ value: String(i), label: barsOf(asking.run, i, 1) }))} />
            </div>
            <Button size="lg" variant="ghost" onClick={() => setAsking(null)}>{text.cancel}</Button>
          </>
        )}
      </Dialog>
      <Dialog open={pedal !== undefined} onOpenChange={() => setPedal(undefined)} title={text.pedalTitle} description={text.pedalHint}>
        <BarRange studio={studio} bars={pedal ?? null} onChange={setPedal} />
        <div className="flex gap-2">
          <Button size="lg" onClick={addPedal}>{text.pedalAdd}</Button>
          <Button size="lg" variant="secondary" onClick={() => setPedal(undefined)}>{text.cancel}</Button>
        </div>
      </Dialog>
      {menu && (
        <DrumMenu
          key={`${menu.x},${menu.y}`}
          x={menu.x} y={menu.y} first={menu.first} current={hit?.p}
          reason={(p) => reason(hit ? { ...hit, p } : placed(menu.at, p), hit)}
          onChoose={(p) => {
            setMenu(null)
            if (!hit) add(menu.at, p)
            else if (p !== hit.p) setPitch(hit, p)
            else hear(hit)
          }}
          onRemove={hit && remove}
          techniques={hit && { marks: hit.marks ?? [], reason: markReason, onToggle: setMark }}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  )
}
