import { useEffect, useMemo, useState } from "react"
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon, Trash2Icon } from "lucide-react"

import { BarRange } from "@/components/bar-range"
import { Choice, type Option } from "@/components/controls"
import { DrumRules } from "@/components/drum-rules"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { getJson, type Note, type Sensitivity, type Version } from "@/lib/api"
import { DRUMS } from "@/lib/drums"
import { same } from "@/lib/regenerate"
import { report } from "@/lib/report"
import { findKey, pitchName } from "@/lib/score"
import { applyStemRules, DRUM_KINDS, newRule, PITCH_KINDS, SCALES, type Kind, type StemRule } from "@/lib/stem-rules"
import type { Studio } from "@/lib/studio"
import { text } from "@/lib/text"

const drumOptions = DRUMS.map((d) => ({ value: String(d.midi), label: text.drums[d.midi] }))
const labelled = (labels: Record<string, string>): Option[] => Object.entries(labels).map(([value, label]) => ({ value, label }))

/** The settings of one rule, each with its name. */
function Fields({ rule, fifths, onChange }: { rule: StemRule; fifths: number; onChange: (change: Partial<StemRule>) => void }) {
  const field = (label: string, value: string | number | null, options: Option[], change: (value: string) => Partial<StemRule>) => (
    <label key={label} className="flex items-center gap-2">
      {label}
      <Choice label={label} value={String(value)} options={options} onChange={(v) => onChange(change(v))} />
    </label>
  )
  const { a, b, how } = rule
  const pitches = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ value: String(from + i), label: pitchName(from + i, fifths) }))
  const [toA, toB, toHow] = [(v: string) => ({ a: Number(v) }), (v: string) => ({ b: Number(v) }), (v: string) => ({ how: v })]
  switch (rule.kind) {
    case "voice":
      return [
        field(text.voiceA, a, drumOptions, (v) => ({ a: Number(v), b: Number(v) === b ? null : b })),
        field(text.voiceB, b ?? "none", [{ value: "none", label: text.voiceDrop }, ...drumOptions.filter((o) => o.value !== String(a)).map((o) => ({ ...o, label: text.voiceTo(o.label) }))], (v) => ({ b: v === "none" ? null : Number(v) })),
      ]
    case "apart":
      return [field(text.apartA, a, drumOptions.filter((o) => o.value !== String(b)), toA), field(text.apartB, b, drumOptions.filter((o) => o.value !== String(a)), toB)]
    case "gap":
      return [field(text.gapA, a, drumOptions, toA), field(text.gapB, b, labelled(text.gaps), toB)]
    case "range":
      return [field(text.lowest, a, pitches(21, b!), toA), field(text.highest, b, pitches(a!, 108), toB), field(text.others, how, [{ value: "drop", label: text.dropThem }, { value: "octave", label: text.octave }], toHow)]
    case "key":
      return [
        field(text.tonic, a, text.tonics.map((label, i) => ({ value: String(i), label })), toA),
        field(text.scale, how, Object.keys(SCALES).map((value) => ({ value, label: text.scales[value] })), toHow),
        field(text.others, b, [{ value: "0", label: text.markThem }, { value: "1", label: text.nearest }], toB),
      ]
    case "single":
      return field(text.keepOne, how, [{ value: "high", label: text.keepHigh }, { value: "low", label: text.keepLow }], toHow)
    case "chord":
      return field(text.most, a, [2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: text.mostNotes(n) })), toA)
    case "shortest":
      return [field(text.atLeast, a, labelled({ "3": text.lengths["3"], "6": text.lengths["6"], "12": text.lengths["12"] }), toA), field(text.shorter, how, [{ value: "drop", label: text.dropThem }, { value: "lengthen", label: text.lengthen }], toHow)]
    case "snap":
      return field(text.snap, a, labelled(text.snaps), toA)
  }
}

