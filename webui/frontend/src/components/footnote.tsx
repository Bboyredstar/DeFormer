import { footnotes } from "@/lib/drums"
import type { Studio } from "@/lib/studio"
import { text } from "@/lib/text"

/** Under the notes: what the less common signs in them mean. */
export function Footnote({ studio, stem }: { studio: Pick<Studio, "shown">; stem: string }) {
  const list = stem === "drums" ? footnotes(studio.shown.drums ?? []) : []
  if (!list.length) return null
  return (
    <p className="footnote mt-3 flex flex-wrap justify-center gap-x-6 gap-y-1 text-sm">
      {list.map((d) => (
        <span key={d.midi} className="inline-flex items-center gap-1.5">
          <svg viewBox="0 0 10 10" className="size-3" aria-hidden><path d={d.head === "cross" ? "M4 0h2v4h4v2H6v4H4V6H0V4h4Z" : "M5 0 10 5 5 10 0 5Z"} fill="currentColor" /></svg>
          {text.drums[d.midi]}
        </span>
      ))}
    </p>
  )
}
