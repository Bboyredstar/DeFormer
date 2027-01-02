import { useState } from "react"

import { report } from "@/lib/report"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { post, type Job } from "@/lib/api"
import { percent, roughly } from "@/lib/format"
import { text } from "@/lib/text"

/** A song that is waiting, being split, stopped or failed. */
export function SongStatus({ job, secondsPerWindow, onChanged }: { job: Job; secondsPerWindow: number; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const act = (path: string, title: string) => {
    setBusy(true)
    post(`/${job.id}/${path}`).then(onChanged, report(title)).finally(() => setBusy(false))
  }
  const active = job.status === "queued" || job.status === "running"
  const [title, hint] =
    job.status === "queued" ? [text.queued, text.queuedHint]
    : job.status === "cancelled" ? [text.cancelled, text.retryHint]
    : job.status === "error" ? [text.failed, `${text.server[job.error ?? ""] ?? job.error ?? ""} ${text.retryHint}`]
    : job.cancel ? [text.stopping, text.stoppingHint]
    : job.kind === "drums" ? [text.reading, text.loadingHint]
    : job.windows ? [text.splitting(percent(job)), text.left(roughly((job.windows - job.done) * secondsPerWindow))]
    : [text.loadingModel, text.loadingHint]
  return (
    <div className="mx-auto my-[14vh] grid w-full max-w-md gap-4 px-4 text-center">
      <h2 className="text-2xl leading-tight font-semibold">{title}</h2>
      {job.status === "running" && job.kind !== "drums" && <Progress value={percent(job)} aria-label={text.progress} />}
      <p className="text-muted-foreground" role="status">{hint}</p>
      {active ? (
        <Button variant="secondary" size="lg" className="mx-auto" disabled={busy || job.cancel} onClick={() => act("cancel", text.stopFailed)}>{text.stop}</Button>
      ) : (
        <Button size="lg" className="mx-auto" disabled={busy} onClick={() => act("retry", text.retryFailed)}>{text.retry}</Button>
      )}
    </div>
  )
}
