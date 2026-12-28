import { useState } from "react"
import { createPortal } from "react-dom"

import { Check, Choice } from "@/components/controls"
import { report } from "@/lib/report"
import { makeScore } from "@/components/sheet"
import { isCompact } from "@/lib/compact"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { downloadUrl } from "@/lib/api"
import { save } from "@/lib/format"
import { renderSong } from "@/lib/render"
import { perform } from "@/lib/marks"
import { midi } from "@/lib/score"
import { stemLabel } from "@/lib/stems"
import type { Studio } from "@/lib/studio"
import { text } from "@/lib/text"
import { drawPages } from "@/lib/verovio"

const PROGRAMS: Record<string, number> = { bass: 33, vocals: 52, piano: 0, ac_guitar: 25, e_guitar: 27, wind: 73, pitched_perc: 11, keys: 4, sitar: 104, strings: 48 }

export function ExportDialog({ studio, open, onOpenChange }: { studio: Studio; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { job, song, settings, grid } = studio
  const [what, setWhat] = useState("mix")
  const [metronome, setMetronome] = useState(false)
  /** Follows the Notes view until the user decides here. */
  const [chosenCompact, setChosenCompact] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [pages, setPages] = useState<{ stem: string; svg: string[] }>()
  const stems = song.stems.map((s) => s.name).filter((name) => studio.shown[name]?.length)
  const options = [
    { value: "mix", label: text.exportMix },
    { value: "stems", label: text.exportStems },
    ...(grid.known ? [{ value: "click", label: text.exportClick }] : []),
    ...stems.flatMap((s) => [
      { value: `pdf:${s}`, label: text.exportPdf(stemLabel(s)) },
      { value: `midi:${s}`, label: text.exportMidi(stemLabel(s)) },
      { value: `xml:${s}`, label: text.exportXml(stemLabel(s)) },
    ]),
  ]
  const chosen = options.some((o) => o.value === what) ? what : "mix"

  const [kind, stem] = chosen.split(":")
  const compact = chosenCompact ?? isCompact(job.id, stem)

  const run = async () => {
    const base = stem ? `${job.name} - ${stemLabel(stem)}` : job.name
    if (kind === "stems") {
      const link = document.createElement("a")
      link.href = downloadUrl(job.id, "all")
      link.click()
    } else if (kind === "mix") save(await renderSong(song, settings, { mix: true, metronome }), `${base} - mix${metronome ? " with metronome" : ""}.wav`)
    else if (kind === "click") save(await renderSong(song, settings, { mix: false, metronome: true }), `${base} - metronome.wav`)
    else if (kind === "midi") save(midi(perform(studio.shown[stem], studio.docs[stem]?.links ?? [], grid, stem), grid, stemLabel(stem), stem === "drums" ? "drums" : (PROGRAMS[stem] ?? 0)), `${base}.mid`)
    else if (kind === "xml") save(new Blob([makeScore(studio, stem, compact).xml], { type: "application/vnd.recordare.musicxml+xml" }), `${base}.musicxml`)
    else {
      setPages({ stem, svg: await drawPages(makeScore(studio, stem, compact, true).xml) })
      onOpenChange(false)
      const title = document.title
      document.title = base
      await new Promise((r) => setTimeout(r, 300))
      window.print()
      document.title = title
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange} title={text.exportTitle}>
        <div className="grid gap-1.5">
          <label htmlFor="what" className="text-sm font-medium">{text.exportWhat}</label>
          <Choice id="what" label={text.exportWhat} className="w-full" value={chosen} options={options} onChange={(value) => { setWhat(value); setChosenCompact(null) }} />
        </div>
        {chosen === "mix" && grid.known && <Check checked={metronome} onChange={setMetronome}>{text.includeMetronome}</Check>}
        {(kind === "pdf" || kind === "xml") && <Check checked={compact} onChange={setChosenCompact}>{text.compactExport}</Check>}
        {chosen.startsWith("pdf") && <p className="text-sm">{text.pdfHint}</p>}
        <p className="text-sm text-muted-foreground">
          {text.exportRights} {job.credit && text.exportCredit(job.credit.artist, job.credit.license)}
        </p>
        <div className="flex gap-2">
          <Button
            size="lg"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              run().catch(report(text.exportFailed)).finally(() => { setBusy(false); setChosenCompact(null) })
            }}
          >
            {busy && <Spinner />} {busy ? text.preparing : text.download}
          </Button>
          <Button variant="secondary" size="lg" onClick={() => onOpenChange(false)}>{text.close}</Button>
        </div>
      </Dialog>
      {pages &&
        createPortal(
          <div id="print">
            <h1>{job.name}</h1>
            <p>
              {stemLabel(pages.stem)}
              {job.credit && `. ${job.credit.artist}, ${job.credit.license}`}
            </p>
            <div dangerouslySetInnerHTML={{ __html: pages.svg.join("") }} />
          </div>,
          document.body
        )}
    </>
  )
}
