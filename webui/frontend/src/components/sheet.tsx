import { useEffect, useMemo, useRef, useState } from "react"

import { Spinner } from "@/components/ui/spinner"
import { drumAtStep, drumStep } from "@/lib/drums"
import { bottomStep, pitchName, chooseClef, findKey, musicXml, pitchAtStep, quantize, stepOfPitch, type Rest } from "@/lib/score"
import { headAt, nearestBar, stepAtY, stepHeight, tickAtX, xAtTick, yAtStep, type Bar, type Head } from "@/lib/staff"
import { stemLabel } from "@/lib/stems"
import { barTicks, lengthName, snapTick, tickAt, tickTime, tripletsIn } from "@/lib/steps"
import { findRuns, foldBar } from "@/lib/repeats"
import { useFrame, type Studio } from "@/lib/studio"
import { text } from "@/lib/text"
import { cn } from "@/lib/utils"
import { drawScreen } from "@/lib/verovio"

/** Everything needed to print or export the notes of one stem. */
export function makeScore(studio: Pick<Studio, "shown" | "grid" | "job" | "docs">, stem: string, compact = false, screen = false) {
  const notes = studio.shown[stem] ?? []
  const chords = quantize(notes, studio.grid, stem === "drums")
  const clef = chooseClef(stem, notes)
  const fifths = stem === "drums" ? 0 : findKey(notes)
  const links = studio.docs[stem]?.links ?? []
  const runs = compact ? findRuns(chords, studio.grid.firstBar, studio.grid.lastBar, barTicks(studio.grid), links) : []
  const { credit, name } = studio.job
  const line = credit && `${credit.artist}, ${credit.license}`
  return { chords, clef, fifths, runs, links, ...musicXml(chords, studio.grid, { title: name, part: stemLabel(stem), credit: line, clef, fifths, runs, links, screen }) }
}

/** A place on the staff the user pointed at: position in ticks, pitch or drum, and the point in the window. */
export type Spot = { at: number; p: number; x: number; y: number }
export type Editor = {
  snap: number
  picked: number | null
  /** The second note of a pair, and the rest the user chose, by its id in the drawing. */
  also: number | null
  rest: string | null
  /** A short click also moves the playhead. extend: Shift was held, to choose a second note. */
  onNote: (id: number, extend: boolean) => void
  onRest?: (rest: Rest) => void
  /** Set where notes have a length: the user pulled the end of the chosen note. */
  onLength?: (length: number) => void
  onEmpty: () => void
  /** The user pressed and held: an empty place, or a note where onHoldNote is set. */
  onHold: (spot: Spot) => void
  onHoldNote?: (id: number, spot: Pick<Spot, "x" | "y">) => void
  onMove: (id: number, at: number, p: number) => void
  /** Why the note cannot stand there, or null. */
  reason: (id: number, at: number, p: number) => string | null
}
const HOLD = 450 // ms until a press counts as held
type Grab = {
  head: Head
  from: number // where the note starts, in ticks
  p: number
  startX: number
  startY: number
  x: number // the pointer now
  y: number
  far: number // how far the pointer has to go before the note moves
  moved: boolean
}
type Ghost = { x: number; y: number; size: number; at: number; p: number; reason: string | null; ledgers: number[] }

/** The highlight starts just above the bar number, clear of the title. */
const bandTop = (b: Bar) => Math.max(b.top, b.staffTop - 44)

