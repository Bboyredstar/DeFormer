import { useEffect, useRef } from "react"

/** Bars of one stem. Quiet passages are lifted with a square root so they stay visible. */
export function Waveform({ peaks, top, color }: { peaks: number[]; top: number; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const draw = () => {
      const ratio = window.devicePixelRatio
      const width = (canvas.width = Math.round(canvas.clientWidth * ratio))
      const height = (canvas.height = Math.round(canvas.clientHeight * ratio))
      const g = canvas.getContext("2d")!
      g.fillStyle = color
      const step = 3 * ratio
      const bars = Math.floor(width / step)
      for (let i = 0; i < bars; i++) {
        const from = Math.floor((i / bars) * peaks.length)
        const to = Math.max(from + 1, Math.floor(((i + 1) / bars) * peaks.length))
        const peak = Math.max(...peaks.slice(from, to))
        const h = Math.max(2 * ratio, Math.sqrt(peak / top) * height * 0.86)
        g.beginPath()
        g.roundRect(i * step, (height - h) / 2, 2 * ratio, h, ratio)
        g.fill()
      }
    }
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [peaks, top, color])
  return <canvas ref={ref} className="absolute inset-0 size-full" aria-hidden />
}
