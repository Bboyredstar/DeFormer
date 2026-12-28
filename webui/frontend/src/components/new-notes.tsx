import { useMemo, useState } from "react"

import { BarRange } from "@/components/bar-range"
import { Check, Tools } from "@/components/controls"
import { Sheet } from "@/components/sheet"
import { Button } from "@/components/ui/button"
import type { Note } from "@/lib/api"
import { applyRules } from "@/lib/drum-rules"
import { compare, plan } from "@/lib/regenerate"
import type { Studio } from "@/lib/studio"
import { text } from "@/lib/text"

/** Shows what new notes would change, in colour. Only "Use these notes" stores them. */
export function NewNotes({ studio, stem, source, onClose }: { studio: Studio; stem: string; source: "rules" | "take"; onClose: () => void }) {
  const { grid, docs, drums: kit } = studio
  const [bars, setBars] = useState<[number, number] | null>(null)
  const [keepEdits, setKeepEdits] = useState(true)
  const [busy, setBusy] = useState(false)
  const doc = docs[stem]
  const notes = studio.notes[stem]
  const before = studio.shown[stem]
  const drums = stem === "drums"
  const next = useMemo(
    () => plan(doc, notes, doc.rules, drums ? kit.settings.keep : [], grid, drums, { source, bars, keepEdits }),
    [doc, notes, kit.settings.keep, grid, drums, source, bars, keepEdits]
  )
  const { sheet, tint, count } = useMemo(() => {
    const after = !next ? before : drums ? applyRules(next.notes, next.made, { ...kit.settings, keep: next.keep }, grid).kept : next.notes
    const { added, changed, removed } = compare(before, after, drums)
    const tint = new Map<number, string>([...added.map((n) => [n.id, "added"] as const), ...changed.map((n) => [n.id, "changed"] as const)])
    // Removed notes stay visible, under ids that no other note has.
    const far = 1e6
    const gone: Note[] = removed.map((n) => ({ ...n, id: n.id + far }))
    gone.forEach((n) => tint.set(n.id, "removed"))
    return { sheet: { ...studio.shown, [stem]: [...after, ...gone].sort((a, b) => a.on - b.on) }, tint, count: { added: added.length, changed: changed.length, removed: removed.length } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next, before, drums, kit.settings, grid, stem])
  const colouredDocs = useMemo(() => ({ ...docs, [stem]: { ...doc, links: next?.links ?? [] } }), [docs, stem, doc, next])
  if (!next) return null
  const legend = [[text.addedCount(count.added), "bg-[#12803a]"], [text.changedCount(count.changed), "bg-[#1f5fd0]"], [text.removedCount(count.removed), "bg-[#c42a1c]/50"]]
  return (
    <>
      <Tools>
        <h2 className="mr-2 text-lg font-semibold">{text.previewTitle}</h2>
        <p role="status" className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          {legend.map(([label, colour]) => (
            <span key={colour} className="flex items-center gap-2 rounded-md bg-white px-2.5 py-1.5 text-[#17181b]"><i className={`size-3 rounded-full ${colour}`} />{label}</span>
          ))}
        </p>
        <span className="text-sm"><BarRange studio={studio} bars={bars} onChange={setBars} /></span>
        {next.edits > 0 && <Check checked={!keepEdits} onChange={(on) => setKeepEdits(!on)}>{text.replaceEdits(next.edits)}</Check>}
        <span className="flex gap-2">
          <Button size="lg" disabled={busy} onClick={async () => {
            setBusy(true)
            await studio.regenerate(stem, next, source === "take" ? "listen" : "rules")
            onClose()
          }}>{text.useNotes}</Button>
          <Button size="lg" variant="secondary" disabled={busy} onClick={onClose}>{text.cancel}</Button>
        </span>
        <p className="w-full text-sm text-muted-foreground">{!tint.size && `${text.noChange} `}{text.previewHint}</p>
      </Tools>
      <Sheet studio={{ ...studio, shown: sheet, docs: colouredDocs }} stem={stem} scale={45} tint={tint} />
    </>
  )
}
