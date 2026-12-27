import { useEffect, useRef, useState } from "react"
import { UploadIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { api, message, type Job } from "@/lib/api"
import { parseClock, roughly, windowCount } from "@/lib/format"
import { cn } from "@/lib/utils"

const LENGTHS = { "15": "15 секунд", "30": "30 секунд", "60": "1 минуту", "0": "Всю песню" }
const QUALITY = { "0.1": "Быстрее", "0.25": "Обычное", "0.5": "Лучше" }

function Choice(props: {
  id: string
  label: string
  value: string
  options: Record<string, string>
  order: string[]
  onChange: (value: string) => void
}) {
  return (
    <Field>
      <FieldLabel htmlFor={props.id}>{props.label}</FieldLabel>
      <Select value={props.value} onValueChange={props.onChange}>
        <SelectTrigger id={props.id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {props.order.map((value) => (
            <SelectItem key={value} value={value}>
              {props.options[value]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

export function UploadCard({ secondsPerWindow, onAdded }: { secondsPerWindow: number; onAdded: (job: Job) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [length, setLength] = useState("30")
  const [overlap, setOverlap] = useState("0.25")
  const [start, setStart] = useState("0:00")
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const startSeconds = parseClock(start)

  const upload = async (files: File[]) => {
    if (!files.length || uploading) return
    if (startSeconds === null) {
      toast.error("Сначала исправьте начало фрагмента")
      return
    }
    setUploading(true)
    for (const file of files) {
      const body = new FormData()
      body.append("file", file)
      body.append("start", String(startSeconds))
      body.append("length", length)
      body.append("overlap", overlap)
      try {
        onAdded(await (await api("", { method: "POST", body })).json())
      } catch (error) {
        toast.error(file.name, { description: message(error) })
      }
    }
    setUploading(false)
  }

  // Files can be dropped anywhere in the window.
  const latest = useRef(upload)
  useEffect(() => {
    latest.current = upload
  })
  useEffect(() => {
    const over = (e: DragEvent) => {
      e.preventDefault()
      setDragging(true)
    }
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragging(false)
    }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      setDragging(false)
      void latest.current([...(e.dataTransfer?.files ?? [])])
    }
    window.addEventListener("dragover", over)
    window.addEventListener("dragleave", leave)
    window.addEventListener("drop", drop)
    return () => {
      window.removeEventListener("dragover", over)
      window.removeEventListener("dragleave", leave)
      window.removeEventListener("drop", drop)
    }
  }, [])

  const seconds = windowCount(Number(length) || 180, Number(overlap)) * secondsPerWindow

  return (
    <Card>
      <CardHeader>
        <CardTitle>Новая песня</CardTitle>
        <CardDescription>MP3, M4A, WAV, FLAC, OGG или AIFF</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            aria-label="Файлы песен"
            accept="audio/*,.mp3,.m4a,.wav,.flac,.ogg,.aiff,.aif"
            onChange={(e) => {
              void upload([...(e.target.files ?? [])])
              e.target.value = ""
            }}
          />
          <Button
            variant="outline"
            disabled={uploading}
            onClick={() => input.current?.click()}
            className={cn("h-24 w-full flex-col gap-1 border-dashed", dragging && "border-primary bg-muted")}
          >
            {uploading ? <Spinner /> : <UploadIcon />}
            {uploading ? "Загружаем" : dragging ? "Отпустите, чтобы загрузить" : "Выберите или перетащите файлы"}
          </Button>
          <Choice id="length" label="Что разделить" value={length} onChange={setLength} options={LENGTHS} order={["15", "30", "60", "0"]} />
          <div className="grid grid-cols-2 gap-3">
            <Field data-invalid={startSeconds === null}>
              <FieldLabel htmlFor="start">Начать с</FieldLabel>
              <Input id="start" value={start} onChange={(e) => setStart(e.target.value)} aria-invalid={startSeconds === null} />
            </Field>
            <Choice id="quality" label="Качество" value={overlap} onChange={setOverlap} options={QUALITY} order={["0.1", "0.25", "0.5"]} />
          </div>
          {startSeconds === null ? (
            <FieldError>Укажите минуты и секунды, например 1:20.</FieldError>
          ) : (
            <FieldDescription>
              {length === "0" ? "Песня на 3 минуты" : "Обработка"} займёт {roughly(seconds)}.
            </FieldDescription>
          )}
        </FieldGroup>
      </CardContent>
    </Card>
  )
}
