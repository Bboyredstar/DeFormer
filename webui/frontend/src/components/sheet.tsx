import { useEffect, useMemo, useRef, useState } from "react"

import { Spinner } from "@/components/ui/spinner"
import { barSize, bottomStep, chooseClef, findKey, musicXml, pitchAtStep, quantize } from "@/lib/score"
import { stemLabel } from "@/lib/stems"
import { useFrame, type Studio } from "@/lib/studio"
import { text } from "@/lib/text"
import { drawScreen } from "@/lib/verovio"

/** Everything needed to print or export the notes of one stem. */
export function makeScore(studio: Studio, stem: string) {
  const notes = studio.shown[stem] ?? []
  const chords = quantize(notes, studio.grid, stem === "drums")
  const clef = chooseClef(stem, notes)
  const fifths = stem === "drums" ? 0 : findKey(notes)
  const { credit, name } = studio.job
  const line = credit && `${credit.artist}, ${credit.license}`
  return { chords, clef, fifths, ...musicXml(chords, studio.grid, { title: name, part: stemLabel(stem), credit: line, clef, fifths }) }
}

type Bar = { left: number; right: number; top: number; bottom: number; staffTop: number; staffBottom: number; stops: { at: number; x: number }[] }

/** The highlight starts just above the bar number, clear of the title. */
const bandTop = (b: Bar) => Math.max(b.top, b.staffTop - 44)

/** Reads back where the engraver put bars and notes, relative to the drawing. */
function measure(box: HTMLElement, marks: { id: string; at: number }[], first: number, size: number): Bar[] {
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
    const bar = first + i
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

export function Sheet(props: {
  studio: Studio
  stem: string
  scale: number
  picked?: number | null
  onPick?: (id: number | null) => void
  /** Set while adding notes: receives the sixteenth and the pitch under the pointer. */
  onAdd?: (at: number, pitch: number) => void
  showLow?: boolean
  /** Shows the loop and lets the user choose it: drag with a mouse, or tap two bars while `selecting`. */
  onLoop?: (from: number, to: number) => void
  selecting?: boolean
  onAnchor?: (chosen: boolean) => void
}) {
  const { studio, stem, scale, picked, showLow, onLoop, selecting, onAnchor } = props
  const { grid, player, loop } = studio
  const notes = studio.shown[stem]
  const { credit, name } = studio.job
  const frame = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const row = useRef(-1)
  const lit = useRef<{ ids: string; elements: Element[] }>({ ids: "", elements: [] })
  const [width, setWidth] = useState(0)
  const [bars, setBars] = useState<Bar[]>([])
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState<{ from: number; to: number } | null>(null)
  const drag = useRef<{ fixed: number; x: number; y: number; moved: boolean } | null>(null)
  const dragged = useRef(false)
  const anchor = useRef<number | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const score = useMemo(() => makeScore(studio, stem), [notes, grid, stem, name, credit])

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
        setBars(measure(box.current, score.marks, grid.firstBar, barSize(grid)))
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
    if (picked == null) return
    const elements = parts(picked)
    elements.forEach((e) => e.classList.add("picked"))
    return () => elements.forEach((e) => e.classList.remove("picked"))
  }, [bars, picked])

  useFrame(() => {
    if (!head.current || !bars.length) return
    const at = grid.beatAt(player.time) * grid.unit
    const size = barSize(grid)
    const bar = bars[Math.min(bars.length - 1, Math.max(0, Math.floor(at / size) - grid.firstBar))]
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
    const chord = player.playing ? score.chords.findLast((c) => c.at <= at + 0.05) : undefined
    const now = chord && at < chord.at + chord.length ? chord.notes : []
    const ids = now.map((n) => n.id).join()
    if (ids !== lit.current.ids) {
      lit.current.elements.forEach((e) => e.classList.remove("now"))
      const elements = now.flatMap((n) => parts(n.id))
      elements.forEach((e) => e.classList.add("now"))
      lit.current = { ids, elements }
    }
  })

  useEffect(() => {
    if (!selecting) anchor.current = null
  }, [selecting])

  /** The bar under the pointer, or the nearest one on that line. */
  const barUnder = (e: React.MouseEvent) => {
    const origin = box.current!.getBoundingClientRect()
    const [x, y] = [e.clientX - origin.left, e.clientY - origin.top]
    const away = (v: number, a: number, b: number) => Math.max(0, a - v, v - b)
    let best = { index: 0, distance: Infinity }
    bars.forEach((b, index) => {
      const distance = away(y, b.top, b.bottom) * 1000 + away(x, b.left, b.right)
      if (distance < best.distance) best = { index, distance }
    })
    return grid.firstBar + best.index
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
    if (props.onAdd) {
      if (!bar) return
      const i = Math.max(0, Math.min(bar.stops.length - 2, bar.stops.findLastIndex((s) => s.x <= x)))
      const [a, b] = [bar.stops[i], bar.stops[i + 1]]
      const at = a.at + Math.max(0, Math.min(0.999, (x - a.x) / (b.x - a.x))) * (b.at - a.at)
      const gap = (bar.staffBottom - bar.staffTop) / 8
      props.onAdd(at, pitchAtStep(bottomStep(score.clef) + Math.round((bar.staffBottom - y) / gap), score.fifths))
      return
    }
    if (props.onPick) {
      let best = { id: null as number | null, distance: 18 }
      box.current!.querySelectorAll("g.note").forEach((note) => {
        const r = (note.querySelector(".notehead") ?? note).getBoundingClientRect()
        const distance = Math.hypot(r.left + r.width / 2 - e.clientX, r.top + r.height / 2 - e.clientY)
        if (distance < best.distance) best = { id: Number(/^n(\d+)-/.exec(note.id)?.[1]), distance }
      })
      props.onPick(best.id)
      return
    }
    if (!bar) return
    const i = Math.max(0, Math.min(bar.stops.length - 2, bar.stops.findLastIndex((s) => s.x <= x)))
    player.seek(grid.timeAt(bar.stops[i].at / grid.unit))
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
        <div ref={box} className={props.onAdd ? "score relative cursor-crosshair" : "score relative"} role="img" aria-label={text.sheetFor(stemLabel(stem))} onClick={click}
          onPointerDown={(e) => { if (onLoop && !selecting && bars.length && e.pointerType === "mouse" && e.button === 0) hold(e, barUnder(e)) }}
          onPointerMove={pull} onPointerUp={release} onPointerCancel={drop} />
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
