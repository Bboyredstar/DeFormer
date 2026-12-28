import { useState } from "react"
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react"

import { Check } from "@/components/controls"
import { Button } from "@/components/ui/button"
import { QUARTER, stepper } from "@/lib/steps"
import type { Studio } from "@/lib/studio"
import { text } from "@/lib/text"

const ORDER = ["hat", "pedal", "hands", "repeat"] as const

/** Switches for the playability rules and the list of hits they hide. */
export function DrumRules({ studio }: { studio: Studio }) {
  const { grid, player, drums, setDrums } = studio
  const { settings, hidden } = drums
  const [open, setOpen] = useState(false)
  const [listed, setListed] = useState(false)
  const place = (on: number) => {
    const beat = Math.floor(stepper([], grid)({ on }) / (grid.unit === 2 ? QUARTER / 2 : QUARTER))
    const bar = Math.floor(beat / grid.perBar)
    return `${grid.label(bar)}.${beat - bar * grid.perBar + 1}`
  }
  return (
    <section aria-label={text.rulesTitle} className="mx-3 mb-3 rounded-lg bg-bar md:mx-4">
      <Button variant="ghost" className="h-10 w-full justify-start" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDownIcon /> : <ChevronRightIcon />} {text.rulesTitle}
        <span className="font-normal text-muted-foreground" role="status">{text.rulesHidden(hidden.length)}</span>
      </Button>
      {open && (
        <div className="grid gap-3 px-4 pt-1 pb-4">
          <p className="text-sm text-muted-foreground">{text.rulesHint}</p>
          <div className="grid gap-2.5 lg:grid-cols-2">
            {ORDER.map((rule) => (
              <Check key={rule} checked={settings.rules[rule]} onChange={(on) => setDrums({ ...settings, rules: { ...settings.rules, [rule]: on } })}>
                <span>
                  {text.rules[rule]}
                  {settings.rules[rule] && <span className="text-muted-foreground"> ({hidden.filter((h) => h.rule === rule).length})</span>}
                </span>
              </Check>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Button variant="secondary" disabled={!hidden.length} aria-expanded={listed} onClick={() => setListed(!listed)}>
              {listed ? text.hideList : text.showHidden}
            </Button>
            {settings.keep.length > 0 && (
              <>
                <span className="ml-2">{text.broughtBack(settings.keep.length)}</span>
                <Button variant="secondary" onClick={() => setDrums({ ...settings, keep: [] })}>{text.resetBack}</Button>
              </>
            )}
          </div>
          {listed && hidden.length > 0 && (
            <ul className="grid max-h-64 gap-1 overflow-y-auto rounded-lg bg-well p-2 sm:grid-cols-2 lg:grid-cols-3">
              {hidden.map(({ note }) => (
                <li key={note.id} className="flex items-center gap-2 text-sm">
                  <Button variant="ghost" className="min-w-0 flex-1 justify-start font-normal" onClick={() => player.seek(note.on)}>
                    <span className="w-11 text-left text-muted-foreground tabular-nums">{place(note.on)}</span> {text.drums[note.p]}
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setDrums({ ...settings, keep: [...settings.keep, note.id] })}>{text.bringBack}</Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
