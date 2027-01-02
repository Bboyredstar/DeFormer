import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Trash2Icon } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { Mark } from "@/lib/api"
import { DRUM_MARKS } from "@/lib/marks"
import { text } from "@/lib/text"
import { cn } from "@/lib/utils"

/** Clockwise from the top: cymbals and hi-hats on the left and top, drums from high to low, feet at the bottom. */
const ORDER = [49, 51, 53, 50, 47, 43, 36, 44, 38, 42, 46, 52]
const RADIUS = 114
const HALF = 148 // half the size of the menu with its margin

/** The ring of drums that opens where the user held the staff. */
export function DrumMenu(props: {
  /** Where the user pressed, in window coordinates. */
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
  /** The techniques of the clicked hit: a second page of the ring. */
  techniques?: { marks: Mark[]; reason: (mark: Mark) => string | null; onToggle: (mark: Mark) => void }
  onClose: () => void
}) {
  const { x, y, current, onChoose, onRemove, onClose, techniques } = props
  const [drum, setDrum] = useState(props.first)
  const [mark, setMark] = useState<Mark | null>(null) // set while the second page is open
  // Both pages are rings of the same kind; items are drums on the first and techniques on the second.
  const paged = techniques && mark
  const items: (number | Mark)[] = paged ? DRUM_MARKS : ORDER
  const active = paged ? mark : drum
  const setActive = (item: number | Mark) => (typeof item === "number" ? setDrum(item) : setMark(item))
  const reason = (item: number | Mark) => (typeof item === "number" ? props.reason(item) : techniques!.marks.includes(item) ? null : techniques!.reason(item))
  const nameOf = (item: number | Mark) => (typeof item === "number" ? text.drums[item] : text.marks[item])
  const checked = (item: number | Mark) => (typeof item === "number" ? item === current : techniques!.marks.includes(item))
  const ring = useRef<HTMLDivElement>(null)
  const still = useRef(true) // the pointer has not left the clicked point
  const opened = useRef(0)
  const pressed = useRef(false) // a press began on the menu
  const why = reason(active)
  const clamp = (v: number, size: number) => Math.max(HALF, Math.min(size - HALF, v))
  const [left, top] = [clamp(x, document.documentElement.clientWidth), clamp(y, window.innerHeight)]

  useEffect(() => {
    opened.current = performance.now()
    const before = document.activeElement as HTMLElement | null
    return () => before?.focus({ preventScroll: true })
  }, [])
  useEffect(() => ring.current?.querySelector<HTMLElement>(`[data-item="${active}"]`)?.focus({ preventScroll: true }), [active])
  useEffect(() => {
    window.addEventListener("scroll", onClose, true)
    window.addEventListener("resize", onClose)
    return () => {
      window.removeEventListener("scroll", onClose, true)
      window.removeEventListener("resize", onClose)
    }
  })

  const choose = (item: number | Mark) => {
    if (reason(item) || typeof item !== "number") setActive(item)
    if (reason(item)) return
    if (typeof item === "number") onChoose(item)
    else techniques!.onToggle(item)
  }
  const turnPage = () => setMark(mark ? null : DRUM_MARKS[0])
  const near = (e: React.MouseEvent) => Math.hypot(e.clientX - x, e.clientY - y) < 8
  const turn = (by: number) => setActive(items[(items.indexOf(active) + by + items.length) % items.length])
  const key = (e: React.KeyboardEvent) => {
    const onDelete = (e.target as HTMLElement).closest("[data-inner]")
    if (e.key === "ArrowRight" || e.key === "ArrowDown") turn(1)
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") turn(-1)
    else if ((e.key === "Enter" || e.key === " ") && !onDelete) choose(active)
    else if ((e.key === "Delete" || e.key === "Backspace") && onRemove) onRemove()
    else if (e.key === "Escape" || (e.key === "Tab" && !onRemove)) onClose()
    else if (e.key.toLowerCase() === "t" && techniques) turnPage()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50"
      onPointerDownCapture={() => (pressed.current = true)}
      onMouseDown={(e) => { if (!pressed.current) e.preventDefault() }} // a finger that lets go must not take the focus away
      onPointerMove={(e) => { if (!near(e)) still.current = false }}
      onClickCapture={(e) => {
        // Letting go after the long press that opened the menu is not a click on it.
        if (e.detail && !pressed.current) return e.stopPropagation()
        // A second click on the same point takes the drum that is offered first. Near an edge another drum may lie
        // there; a finger cannot be seen moving away from it, so then only a quick tap counts. On a hit that is there,
        // the point holds the button for its techniques instead.
        const late = (left !== x || top !== y) && (e.nativeEvent as PointerEvent).pointerType !== "mouse" && performance.now() - opened.current > 600
        if (e.detail === 0 || techniques || !still.current || !near(e) || late) return
        e.stopPropagation()
        choose(active)
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      onKeyDown={key}
    >
      <div ref={ring} role="menu" aria-label={current === undefined ? text.addHere : text.changeHere} className="absolute size-0" style={{ left, top }}>
        <div className="absolute -top-36 -left-36 size-72 rounded-full bg-popover shadow-2xl ring-1 ring-foreground/15" />
        {items.map((item, i) => {
          const angle = (i / items.length) * 2 * Math.PI
          const blocked = reason(item)
          return (
            <button
              key={item}
              type="button"
              role={paged ? "menuitemcheckbox" : "menuitemradio"}
              data-item={item}
              aria-checked={checked(item)}
              aria-disabled={!!blocked}
              aria-label={blocked ? `${nameOf(item)}: ${blocked}` : nameOf(item)}
              tabIndex={item === active ? 0 : -1}
              className={cn(
                "absolute flex size-14 -translate-1/2 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground outline-none",
                checked(item) && (paged ? "bg-cycle text-primary-foreground" : "ring-2 ring-foreground/60"),
                blocked && "bg-transparent text-muted-foreground line-through",
                item === active && (blocked ? "ring-2 ring-muted-foreground" : checked(item) && paged ? "ring-2 ring-foreground" : "bg-primary text-primary-foreground")
              )}
              style={{ left: Math.sin(angle) * RADIUS, top: -Math.cos(angle) * RADIUS }}
              onPointerEnter={(e) => { if (e.pointerType === "mouse" && !still.current) setActive(item) }}
              onClick={() => choose(item)}
            >
              {typeof item === "number" ? text.drumsShort[item] : text.marks[item]}
            </button>
          )
        })}
        <div className={cn("absolute flex w-32 -translate-x-1/2 flex-col items-center gap-0.5 text-center", techniques ? "bottom-[26px]" : "-translate-y-1/2")}>
          <b className="text-sm leading-tight" aria-hidden>{nameOf(active)}</b>
          {why && <span role="status" className="text-xs leading-tight text-muted-foreground">{why}</span>}
        </div>
        {paged && !why && <span className="absolute top-[26px] w-24 -translate-x-1/2 text-center text-xs leading-tight text-muted-foreground">{text.markHints[mark]}</span>}
        {techniques && <Button data-inner variant="secondary" title="T" className="absolute h-11 -translate-1/2" onClick={turnPage}>{paged ? text.allDrums : text.technique}</Button>}
        {onRemove && !paged && <Button data-inner variant="destructive" size="icon" aria-label={text.delete} title={text.delete} className="absolute top-[26px] size-11 -translate-x-1/2" onClick={onRemove}><Trash2Icon /></Button>}
      </div>
    </div>,
    document.body
  )
}
