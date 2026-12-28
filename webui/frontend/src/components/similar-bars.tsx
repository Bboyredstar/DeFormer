import { useEffect, useRef, useState } from "react"
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { Link } from "@/lib/api"
import type { Similar } from "@/lib/repeats"
import { musicXml, pitchName, type Chord, type Clef } from "@/lib/score"
import { barTicks } from "@/lib/steps"
import type { Studio } from "@/lib/studio"
import { text } from "@/lib/text"
import { drawScreen } from "@/lib/verovio"

type Score = { chords: Chord[]; clef: Clef; fifths: number; links: Link[] }

/** A few bars, with the notes that the other version lacks in red. */
function Excerpt({ studio, score, from, bars, differs, title }: { studio: Studio; score: Score; from: number; bars: number; differs: number[]; title: string }) {
  const box = useRef<HTMLDivElement>(null)
  const { grid } = studio
  const { chords, clef, fifths, links } = score
  const drums = clef.sign === "percussion"
  useEffect(() => {
    let current = true
    const { xml } = musicXml(chords, grid, { title: "", part: "", clef, fifths, links, screen: true, only: { from, bars } })
    drawScreen(xml, box.current!.clientWidth, 40).then((svg) => {
      if (!current || !box.current) return
      box.current.innerHTML = svg
      for (const id of differs) box.current.querySelectorAll(`[id^="n${id}-"]`).forEach((e) => e.classList.add("low"))
    }, () => {})
    return () => {
      current = false
    }
  }, [chords, grid, clef, fifths, links, from, bars, differs])
  const extra = chords.flatMap((c) => c.notes.filter((n) => differs.includes(n.id)).map((n) => {
    const bar = Math.floor(c.at / barTicks(grid))
    const beat = Math.floor((c.at - bar * barTicks(grid)) / (grid.unit * 3)) + 1
    return `${drums ? text.drums[n.p] : pitchName(n.p, fifths)} (${text.barBeat(grid.label(bar), beat)})`
  }))
  return (
    <>
      <div ref={box} role="img" aria-label={title} className="score min-h-24 overflow-x-auto rounded-md bg-white p-2" />
      <p className="text-sm text-muted-foreground">{extra.length ? text.onlyHere(extra.slice(0, 5).join(", ") + (extra.length > 5 ? "…" : "")) : text.nothingExtra}</p>
    </>
  )
}

/** Neighbouring phrases that are nearly equal. Nothing changes until the user chooses a version. */
export function SimilarBars(props: { studio: Studio; score: Score; list: Similar[]; onKeep: (similar: Similar, keep: "first" | "second") => void; onLeave: (similar: Similar) => void }) {
  const { studio, score, list, onKeep, onLeave } = props
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const at = Math.min(index, list.length - 1)
  const similar = list[at]
  const { label } = studio.grid
  const versions = similar && (["first", "second"] as const).map((keep) => {
    const start = keep === "first" ? similar.from : similar.from + similar.before * similar.bars
    const count = keep === "first" ? similar.before : similar.after
    return { keep, start, title: text.bars(label(start), label(start + count * similar.bars - 1)) }
  })
  return (
    <section aria-label={text.similarTitle} className="mx-3 mb-3 rounded-lg bg-bar md:mx-4">
      <Button variant="ghost" className="h-10 w-full justify-start" aria-expanded={open} disabled={!list.length} onClick={() => setOpen(!open)}>
        {open ? <ChevronDownIcon /> : <ChevronRightIcon />} {text.similarTitle}
        <span className="font-normal text-muted-foreground" role="status">{text.similarCount(list.length)}</span>
      </Button>
      {open && versions && (
        <div className="grid gap-3 px-4 pt-1 pb-4">
          <p className="text-sm text-muted-foreground">{text.similarHint}</p>
          <div className="grid gap-4 md:grid-cols-2">
            {versions.map(({ keep, start, title }) => (
              <div key={keep} className="grid min-w-0 content-start gap-2">
                <h3 className="font-semibold first-letter:uppercase">{title}</h3>
                <Excerpt studio={studio} score={score} from={start} bars={similar.bars} differs={similar.differs[keep]} title={title} />
                <Button size="lg" className="justify-self-start" onClick={() => onKeep(similar, keep)}>{text.keepThis}</Button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="lg" onClick={() => onLeave(similar)}>{text.leave}</Button>
            <Button variant="secondary" size="lg" disabled={at === 0} onClick={() => setIndex(at - 1)}>{text.previous}</Button>
            <Button variant="secondary" size="lg" disabled={at === list.length - 1} onClick={() => setIndex(at + 1)}>{text.next}</Button>
            <span className="text-sm text-muted-foreground">{text.similarPlace(at + 1, list.length)}</span>
          </div>
        </div>
      )}
    </section>
  )
}
