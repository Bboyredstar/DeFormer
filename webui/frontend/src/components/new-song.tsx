import { useRef, useState } from "react"
import { UploadIcon } from "lucide-react"

import { Check, Choice } from "@/components/controls"
import { report } from "@/lib/report"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { post, type Job } from "@/lib/api"
import { parseClock, roughly, windowCount } from "@/lib/format"
import { text } from "@/lib/text"

const options = (labels: Record<string, string>, order: string[]) => order.map((value) => ({ value, label: labels[value] }))

export function NewSong(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  file: File | null
  onFile: (file: File | null) => void
  secondsPerWindow: number
  onAdded: (job: Job) => void
}) {
  const { file } = props
  const input = useRef<HTMLInputElement>(null)
  const [kind, setKind] = useState("drums")
  const drums = kind === "drums"
  const [length, setLength] = useState("30")
  const [overlap, setOverlap] = useState("0.25")
  const [start, setStart] = useState("0:00")
  const [agreed, setAgreed] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const from = parseClock(start)
  const rights = !!file && agreed === file // every file needs its own confirmation
  const seconds = windowCount(Number(length) || 180, Number(overlap)) * props.secondsPerWindow

  const upload = async () => {
    if (!file || (!drums && from === null) || !rights) return
    setUploading(true)
    const body = new FormData()
    body.append("file", file)
    body.append("kind", kind)
    if (!drums) {
      body.append("start", String(from))
      body.append("length", length)
      body.append("overlap", overlap)
    }
    body.append("rights", "true")
    try {
      props.onAdded(await (await post("", body)).json())
      props.onFile(null)
      props.onOpenChange(false)
    } catch (error) {
      report(text.uploadFailed)(error)
    }
    setUploading(false)
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange} title={text.newSong} description={drums ? text.rightsIntroDrums : text.rightsIntro}>
      <div className="grid gap-1.5">
        <label htmlFor="kind" className="text-sm font-medium">{text.kindLabel}</label>
        <Choice id="kind" label={text.kindLabel} className="w-full" value={kind} onChange={setKind} options={options(text.kindNames, ["drums", "song"])} />
        <span className="text-sm text-muted-foreground">{text.kindHints[kind]}</span>
      </div>
      <div className="grid gap-1.5">
        <span className="text-sm font-medium">{text.file}</span>
        <input ref={input} type="file" hidden aria-label={text.file} accept="audio/*,.mp3,.m4a,.wav,.flac,.ogg,.aiff,.aif" onChange={(e) => { if (e.target.files?.[0]) props.onFile(e.target.files[0]); e.target.value = "" }} />
        {file ? (
          <div className="flex items-center gap-3 rounded-lg bg-well py-2 pr-2 pl-3">
            <span className="min-w-0 flex-1 truncate" title={file.name}>{file.name}</span>
            <Button variant="secondary" disabled={uploading} onClick={() => input.current?.click()}>{text.change}</Button>
          </div>
        ) : (
          <Button variant="outline" className="h-20 border-dashed bg-well" onClick={() => input.current?.click()}><UploadIcon /> {text.choose}</Button>
        )}
        <span className="text-sm text-muted-foreground">{text.fileHint}</span>
      </div>
      {!drums && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="grid gap-1.5">
              <label htmlFor="part" className="text-sm font-medium">{text.part}</label>
              <Choice id="part" label={text.part} className="w-full" value={length} onChange={setLength} options={options(text.parts, ["15", "30", "60", "0"])} />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="start" className="text-sm font-medium">{text.start}</label>
              <Input id="start" className="h-9 bg-well" value={start} aria-invalid={from === null} aria-describedby="start-error" onChange={(e) => setStart(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="quality" className="text-sm font-medium">{text.quality}</label>
              <Choice id="quality" label={text.quality} className="w-full" value={overlap} onChange={setOverlap} options={options(text.qualities, ["0.1", "0.25", "0.5"])} />
            </div>
          </div>
          <p id="start-error" role="status" className={from === null ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
            {from === null ? text.startError : text.estimate(length === "0", roughly(seconds))}
          </p>
        </>
      )}
      <Check checked={rights} onChange={(on) => file && setAgreed(on ? file : null)}>{text.rights}</Check>
      <div className="flex gap-2">
        <Button size="lg" disabled={!rights || (!drums && from === null) || uploading} onClick={upload}>{uploading && <Spinner />} {uploading ? text.uploading : drums ? text.addRecording : text.split}</Button>
        <Button variant="secondary" size="lg" onClick={() => props.onOpenChange(false)}>{text.cancel}</Button>
      </div>
    </Dialog>
  )
}
