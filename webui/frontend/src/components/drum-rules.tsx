import { useState } from "react"

import { PlusIcon, Trash2Icon } from "lucide-react"

import { Check, Choice, Switch } from "@/components/controls"
import { Button } from "@/components/ui/button"
import { saveDefaults } from "@/lib/drum-defaults"
import { DRUMS } from "@/lib/drums"
import { QUARTER, stepper } from "@/lib/steps"
import type { Studio } from "@/lib/studio"
import { text } from "@/lib/text"

const ORDER = ["hat", "pedal", "repeat"] as const
const CYMBALS_FIRST = [49, 51, 46, 42, 52, 53, 50, 47, 43, 38, 36, 44]
const drumOptions = DRUMS.map((d) => ({ value: String(d.midi), label: text.drums[d.midi] }))

/** The rules for what a drummer can play, and the list of hits they hide. They act at once and change no notes. */
export function DrumRules({ studio }: { studio: Studio }) {
  const { grid, player, drums, setDrums } = studio
  const { settings, hidden } = drums
  const [listed, setListed] = useState(false)
  const [saved, setSaved] = useState(false)
  const change = (next: Partial<typeof settings>) => {
    setSaved(false)
    setDrums({ ...settings, ...next })
  }
  const { rules, sticks, apart, absent } = settings
  const count = (rule: string, p?: number, by?: number) => hidden.filter((h) => h.rule === rule && (p === undefined || h.note.p === p) && (by === undefined || h.by === by)).length
  const number = (n: number) => <span className="text-muted-foreground tabular-nums"> ({n})</span>
  const pair = (i: number, next: [number, number] | null) => change({ apart: apart.flatMap((old, k) => (k !== i ? [old] : next ? [next] : [])) })
  const known = (a: number, b: number) => apart.some(([x, y]) => (x === a && y === b) || (x === b && y === a))
  /** Two drums that have no rule yet. Cymbals come first, as they are the least likely to be struck together. */
  const fresh = () => CYMBALS_FIRST.flatMap((a) => CYMBALS_FIRST.map((b): [number, number] => [a, b])).find(([a, b]) => a !== b && !known(a, b))
  const place = (on: number) => {
    const beat = Math.floor(stepper([], grid)({ on }) / (grid.unit === 2 ? QUARTER / 2 : QUARTER))
    const bar = Math.floor(beat / grid.perBar)
    return `${grid.label(bar)}.${beat - bar * grid.perBar + 1}`
  }
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">{text.rulesHint}</p>
      <div className="grid gap-2.5 lg:grid-cols-2">
        {ORDER.map((rule) => (
          <Check key={rule} checked={rules[rule]} onChange={(on) => change({ rules: { ...rules, [rule]: on } })}>
            <span>
              {text.rules[rule]}
              {rules[rule] && number(count(rule))}
            </span>
          </Check>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <Check checked={rules.hands} onChange={(on) => change({ rules: { ...rules, hands: on } })}><span>{text.rules.hands}{rules.hands && number(count("hands"))}</span></Check>
          <Choice label={text.rules.hands} value={String(sticks)} disabled={!rules.hands} options={["1", "2", "3", "4"].map((value) => ({ value, label: value }))} onChange={(v) => change({ sticks: Number(v) })} />
        </div>
      </div>
      <div className="grid gap-2 text-sm">
        <h3 className="font-semibold">{text.neverTogether}</h3>
        {apart.length > 0 && (
          <ul className="grid gap-2">
            {apart.map(([stays, goes], i) => (
              <li key={`${stays}-${goes}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-well px-3 py-2">
                {([[text.apartA, stays, goes, (v: number) => [v, goes]], [text.apartB, goes, stays, (v: number) => [stays, v]]] as [string, number, number, (v: number) => [number, number]][]).map(([label, value, other, next]) => (
                  <label key={label} className="flex items-center gap-2">
                    {label}
                    <Choice label={label} value={String(value)} options={drumOptions.filter((o) => Number(o.value) === value || (Number(o.value) !== other && !known(Number(o.value), other)))} onChange={(v) => pair(i, next(Number(v)))} />
                  </label>
                ))}
                {number(count("apart", goes, stays))}
                <Button variant="ghost" size="icon" className="ml-auto" aria-label={text.deleteRule} title={text.deleteRule} onClick={() => pair(i, null)}><Trash2Icon /></Button>
              </li>
            ))}
          </ul>
        )}
        <Button variant="secondary" className="justify-self-start" disabled={!fresh()} onClick={() => change({ apart: [...apart, fresh()!] })}><PlusIcon /> {text.addPair}</Button>
      </div>
      <div className="grid gap-2 text-sm">
        <h3 className="font-semibold">{text.absentTitle}</h3>
        <div className="flex flex-wrap gap-2">
          {DRUMS.map(({ midi }) => (
            <Switch key={midi} size="default" on={absent.includes(midi)} onClick={() => change({ absent: absent.includes(midi) ? absent.filter((p) => p !== midi) : [...absent, midi] })}>
              {text.drums[midi]}{absent.includes(midi) && ` (${count("absent", midi)})`}
            </Switch>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Button variant="secondary" onClick={() => { saveDefaults(settings); setSaved(true) }}>{text.forNewSongs}</Button>
        {saved && <span role="status">{text.savedForNew}</span>}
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
  )
}
