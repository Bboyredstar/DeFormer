import { useEffect, useMemo, useRef, useState } from "react"

import { Spinner } from "@/components/ui/spinner"
import { drumAtStep, drumStep } from "@/lib/drums"
import { bottomStep, pitchName, chooseClef, findKey, musicXml, pitchAtStep, quantize, stepOfPitch } from "@/lib/score"
import { headAt, nearestBar, stepAtY, stepHeight, tickAtX, xAtTick, yAtStep, type Bar, type Head } from "@/lib/staff"
import { stemLabel } from "@/lib/stems"
import { barTicks, snapTick, tickAt, tickTime, tripletsIn } from "@/lib/steps"
import { findRuns, foldBar } from "@/lib/repeats"
import { useFrame, type Studio } from "@/lib/studio"
import { text } from "@/lib/text"
import { cn } from "@/lib/utils"
import { drawScreen } from "@/lib/verovio"

/** Everything needed to print or export the notes of one stem. */
export function makeScore(studio: Pick<Studio, "shown" | "grid" | "job">, stem: string, compact = false) {
  const notes = studio.shown[stem] ?? []
  const chords = quantize(notes, studio.grid, stem === "drums")
  const clef = chooseClef(stem, notes)
  const fifths = stem === "drums" ? 0 : findKey(notes)
  const runs = compact ? findRuns(chords, studio.grid.firstBar, studio.grid.lastBar, barTicks(studio.grid)) : []
  const { credit, name } = studio.job
  const line = credit && `${credit.artist}, ${credit.license}`
  return { chords, clef, fifths, runs, ...musicXml(chords, studio.grid, { title: name, part: stemLabel(stem), credit: line, clef, fifths, runs }) }
}

/** A place on the staff the user pointed at: position in ticks, pitch or drum, and the point in the window. */
export type Spot = { at: number; p: number; x: number; y: number }
export type Editor = {
  snap: number
  picked: number | null
  onNote: (id: number, spot: Spot) => void
  onEmpty: (spot: Spot) => void
  onMove: (id: number, at: number, p: number) => void
  /** Why the note cannot stand there, or null. */
  reason: (id: number, at: number, p: number) => string | null
}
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
  return [...box.querySelectorAll("g.note")].map((note) => {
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
  const [ghost, setGhost] = useState<Ghost | null>(null)
  const anchor = useRef<number | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const score = useMemo(() => makeScore(studio, stem, compact), [notes, grid, stem, name, credit, compact])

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

  const parts = (id: number) => [...(box.current?.querySelectorAll(`[id^="n${id}-"]`) ?? [])]
  useEffect(() => {
    if (!showLow) return
    for (const n of notes) if (n.low) parts(n.id).forEach((e) => e.classList.add("low"))
  }, [bars, notes, showLow])
  useEffect(() => {
    tint?.forEach((kind, id) => parts(id).forEach((e) => e.classList.add(kind)))
  }, [bars, tint])
  useEffect(() => {
    if (picked == null) return
    const elements = parts(picked)
    elements.forEach((e) => e.classList.add("picked"))
    return () => elements.forEach((e) => e.classList.remove("picked"))
  }, [bars, picked])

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
  const take = (e: React.PointerEvent, head: Head | null | undefined) => {
    const note = head && notes.find((n) => n.id === head.id)
    const chord = note && score.chords.find((c) => c.notes.includes(note))
    if (!chord) return
    const origin = box.current!.getBoundingClientRect()
    grab.current = { head, from: chord.at, p: note.p, startX: e.clientX - origin.left, startY: e.clientY - origin.top, x: e.clientX, y: e.clientY, far: e.pointerType === "mouse" ? 5 : 10, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const carry = (e: React.PointerEvent) => {
    const g = grab.current
    if (!g) return
    if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < g.far) return
    Object.assign(g, { moved: true, x: e.clientX, y: e.clientY })
    preview()
  }
  const letGo = (commit: boolean) => {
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
    const origin = box.current!.getBoundingClientRect()
    const x = e.clientX - origin.left
    const y = e.clientY - origin.top
    const near = bars.filter((b) => y >= b.top - 20 && y <= b.bottom + 20)
    const bar = near.find((b) => x >= b.left && x < b.right) ?? near.at(-1)
    if (editor) {
      const found = under(e)
      const note = found && notes.find((n) => n.id === found.id)
      if (note) return editor.onNote(note.id, { at: 0, p: note.p, x: e.clientX, y: e.clientY })
      if (!bar) return
      const at = within(snapTick(tickAtX(bar, x), editor.snap, triplets()), bars.indexOf(bar))
      editor.onEmpty({ at, p: pitchOn(stepAtY(bar, y)), x: e.clientX, y: e.clientY })
      return
    }
    if (!bar) return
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
            if (!bars.length || e.pointerType !== "mouse" || e.button !== 0) return
            if (editor) take(e, under(e))
            else if (onLoop && !selecting) hold(e, barUnder(e))
          }}
          {...(editor ? holding : { onPointerMove: pull, onPointerUp: release, onPointerCancel: drop })} />
        {/* A finger scrolls the page everywhere except on the selected note. */}
        {editor && handle && (
          <div data-handle aria-hidden className="absolute z-10 size-11 -translate-1/2 cursor-grab touch-none select-none hidden any-pointer-coarse:block" style={{ left: handle.x, top: handle.y }}
            onPointerDown={(e) => take(e, e.pointerType === "mouse" ? under(e) : handle)} onClick={click} {...holding} />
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
