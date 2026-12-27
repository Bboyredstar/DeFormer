import { useEffect, useState } from "react"
import { CircleAlertIcon, CircleSlashIcon, DownloadIcon, SquareIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"

import { Mixer } from "@/components/mixer"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { api, downloadUrl, message, type Job, type SongData } from "@/lib/api"
import { percent, roughly } from "@/lib/format"

function DeleteButton({ job, onChanged }: { job: Job; onChanged: () => void }) {
  const remove = async () => {
    try {
      await api(`/${job.id}`, { method: "DELETE" })
      onChanged()
    } catch (error) {
      toast.error("Не удалось удалить", { description: message(error) })
    }
  }
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline">
          <Trash2Icon />
          Удалить
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Удалить песню?</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            «{job.name}» и её дорожки удалятся с этого компьютера. Исходный файл, который вы загружали, останется на месте.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Оставить</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={remove}>
            Удалить
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function Processing({ job, secondsPerWindow, stopping }: { job: Job; secondsPerWindow: number; stopping: boolean }) {
  const waiting = job.status === "queued"
  return (
    <Card>
      <CardHeader>
        <CardTitle>{waiting ? "В очереди" : job.windows ? `Разделяем на дорожки, ${percent(job)}%` : "Готовим модель"}</CardTitle>
        <CardDescription>
          {stopping
            ? "Остановится, когда досчитается текущий отрезок. Обычно это меньше минуты."
            : waiting
            ? "Песни обрабатываются по одной."
            : job.windows
              ? `Осталось ${roughly((job.windows - job.done) * secondsPerWindow)}. Вкладку можно закрыть, обработка продолжится.`
              : "Это займёт несколько секунд."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Progress value={percent(job)} aria-label="Ход обработки" className="h-2" />
      </CardContent>
    </Card>
  )
}

function Result({ id }: { id: string }) {
  const [song, setSong] = useState<SongData>()
  const [error, setError] = useState("")
  useEffect(() => {
    let stale = false
    api(`/${id}`)
      .then((r) => r.json())
      .then((data) => !stale && setSong(data))
      .catch((e) => !stale && setError(message(e)))
    return () => {
      stale = true
    }
  }, [id])
  if (error)
    return (
      <Alert variant="destructive">
        <CircleAlertIcon />
        <AlertTitle>Не удалось открыть дорожки</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    )
  return song ? <Mixer song={song} /> : <Spinner />
}

export function SongView({ job, secondsPerWindow, onChanged }: { job: Job; secondsPerWindow: number; onChanged: () => void }) {
  const [requested, setStopping] = useState(false)
  const stopping = requested || !!job.cancel
  const active = job.status === "queued" || job.status === "running"
  const stop = async () => {
    setStopping(true)
    try {
      await api(`/${job.id}/cancel`, { method: "POST" })
      onChanged()
    } catch (error) {
      setStopping(false)
      toast.error("Не удалось остановить", { description: message(error) })
    }
  }
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="min-w-0 flex-1 basis-64 text-2xl font-semibold tracking-tight wrap-anywhere">{job.name}</h1>
        <div className="flex gap-2">
          {job.status === "done" && (
            <Button asChild>
              <a href={downloadUrl(job.id, "all")}>
                <DownloadIcon />
                Скачать все
              </a>
            </Button>
          )}
          {active ? (
            <Button variant="outline" onClick={stop} disabled={stopping}>
              {stopping ? <Spinner /> : <SquareIcon />}
              {stopping ? "Останавливаем" : "Остановить"}
            </Button>
          ) : (
            <DeleteButton job={job} onChanged={onChanged} />
          )}
        </div>
      </header>
      {active && <Processing job={job} secondsPerWindow={secondsPerWindow} stopping={stopping} />}
      {job.status === "done" && <Result id={job.id} />}
      {job.status === "cancelled" && (
        <Alert>
          <CircleSlashIcon />
          <AlertTitle>Обработка остановлена</AlertTitle>
          <AlertDescription>Чтобы начать заново, загрузите песню ещё раз.</AlertDescription>
        </Alert>
      )}
      {job.status === "error" && (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>Не удалось разделить песню</AlertTitle>
          <AlertDescription>{job.error}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}