function Versions({ studio, stem }: { studio: Studio; stem: string }) {
  const { job, docs } = studio
  const [list, setList] = useState<Version[]>([])
  const [busy, setBusy] = useState(false)
  const { rev } = docs[stem]
  useEffect(() => {
    let current = true
    getJson<Version[]>(`/${job.id}/versions/${stem}`).then((found) => current && setList(found), report(text.versionsFailed))
    return () => {
      current = false
    }
  }, [job.id, stem, rev])
  return (
    <div className="grid gap-2">
      <h3 className="font-semibold">{text.versionsTitle}</h3>
      {!list.length && <p className="text-sm text-muted-foreground">{text.noVersions}</p>}
      {list.length > 0 && (
        <ul className="grid max-h-56 gap-1 overflow-y-auto rounded-lg bg-well p-2">
          {list.map((v) => (
            <li key={v.number} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-2 py-1 text-sm">
              <span className="min-w-40">{text.versionReasons[v.reason]}</span>
              <span className="text-muted-foreground tabular-nums">{new Date(v.time * 1000).toLocaleString("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}, {text.noteCount(v.count)}</span>
              <Button variant="secondary" size="sm" className="ml-auto" disabled={busy} onClick={async () => {
                setBusy(true)
                await studio.restore(stem, v.number)
                setBusy(false)
              }}>{text.goBack}</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The user's rules for this stem, a new run of the model, and earlier versions of the notes. */
export function StemRules(props: { studio: Studio; stem: string; open: boolean; onOpen: (open: boolean) => void; onPreview: (source: "rules" | "take") => void }) {
  const { studio, stem, open, onOpen: setOpen, onPreview } = props
  const { grid, job } = studio
  const doc = studio.docs[stem]
  const { rules, raw, take } = doc
  const drums = stem === "drums"
  const [amount, setAmount] = useState<Sensitivity>()
  const heard = (raw ?? take)?.notes
  const { counts, stale } = useMemo(() => {
    const { notes, counts } = applyStemRules(heard ?? [], rules, grid)
    const made = new Map((doc.made ?? heard ?? []).map((n: Note) => [n.id, n]))
    return { counts, stale: notes.length !== made.size || notes.some((n) => !made.has(n.id) || !same(n, made.get(n.id)!, drums)) }
  }, [heard, rules, grid, doc.made, drums])
  const fifths = useMemo(() => (drums ? 0 : findKey(studio.notes[stem])), [drums, studio.notes, stem])
  const state = job.tasks?.[`notes:${stem}`]
  const busy = state === "queued" || state === "running"
  const edit = (id: number, change: Partial<StemRule>) => studio.setRules(stem, rules.map((r) => (r.id === id ? { ...r, ...change } : r)))
  const shift = (index: number, by: number) => {
    const next = [...rules]
    next.splice(index + by, 0, ...next.splice(index, 1))
    studio.setRules(stem, next)
  }
  // The same setting would give the same notes again.
  const options = (["less", "normal", "more"] as const).filter((s) => raw && s !== (raw.sensitivity === undefined ? "normal" : raw.sensitivity))
  const chosen = !raw ? "normal" : amount && options.includes(amount) ? amount : options.at(-1)!
  const now = raw && (raw.sensitivity === undefined ? "normal" : raw.sensitivity)
  return (
    <section aria-label={drums ? text.rulesTitle : text.noteRulesTitle} className="mx-3 mb-3 rounded-lg bg-bar md:mx-4">
      <Button variant="ghost" className="h-10 w-full justify-start" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDownIcon /> : <ChevronRightIcon />} {drums ? text.rulesTitle : text.noteRulesTitle}
        <span className="truncate font-normal text-muted-foreground" role="status">
          {drums && (!open || !rules.length) ? text.rulesHidden(studio.drums.hidden.length) : text.ruleCount(rules.length)}
        </span>
      </Button>
      {(take || busy) && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3 text-sm">
          {busy ? <span role="status" className="flex items-center gap-2"><Spinner /> {text.listeningAgain}</span> : (
            <>
              <strong role="status">{text.takeReady}</strong>
              <Button onClick={() => onPreview("take")}>{text.lookAtTake}</Button>
              <Button variant="secondary" onClick={() => studio.discardTake(stem)}>{text.discard}</Button>
            </>
          )}
        </div>
      )}
      {open && (
        <div className="grid gap-5 px-4 pt-1 pb-4">
          {drums && <DrumRules studio={studio} />}
          <div className="grid gap-2">
            <h3 className="font-semibold">{text.ownRules}</h3>
            <p className="text-sm text-muted-foreground">{text.ownRulesHint}</p>
            {rules.length > 0 && (
              <ol className="grid gap-2">
                {rules.map((rule, i) => (
                  <li key={rule.id} data-rule={rule.kind} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-well p-3 text-sm">
                    <label className="flex min-w-52 cursor-pointer items-center gap-2.5 font-semibold">
                      <input type="checkbox" aria-label={`${text.ruleOn}: ${text.kinds[rule.kind]}`} className="size-5 shrink-0 accent-cycle" checked={rule.on} onChange={(e) => edit(rule.id, { on: e.target.checked })} />
                      {text.kinds[rule.kind]}
                      {rule.on && heard && <span className="font-normal text-muted-foreground tabular-nums">({counts[rule.id]})</span>}
                    </label>
                    <Fields rule={rule} fifths={fifths} onChange={(change) => edit(rule.id, change)} />
                    <BarRange studio={studio} bars={rule.bars} onChange={(bars) => edit(rule.id, { bars })} />
                    <span className="ml-auto flex gap-1">
                      <Button variant="ghost" size="icon" aria-label={text.earlierRule} title={text.earlierRule} disabled={i === 0} onClick={() => shift(i, -1)}><ArrowUpIcon /></Button>
                      <Button variant="ghost" size="icon" aria-label={text.laterRule} title={text.laterRule} disabled={i === rules.length - 1} onClick={() => shift(i, 1)}><ArrowDownIcon /></Button>
                      <Button variant="ghost" size="icon" aria-label={text.deleteRule} title={text.deleteRule} onClick={() => studio.setRules(stem, rules.filter((r) => r !== rule))}><Trash2Icon /></Button>
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Choice label={text.addRule} placeholder={text.addRule} value="" className="w-52"
                onChange={(kind) => kind && studio.setRules(stem, [...rules, newRule(kind as Kind, Math.max(0, ...rules.map((r) => r.id)) + 1, heard ?? studio.notes[stem], fifths)])}
                options={(drums ? DRUM_KINDS : PITCH_KINDS).map((value) => ({ value, label: text.kinds[value] }))} />
              <Button size="lg" disabled={!raw || !stale} onClick={() => onPreview("rules")}>{text.applyRules}</Button>
              {raw && stale && <span role="status">{text.applyHint}</span>}
            </div>
          </div>
          <div className="grid gap-2">
            <h3 className="font-semibold">{text.listenTitle}</h3>
            <p className="text-sm text-muted-foreground">{raw ? `${text.listenHint}${now ? ` ${text.heardNow(text.sensitivities[now])}` : ""}` : text.noOriginal}</p>
            <div className="flex flex-wrap items-center gap-2">
              {raw && <Choice label={text.howMuch} value={chosen} onChange={(v) => setAmount(v as Sensitivity)} options={options.map((value) => ({ value, label: text.sensitivities[value] }))} />}
              <Button variant="secondary" size="lg" disabled={busy} onClick={() => studio.detect(`notes:${stem}`, chosen)}>{text.listenAgain}</Button>
            </div>
          </div>
          <Versions studio={studio} stem={stem} />
        </div>
      )}
    </section>
  )
}
