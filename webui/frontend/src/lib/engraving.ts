import { fitStaff, pageStops, type Page, type Shape } from "@/lib/strip"
import type { Bar } from "@/lib/staff"
import { drawLine } from "@/lib/verovio"

/** Reads back where the engraver put bars and notes, relative to the drawing. */
export function measure(box: HTMLElement, marks: { id: string; at: number }[], printed: number[], size: number): Bar[] {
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

/** One strip page as a picture of exactly the size of the strip, and where the cursor passes on it. */
export type Drawn = Page & { picture: Blob }

type Engraved = { svg: SVGSVGElement; width: number; height: number; bars: Bar[]; top: number; bottom: number }

function place(box: HTMLElement, markup: string, marks: { id: string; at: number }[], printed: number[], size: number): Engraved {
  box.innerHTML = markup
  const svg = box.querySelector("svg")!
  svg.querySelectorAll(".mNum").forEach((e) => e.remove())
  const [, , width, height] = svg.getAttribute("viewBox")!.split(" ").map(Number)
  svg.setAttribute("width", String(width))
  svg.setAttribute("height", String(height))
  const origin = box.getBoundingClientRect()
  // The box of the system itself also counts invisible things, so the outline comes from what is drawn.
  const drawn = [...svg.querySelectorAll("g.system path, g.system use, g.system polygon, g.system rect, g.system text, g.system ellipse")].map((e) => e.getBoundingClientRect()).filter((r) => r.width || r.height)
  return {
    svg, width, height, bars: measure(box, marks, printed, size),
    top: Math.min(...drawn.map((r) => r.top)) - origin.top, bottom: Math.max(...drawn.map((r) => r.bottom)) - origin.top,
  }
}

async function paint({ svg, width, height }: Engraved, shape: Shape, zoom: number, x: number, y: number) {
  svg.setAttribute("width", String(width * zoom))
  svg.setAttribute("height", String(height * zoom))
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement("canvas")
    canvas.width = shape.width
    canvas.height = shape.height
    const pen = canvas.getContext("2d")!
    pen.fillStyle = "#fff"
    pen.fillRect(0, 0, shape.width, shape.height)
    pen.drawImage(image, x, y, width * zoom, height * zoom)
    return await new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("canvas"))), "image/png"))
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Engraves all pages at one size: the staff stands at the same place on each, and nothing is cut off. */
export async function drawStrip(pages: { from: number; bars: number }[], shape: Shape, size: number, score: (page: { from: number; bars: number }) => { xml: string; marks: { id: string; at: number }[]; printed: number[] }): Promise<Drawn[]> {
  const box = document.createElement("div")
  box.style.cssText = "position:fixed;left:0;top:0;visibility:hidden;pointer-events:none"
  document.body.append(box)
  try {
    const scores = pages.map(score)
    const room = (page: { bars: number }) => ((shape.right - shape.left) * page.bars) / shape.bars
    let staff = shape.staff
    let unit = 0
    // The fullest page decides how large the notes can be on all of them.
    for (const [i, { xml, marks, printed }] of scores.entries()) {
      const { bars } = place(box, await drawLine(xml), marks, printed, size)
      unit = bars[0].staffBottom - bars[0].staffTop
      staff = Math.min(staff, (room(pages[i]) / bars.at(-1)!.right) * unit)
    }
    let engraved: Engraved[] = []
    for (let round = 0; round < 8; round++) {
      engraved = []
      for (const [i, { xml, marks, printed }] of scores.entries()) engraved.push(place(box, await drawLine(xml, (room(pages[i]) / staff) * unit), marks, printed, size))
      const wrapped = engraved.some((e) => e.svg.querySelectorAll("g.system").length > 1)
      const fits = wrapped ? staff * 0.97 : fitStaff(shape, engraved).staff
      if (fits >= staff * 0.995) break
      staff = fits
    }
    const { top } = fitStaff({ ...shape, staff }, engraved)
    const zoom = staff / unit
    const out: Drawn[] = []
    for (const [i, e] of engraved.entries()) {
      const stops = pageStops(e.bars).map((s) => ({ at: s.at, x: shape.left + s.x * zoom }))
      out.push({ ...pages[i], stops, picture: await paint(e, shape, zoom, shape.left, top - e.bars[0].staffTop * zoom) })
    }
    return out
  } finally {
    box.remove()
  }
}