/** Reads back where the engraver put bars and notes, relative to the drawing. */
function measure(box: HTMLElement, marks: { id: string; at: number }[], printed: number[], size: number): Bar[] {
  const origin = box.getBoundingClientRect()
  const stops = new Map<number, { at: number; x: number }[]>()
  for (const { id, at } of marks) {
    const element = box.querySelector(`[id="${id}"]`)
    if (!element) continue
    const bar = Math.floor(at / size)
    const list = stops.get(bar) ?? []
    if (!element.classList.contains("mRest")) {
      const r = (element.querySelector(".notehead") ?? element).getBoundingClientRect()
      list.push({ at, x: r.left + r.width / 2 - origin.left })
    }
    stops.set(bar, list)
  }
  return [...box.querySelectorAll("g.measure")].map((element, i) => {
    const lines = [...element.querySelectorAll("g.staff > path")].slice(0, 5).map((p) => p.getBoundingClientRect())
    const system = element.closest("g.system")!.getBoundingClientRect()
    const [top, bottom] = [lines[0], lines[4]]
    const bar = printed[i]
    const list = stops.get(bar) ?? []
    const left = top.left - origin.left
    const right = top.right - origin.left
    if (!list.length || list[0].at > bar * size) list.unshift({ at: bar * size, x: left + 12 })
    list.push({ at: (bar + 1) * size, x: right })
    return {
      left, right, stops: list,
      top: Math.min(system.top, top.top - 24) - origin.top,
      bottom: Math.max(system.bottom, bottom.bottom + 24) - origin.top,
      staffTop: top.top + top.height / 2 - origin.top,
      staffBottom: bottom.top + bottom.height / 2 - origin.top,
    }
  })
}

function findHeads(box: HTMLElement): Head[] {
  const origin = box.getBoundingClientRect()
  return [...box.querySelectorAll('g.note[id^="n"]')].map((note) => {
    const [, id, offset] = /^n(\d+)-(\d+)/.exec(note.id)!
    const r = (note.querySelector(".notehead") ?? note).getBoundingClientRect()
    return { id: Number(id), offset: Number(offset), x: r.left + r.width / 2 - origin.left, y: r.top + r.height / 2 - origin.top }
  })
}

