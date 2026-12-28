import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Trash2Icon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { text } from "@/lib/text"
import { cn } from "@/lib/utils"

/** Clockwise from the top: cymbals and hi-hats on the left and top, drums from high to low, feet at the bottom. */
const ORDER = [49, 51, 50, 47, 43, 36, 44, 38, 42, 46]
const RADIUS = 100
const HALF = 134 // half the size of the menu with its margin

/** The ring of drums that opens where the user clicked the staff. */
export function DrumMenu(props: {
  /** Where the user clicked, in window coordinates. */
  x: number
  y: number
  /** The drum to offer first. */
  first: number
  /** The drum of the clicked hit; none when adding. */
  current?: number
  /** Why a drum cannot be used here, or null. */
  reason: (drum: number) => string | null
  onChoose: (drum: number) => void
  onRemove?: () => void
  onClose: () => void
}) {
  const { x, y, current, reason, onChoose, onRemove, onClose } = props
  const [active, setActive] = useState(props.first)
  const ring = useRef<HTMLDivElement>(null)
  const still = useRef(true) // the pointer has not left the clicked point
  const opened = useRef(0)
  const why = reason(active)
  const clamp = (v: number, size: number) => Math.max(HALF, Math.min(size - HALF, v))
  const [left, top] = [clamp(x, document.documentElement.clientWidth), clamp(y, window.innerHeight)]

  useEffect(() => {
    opened.current = performance.now()
    const before = document.activeElement as HTMLElement | null
    return () => before?.focus({ preventScroll: true })
  }, [])
  useEffect(() => ring.current?.querySelector<HTMLElement>(`[data-drum="${active}"]`)?.focus({ preventScroll: true }), [active])
  useEffect(() => {
    window.addEventListener("scroll", onClose, true)
    window.addEventListener("resize", onClose)
    return () => {
      window.removeEventListener("scroll", onClose, true)
      window.removeEventListener("resize", onClose)
    }
  })

  const choose = (drum: number) => {
    if (reason(drum)) setActive(drum)
    else onChoose(drum)
  }
  const near = (e: React.MouseEvent) => Math.hypot(e.clientX - x, e.clientY - y) < 8
  const turn = (by: number) => setActive(ORDER[(ORDER.indexOf(active) + by + ORDER.length) % ORDER.length])
  const key = (e: React.KeyboardEvent) => {
    const onDelete = (e.target as HTMLElement).closest("[data-remove]")
    if (e.key === "ArrowRight" || e.key === "ArrowDown") turn(1)
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") turn(-1)
    else if ((e.key === "Enter" || e.key === " ") && !onDelete) choose(active)
    else if ((e.key === "Delete" || e.key === "Backspace") && onRemove) onRemove()
    else if (e.key === "Escape" || (e.key === "Tab" && !onRemove)) onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50"
      onPointerMove={(e) => { if (!near(e)) still.current = false }}
      onClickCapture={(e) => {
        // A second click on the same point takes the drum that is offered first. Near an edge another drum may lie
        // there; a finger cannot be seen moving away from it, so then only a quick tap counts.
        const late = (left !== x || top !== y) && (e.nativeEvent as PointerEvent).pointerType !== "mouse" && performance.now() - opened.current > 600
        if (e.detail === 0 || !still.current || !near(e) || late) return
        e.stopPropagation()
        choose(active)
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      onKeyDown={key}
    >
      <div ref={ring} role="menu" aria-label={current === undefined ? text.addHere : text.changeHere} className="absolute size-0" style={{ left, top }}>
        <div className="absolute -top-32 -left-32 size-64 rounded-full bg-popover shadow-2xl ring-1 ring-foreground/15" />
        {ORDER.map((drum, i) => {
          const angle = (i / ORDER.length) * 2 * Math.PI
          const blocked = reason(drum)
          return (
            <button
              key={drum}
              type="button"
              role="menuitemradio"
              data-drum={drum}
              aria-checked={drum === current}
              aria-disabled={!!blocked}
              aria-label={blocked ? `${text.drums[drum]}: ${blocked}` : text.drums[drum]}
              tabIndex={drum === active ? 0 : -1}
              className={cn(
                "absolute flex size-14 -translate-1/2 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground outline-none",
                drum === current && "ring-2 ring-foreground/60",
                blocked && "bg-transparent text-muted-foreground line-through",
                drum === active && (blocked ? "ring-2 ring-muted-foreground" : "bg-primary text-primary-foreground")
              )}
              style={{ left: Math.sin(angle) * RADIUS, top: -Math.cos(angle) * RADIUS }}
              onPointerEnter={(e) => { if (e.pointerType === "mouse" && !still.current) setActive(drum) }}
              onClick={() => choose(drum)}
            >
              {text.drumsShort[drum]}
            </button>
          )
        })}
        <div className={cn("absolute flex w-32 -translate-x-1/2 flex-col items-center gap-0.5 text-center", onRemove ? "bottom-2.5" : "-translate-y-1/2")}>
          <b className="text-sm leading-tight" aria-hidden>{text.drums[active]}</b>
          {why && <span role="status" className="text-xs leading-tight text-muted-foreground">{why}</span>}
        </div>
        {onRemove && <Button data-remove variant="destructive" className="absolute top-2.5 h-11 -translate-x-1/2" onClick={onRemove}><Trash2Icon /> {text.delete}</Button>}
      </div>
    </div>,
    document.body
  )
}
