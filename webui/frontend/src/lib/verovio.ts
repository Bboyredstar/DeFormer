import type { VerovioToolkit } from "verovio/esm"

let toolkit: Promise<VerovioToolkit> | undefined

/** The engraver is several megabytes, so it loads when the first sheet opens. */
const load = () =>
  (toolkit ??= Promise.all([import("verovio/wasm"), import("verovio/esm")]).then(
    async ([module, { VerovioToolkit }]) => new VerovioToolkit(await module.default())
  ))

const COMMON = { header: "none", footer: "none", mnumInterval: 1, pageMarginLeft: 40, pageMarginRight: 10, pageMarginTop: 20, pageMarginBottom: 20 } as const

/** One tall picture that fits the given width in pixels. */
export async function drawScreen(xml: string, width: number, scale: number) {
  const tk = await load()
  tk.setOptions({ ...COMMON, scale, pageWidth: Math.max(400, Math.round((width * 100) / scale)), pageHeight: 60000, adjustPageHeight: true, svgViewBox: false })
  tk.loadData(xml)
  return tk.renderToSVG(1)
}

/** A4 pages for printing. */
export async function drawPages(xml: string) {
  const tk = await load()
  tk.setOptions({ ...COMMON, scale: 100, pageWidth: 2100, pageHeight: 2750, adjustPageHeight: false, svgViewBox: true })
  tk.loadData(xml)
  return Array.from({ length: tk.getPageCount() }, (_, i) => tk.renderToSVG(i + 1))
}

/** Music without margins. With a width (in the engraver's own units) the bars are spread to fill it; if they do not fit, a second line follows. Without one it is a single line of its natural width. */
export async function drawLine(xml: string, width?: number) {
  const tk = await load()
  tk.setOptions({ ...COMMON, mnumInterval: 0, pageMarginLeft: 0, pageMarginRight: 0, pageMarginTop: 100, pageMarginBottom: 100, scale: 100, breaks: width ? "auto" : "none", minLastJustification: 0, pageWidth: Math.round(width ?? 2100), pageHeight: 60000, adjustPageHeight: true, svgViewBox: true })
  tk.loadData(xml)
  const svg = tk.renderToSVG(1)
  tk.resetOptions()
  return svg
}
