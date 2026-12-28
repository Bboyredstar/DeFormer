import { useState } from "react"

import { Choice } from "@/components/controls"
import { Input } from "@/components/ui/input"
import type { Studio } from "@/lib/studio"
import { text } from "@/lib/text"

/** A bar number that can be typed; it applies on Enter, on leaving the field and with the arrow keys. */
export function BarField({ label, bar, studio, onChange }: { label: string; bar: number; studio: Studio; onChange: (bar: number) => void }) {
  const { grid } = studio
  const [typed, setTyped] = useState<string | null>(null)
  const apply = (value: string) => {
    const number = Number(value)
    if (value.trim() && Number.isInteger(number)) onChange(Math.min(grid.lastBar, Math.max(grid.firstBar, number - grid.label(0))))
    setTyped(null)
  }
  return (
    <Input
      aria-label={label}
      inputMode="numeric"
      className="h-9 w-14 bg-well text-center"
      value={typed ?? String(grid.label(bar))}
      onChange={(e) => setTyped(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => typed !== null && apply(typed)}
      onKeyDown={(e) => {
        const by = { ArrowUp: 1, ArrowDown: -1 }[e.key]
        if (e.key === "Enter") apply(e.currentTarget.value)
        else if (by) {
          e.preventDefault()
          apply(String(grid.label(bar) + by))
        }
      }}
    />
  )
}

/** The whole song, or bars from..to. */
export function BarRange({ studio, bars, onChange }: { studio: Studio; bars: [number, number] | null; onChange: (bars: [number, number] | null) => void }) {
  const { grid, loop } = studio
  return (
    <span className="flex items-center gap-2">
      <Choice
        label={text.where}
        value={bars ? "bars" : "all"}
        onChange={(value) => onChange(value === "all" ? null : [loop.from, loop.to].map((b) => Math.min(grid.lastBar, Math.max(grid.firstBar, b))) as [number, number])}
        options={[{ value: "all", label: text.wholeSong }, { value: "bars", label: text.someBars }]}
      />
      {bars && (
        <>
          <BarField label={text.fromBar} studio={studio} bar={bars[0]} onChange={(from) => onChange([from, Math.max(from, bars[1])])} />
          {text.toBar}
          <BarField label={text.toBarLabel} studio={studio} bar={bars[1]} onChange={(to) => onChange([Math.min(bars[0], to), to])} />
        </>
      )}
    </span>
  )
}