export function Sheet(props: {
  studio: Studio
  stem: string
  scale: number
  /** Prints exact repeats once. */
  compact?: boolean
  /** Colours notes by their id: added, changed or removed. */
  tint?: Map<number, string>
  /** Set where the notes can be changed. */
  editor?: Editor
  /** Shows the loop and lets the user choose it: drag with a mouse, or tap two bars while `selecting`. */
  onLoop?: (from: number, to: number) => void
  selecting?: boolean
  onAnchor?: (chosen: boolean) => void
}) {
  const { studio, stem, scale, compact = false, tint, editor, onLoop, selecting, onAnchor } = props
  const picked = editor?.picked ?? null
  const also = editor?.also ?? null
  const rest = editor?.rest ?? null
  const showLow = !!editor
  const { grid, player, loop } = studio
  const notes = studio.shown[stem]
  const { credit, name } = studio.job
  const frame = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const row = useRef(-1)
  const lit = useRef<{ ids: string; elements: Element[] }>({ ids: "", elements: [] })
  const [width, setWidth] = useState(0)
  const [{ bars, heads }, setLaid] = useState<{ bars: Bar[]; heads: Head[] }>({ bars: [], heads: [] })
  const handle = heads.find((h) => h.id === picked)
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState<{ from: number; to: number } | null>(null)
  const drag = useRef<{ fixed: number; x: number; y: number; moved: boolean } | null>(null)
  const dragged = useRef(false)
  const grab = useRef<Grab | null>(null)
  const held = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number; far: number } | null>(null)
  const [ghost, setGhost] = useState<Ghost | null>(null)
  const anchor = useRef<number | null>(null)
  const [stretch, setStretch] = useState<number | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const score = useMemo(() => makeScore(studio, stem, compact, true), [notes, studio.docs[stem]?.links, grid, stem, name, credit, compact])

  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    watch.observe(frame.current!)
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    if (!width) return
    let current = true
    drawScreen(score.xml, width, scale).then(
      (svg) => {
        if (!current || !box.current) return
        box.current.innerHTML = svg
        lit.current = { ids: "", elements: [] }
        setLaid({ bars: measure(box.current, score.marks, score.printed, barTicks(grid)), heads: findHeads(box.current) })
        setFailed(false)
      },
      () => current && setFailed(true)
    )
    return () => {
      current = false
    }
  }, [score, width, scale, grid])

  const parts = (id: number) => [...(box.current?.querySelectorAll(`[id^="n${id}-"],[id^="g${id}-"]`) ?? [])]
  useEffect(() => {
    if (!showLow) return
    for (const n of notes) if (n.low) parts(n.id).forEach((e) => e.classList.add("low"))
  }, [bars, notes, showLow])
  useEffect(() => {
    tint?.forEach((kind, id) => parts(id).forEach((e) => e.classList.add(kind)))
  }, [bars, tint])
  useEffect(() => {
    if (picked == null) return
    const elements = [...parts(picked), ...(also == null ? [] : parts(also))]
    elements.forEach((e) => e.classList.add("picked"))
    return () => elements.forEach((e) => e.classList.remove("picked"))
  }, [bars, picked, also])
  useEffect(() => {
    const element = rest && box.current?.querySelector(`[id="${rest}"]`)
    if (!element) return
    element.classList.add("picked")
    return () => element.classList.remove("picked")
  }, [bars, rest])

  useEffect(() => {
    if (!selecting) anchor.current = null
  }, [selecting])

  /** The bar under the pointer, or the nearest one on that line. */
  const barUnder = (e: React.MouseEvent) => {
    const origin = box.current!.getBoundingClientRect()
    const [x, y] = [e.clientX - origin.left, e.clientY - origin.top]
    return score.printed[nearestBar(bars, x, y)]
  }
  const range = (a: number, b: number) => ({ from: Math.min(a, b), to: Math.max(a, b) })
  const hold = (e: React.PointerEvent, fixed: number, moved = false) => {
    drag.current = { fixed, x: e.clientX, y: e.clientY, moved }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const pull = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8)) return
    d.moved = true
    setDraft(range(d.fixed, barUnder(e)))
  }
  const release = (e: React.PointerEvent) => {
    const d = drag.current
    drag.current = null
    setDraft(null)
    if (!d?.moved || !onLoop) return
    dragged.current = true // the click that follows is not a tap
    setTimeout(() => (dragged.current = false))
    const { from, to } = range(d.fixed, barUnder(e))
    onLoop(from, to)
  }
  const drop = () => {
    drag.current = null
    setDraft(null)
  }

  const bottom = bottomStep(score.clef)
  const drums = stem === "drums"
  const lineOf = (p: number) => (drums ? drumStep(p) : stepOfPitch(p, score.fifths)) - bottom
  const pitchOn = (line: number) => (drums ? drumAtStep(bottom + line) : Math.min(108, Math.max(21, pitchAtStep(bottom + line, score.fifths))))
  const triplets = () => tripletsIn(notes, grid)
  const within = (at: number, bar: number) => Math.max(score.printed[bar] * barTicks(grid), Math.min((score.printed[bar] + 1) * barTicks(grid) - Math.min(editor!.snap, 4), at))
  /** The notehead under the pointer; a finger may miss by more than a mouse. */
  const under = (e: React.MouseEvent) => {
    const origin = box.current!.getBoundingClientRect()
    const touch = (e.nativeEvent as PointerEvent).pointerType !== "mouse"
    const step = stepHeight(bars[0])
    return headAt(heads, e.clientX - origin.left, e.clientY - origin.top, touch ? { across: 16, up: 14 } : { across: step * 2, up: step * 1.4 })
  }

  /** The rest under the pointer, with some room around it for a finger. */
  const restUnder = (e: React.MouseEvent) => {
    const room = (e.nativeEvent as PointerEvent).pointerType === "mouse" ? 4 : 14
    return score.rests.find(({ id }) => {
      const r = box.current!.querySelector(`[id="${id}"]`)?.getBoundingClientRect()
      return r && e.clientX > r.left - room && e.clientX < r.right + room && e.clientY > r.top - room && e.clientY < r.bottom + room
    })
  }

  /** The end of the chosen note, which can be pulled. */
  const long = editor?.onLength ? score.chords.find((c) => c.notes.some((n) => n.id === picked)) : undefined
  const barIndex = (tick: number) => score.printed.indexOf(Math.floor(tick / barTicks(grid)))
  const next = long && score.chords[score.chords.indexOf(long) + 1]
  const lasts = long ? (stretch ?? long.length) : 0
  const endBar = long && bars[barIndex(long.at + lasts - 1)]
  // The grip stands below the staff and below every head near it, so it never covers a note.
  const gripX = endBar ? Math.min(width - 10, xAtTick(endBar, long.at + lasts)) : 0
  const gripY = endBar ? Math.max(endBar.staffBottom, ...heads.filter((h) => Math.abs(h.x - gripX) < 30 && h.y > endBar.staffTop && h.y < endBar.bottom).map((h) => h.y)) + 8 : 0
  const pullEnd = (e: React.PointerEvent) => {
    if (stretch === null || !long) return
    const origin = box.current!.getBoundingClientRect()
    const index = Math.max(barIndex(long.at), nearestBar(bars, e.clientX - origin.left, e.clientY - origin.top))
    const at = snapTick(score.printed[index] * barTicks(grid) + tickAtX(bars[index], e.clientX - origin.left) - bars[index].stops[0].at, editor!.snap, triplets())
    const most = (next?.at ?? (grid.lastBar + 1) * barTicks(grid)) - long.at
    setStretch(Math.min(most, Math.max(Math.min(editor!.snap, long.length), at - long.at)))
  }

  /** Where the dragged note would land. */
  const target = () => {
    const { head, from, p, startX, startY, x, y } = grab.current!
    const origin = box.current!.getBoundingClientRect()
    // The note keeps its distance to the pointer. The start was stored relative to the drawing, which may have scrolled since.
    const left = head.x + (x - origin.left) - startX
    const top = head.y + (y - origin.top) - startY
    const index = nearestBar(bars, left, top)
    const bar = bars[index]
    const home = nearestBar(bars, head.x, head.y)
    const line = stepAtY(bar, top)
    const keepPitch = line === lineOf(p)
    const keepTime = index === home && Math.abs(left - head.x) < 6
    const at = keepTime ? from : Math.max(grid.firstBar * barTicks(grid), within(snapTick(tickAtX(bar, left), editor!.snap, triplets()), index) - head.offset)
    return { index, at, p: keepPitch ? p : pitchOn(line) }
  }
  const preview = () => {
    const { head, from, p: before } = grab.current!
    const { index, at, p } = target()
    const bar = bars[index]
    const line = lineOf(p)
    const ledgers: number[] = []
    for (let l = -2; l >= line; l -= 2) ledgers.push(yAtStep(bar, l))
    for (let l = 10; l <= line; l += 2) ledgers.push(yAtStep(bar, l))
    const changed = at !== from || p !== before
    setGhost({ x: at === from ? head.x : xAtTick(bar, at + head.offset), y: yAtStep(bar, line), size: stepHeight(bar), at, p, ledgers, reason: changed ? editor!.reason(head.id, at, p) : null })
  }
  /** The step and the pitch or drum at a point of the window, and the bar it is in. */
  const placeAt = (clientX: number, clientY: number) => {
    const origin = box.current!.getBoundingClientRect()
    const [x, y] = [clientX - origin.left, clientY - origin.top]
    const near = bars.filter((b) => y >= b.top - 20 && y <= b.bottom + 20)
    const bar = near.find((b) => x >= b.left && x < b.right) ?? near.at(-1)
    return bar && { bar, x, y }
  }
  const stopHold = () => {
    if (held.current) clearTimeout(held.current.timer)
    held.current = null
  }
  useEffect(() => stopHold, [])
  /** What a long press does here. The press itself still is a click or the start of a drag until then. */
  const press = (e: React.PointerEvent, head: Head | null | undefined) => {
    stopHold()
    const { clientX: x, clientY: y } = e
    const place = placeAt(x, y)
    if (head ? !editor!.onHoldNote : !place) return
    e.currentTarget.setPointerCapture(e.pointerId) // so that letting go is noticed here, also when a menu has opened
    const timer = setTimeout(() => {
      held.current = null
      grab.current = null
      dragged.current = true // the click that follows is not a tap
      if (head) return editor!.onHoldNote!(head.id, { x, y })
      const at = within(snapTick(tickAtX(place!.bar, place!.x), editor!.snap, triplets()), bars.indexOf(place!.bar))
      editor!.onHold({ at, p: pitchOn(stepAtY(place!.bar, place!.y)), x, y })
    }, HOLD)
    held.current = { timer, x, y, far: e.pointerType === "mouse" ? 5 : 10 }
  }
  const take = (e: React.PointerEvent, head: Head | null | undefined) => {
    const note = head && notes.find((n) => n.id === head.id)
    const chord = note && score.chords.find((c) => c.notes.includes(note))
    if (!chord) return
    const origin = box.current!.getBoundingClientRect()
    grab.current = { head, from: chord.at, p: note.p, startX: e.clientX - origin.left, startY: e.clientY - origin.top, x: e.clientX, y: e.clientY, far: e.pointerType === "mouse" ? 5 : 10, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const carry = (e: React.PointerEvent) => {
    const h = held.current
    if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) >= h.far) stopHold()
    const g = grab.current
    if (!g) return
    if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < g.far) return
    Object.assign(g, { moved: true, x: e.clientX, y: e.clientY })
    preview()
  }
  const letGo = (commit: boolean) => {
    stopHold()
    const g = grab.current
    if (g?.moved) {
      dragged.current = true // the click that follows is not a tap
      if (commit) {
        const { at, p } = target()
        if ((at !== g.from || p !== g.p) && !editor!.reason(g.head.id, at, p)) editor!.onMove(g.head.id, at, p)
      }
    }
    grab.current = null
    setGhost(null)
  }
  const settleClick = () => setTimeout(() => (dragged.current = false))
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !grab.current?.moved) return
      e.preventDefault()
      e.stopImmediatePropagation()
      letGo(false)
    }
    window.addEventListener("keydown", key, true)
    return () => window.removeEventListener("keydown", key, true)
  })
  const holding = {
    onPointerMove: carry,
    onPointerUp: () => { letGo(true); settleClick() },
    onPointerCancel: () => { letGo(false); settleClick() },
  }

  useFrame(() => {
    if (!head.current || !bars.length) return
    if (grab.current?.moved) {
      // Near the top or bottom edge the page scrolls along with the dragged note.
      const { y } = grab.current
      const by = y < 110 ? (y - 110) / 6 : y > window.innerHeight - 90 ? (y - window.innerHeight + 90) / 6 : 0
      if (by) {
        window.scrollBy(0, Math.max(-14, Math.min(14, by)))
        preview()
      }
    }
    const size = barTicks(grid)
    const time = tickAt(grid, player.time)
    const real = Math.min(grid.lastBar, Math.max(grid.firstBar, Math.floor(time / size)))
    // While a repeat plays, the playhead goes over its printed bars again.
    const here = foldBar(score.runs, real)
    const at = time + (here - real) * size
    const bar = bars[score.printed.indexOf(here)] ?? bars[0]
    let i = bar.stops.findLastIndex((s) => s.at <= at)
    i = Math.min(Math.max(0, i), bar.stops.length - 2)
    const [a, b] = [bar.stops[i], bar.stops[i + 1]]
    const x = a.x + (b.x - a.x) * Math.min(1, Math.max(0, (at - a.at) / (b.at - a.at)))
    head.current.style.transform = `translate(${x}px, ${bar.top}px)`
    head.current.style.height = `${bar.bottom - bar.top}px`
    // Follow the music while it plays, and find it again whenever playback starts.
    if (!player.playing) row.current = -1
    else if (row.current !== bar.top) {
      row.current = bar.top
      head.current.scrollIntoView({ block: "nearest", inline: "nearest" })
    }
    const chord = player.playing ? score.chords.findLast((c) => c.at <= at + 0.15) : undefined
    const now = chord && at < chord.at + chord.length ? chord.notes : []
    const ids = now.map((n) => n.id).join()
    if (ids !== lit.current.ids) {
      lit.current.elements.forEach((e) => e.classList.remove("now"))
      const elements = now.flatMap((n) => parts(n.id))
      elements.forEach((e) => e.classList.add("now"))
      lit.current = { ids, elements }
    }
  })

  const click = (e: React.MouseEvent) => {
    if (dragged.current || !bars.length) return
    if (selecting && onLoop) {
      const bar = barUnder(e)
      if (anchor.current === null) {
        anchor.current = bar
        setDraft({ from: bar, to: bar })
        onAnchor?.(true)
      } else {
        const { from, to } = range(anchor.current, bar)
        anchor.current = null
        setDraft(null)
        onAnchor?.(false)
        onLoop(from, to)
      }
      return
    }
    const place = placeAt(e.clientX, e.clientY)
    if (editor) {
      const found = under(e)
      const note = found && notes.find((n) => n.id === found.id)
      if (note) {
        if (!e.shiftKey) player.seek(note.on)
        return editor.onNote(note.id, e.shiftKey)
      }
      if (!place) return
      player.seek(tickTime(grid, tickAtX(place.bar, place.x)))
      const pause = editor.onRest && restUnder(e)
      if (pause) editor.onRest!(pause)
      else editor.onEmpty()
      return
    }
    if (!place) return
    const { bar, x } = place
    const i = Math.max(0, Math.min(bar.stops.length - 2, bar.stops.findLastIndex((s) => s.x <= x)))
    player.seek(tickTime(grid, bar.stops[i].at))
  }

  const placeName = (at: number) => {
    const bar = Math.floor(at / barTicks(grid))
    const beat = (at - bar * barTicks(grid)) / (grid.unit * 3)
    return text.barBeat(grid.label(bar), Math.floor(beat) + 1)
  }
  const section = draft ?? (onLoop && loop.on ? { from: loop.from, to: loop.to } : null)
  const marked = section ? bars.slice(Math.max(0, section.from - grid.firstBar), section.to - grid.firstBar + 1) : []
  return (
    <div className="mx-auto mb-6 w-full max-w-[1180px] bg-white px-2 pt-5 pb-7 text-[#17181b] shadow-2xl md:w-[calc(100%-2rem)] md:rounded-sm md:px-5">
      <h2 className="text-center text-xl leading-tight font-semibold md:text-2xl">{name}</h2>
      <p className="mt-1 mb-3 text-center text-sm text-[#565a62]">
        {stemLabel(stem)}
        {stem === "drums" && ` (${text.experimental.toLowerCase()})`}
        {credit && `, ${text.by(credit.artist)}, ${credit.license}`}
      </p>
      <div ref={frame} className="relative min-h-40">
        {marked.map((b, i) => (
          <div key={i} data-loop className="absolute bg-[#fff0b8]" style={{ left: b.left, width: b.right - b.left, top: bandTop(b), height: b.bottom - bandTop(b) }} />
        ))}
        <div ref={box} className={cn("score relative", editor && "editable")} role="img" aria-label={text.sheetFor(stemLabel(stem))} onClick={click}
          onPointerDown={(e) => { 
            if (!bars.length || e.button !== 0) return
            const found = editor && under(e)
            if (editor && !selecting) press(e, found)
            if (e.pointerType !== "mouse") return
            if (editor) take(e, found)
            else if (onLoop && !selecting) hold(e, barUnder(e))
          }}
          onContextMenu={(e) => { if (editor && (held.current || dragged.current)) e.preventDefault() }} // a finger that is held down
          {...(editor ? holding : { onPointerMove: pull, onPointerUp: release, onPointerCancel: drop })} />
        {/* A finger scrolls the page everywhere except on the selected note. */}
        {editor && handle && (
          <div data-handle aria-hidden className="absolute z-10 size-11 -translate-1/2 cursor-grab touch-none select-none hidden any-pointer-coarse:block" style={{ left: handle.x, top: handle.y }}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              const found = e.pointerType === "mouse" ? under(e) : handle
              press(e, found)
              take(e, found)
            }}
            onContextMenu={(e) => e.preventDefault()} onClick={click} {...holding} />
        )}
        {long && endBar && !ghost && (
          <div data-length aria-hidden className="absolute z-10 flex h-11 w-11 -translate-x-1/2 cursor-ew-resize touch-none items-start justify-center pt-1 select-none"
            style={{ left: gripX, top: gripY }}
            onPointerDown={(e) => { setStretch(long.length); e.currentTarget.setPointerCapture(e.pointerId) }}
            onPointerMove={pullEnd}
            onPointerUp={() => { if (stretch && stretch !== long.length) editor!.onLength!(stretch); setStretch(null) }}
            onPointerCancel={() => setStretch(null)}>
            <i className="h-4 w-2.5 rounded-sm bg-[#1f5fd0]" />
            {stretch !== null && <span className="absolute top-6 rounded bg-[#1f5fd0] px-2 py-1 text-xs font-semibold whitespace-nowrap text-white">{lengthName(stretch, text.lengths)}</span>}
          </div>
        )}
        {ghost && (
          <div data-ghost className="pointer-events-none absolute z-20" style={{ left: ghost.x, top: ghost.y, color: ghost.reason ? "#c42a1c" : "#1f5fd0" }}>
            {ghost.ledgers.map((y) => <i key={y} className="absolute h-px -translate-x-1/2 bg-current" style={{ top: y - ghost.y, width: ghost.size * 4.4 }} />)}
            <i className="absolute -translate-1/2 -rotate-20 rounded-[50%] bg-current opacity-75" style={{ width: ghost.size * 2.7, height: ghost.size * 2 }} />
            <span className="absolute bottom-4 left-3 rounded bg-current px-2 py-1 text-xs font-semibold whitespace-nowrap">
              <span className="text-white">{ghost.reason ?? `${drums ? text.drums[ghost.p] : pitchName(ghost.p, score.fifths)}, ${placeName(ghost.at)}`}</span>
            </span>
          </div>
        )}
        {onLoop && !selecting && marked.length > 0 &&
          [{ b: marked[0], x: marked[0].left, fixed: section!.to, edge: "from" }, { b: marked.at(-1)!, x: marked.at(-1)!.right, fixed: section!.from, edge: "to" }].map(({ b, x, fixed, edge }) => (
            <div key={edge} data-edge={edge} aria-hidden className="absolute z-10 flex w-6 -translate-x-1/2 cursor-ew-resize touch-none justify-center select-none" style={{ left: Math.min(Math.max(12, x), width - 12), top: b.staffTop - 8, height: b.staffBottom - b.staffTop + 28 }}
              onPointerDown={(e) => hold(e, fixed, true)} onPointerMove={pull} onPointerUp={release} onPointerCancel={drop}>
              <div className="h-full w-1.5 rounded-full bg-[#c99700]" />
            </div>
          ))}
        <div ref={head} className="pointer-events-none absolute top-0 left-0 w-[3px] scroll-my-24 rounded-full bg-[#e0a800]/80" hidden={!bars.length} />
        {!bars.length && (
          <p className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-[#565a62]">
            {failed ? text.generateFailed : <><Spinner /> {text.drawing}</>}
          </p>
        )}
      </div>
    </div>
  )
}
