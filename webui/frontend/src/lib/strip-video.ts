import { api } from "@/lib/api"
import { drawStrip } from "@/lib/engraving"
import { musicXml, quantize } from "@/lib/score"
import { barTicks } from "@/lib/steps"
import { cursorPath, SHAPES, stripPages } from "@/lib/strip"
import type { Studio } from "@/lib/studio"
import { text } from "@/lib/text"

/** Draws the pages here and lets the server put the cursor and the sound to them. */
export async function makeStripVideo({ job, grid, shown }: Pick<Studio, "job" | "grid" | "shown">, name: "16:9" | "9:16", fps: number) {
  const shape = SHAPES[name]
  const size = barTicks(grid)
  const chords = quantize(shown.drums ?? [], grid, true)
  const pages = stripPages(chords, size, shape.bars)
  if (!pages.length) throw new Error(text.videoEmpty)
  const clef = { sign: "percussion", line: 2, octave: 0 } as const
  const drawn = await drawStrip(pages, shape, size, (only) => musicXml(chords, grid, { title: "", part: "", clef, fifths: 0, only, strip: { clef: shape.clef } }))
  const body = new FormData()
  body.append("plan", JSON.stringify({ shape: name, fps, pages: cursorPath(drawn, grid, shape.left) }))
  drawn.forEach((page, i) => body.append("pages", page.picture, `${i}.png`))
  return (await api(`/${job.id}/video`, { method: "POST", body })).blob()
}
