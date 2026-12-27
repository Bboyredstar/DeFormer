import { useCallback, useEffect, useState } from "react"
import { AudioLinesIcon, CircleAlertIcon } from "lucide-react"

import { SongList } from "@/components/song-list"
import { SongView } from "@/components/song-view"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { UploadCard } from "@/components/upload-card"
import { api, type Job } from "@/lib/api"

export default function App() {
  const [jobs, setJobs] = useState<Job[]>()
  const [secondsPerWindow, setSecondsPerWindow] = useState(34)
  const [picked, setPicked] = useState<string>()
  const [offline, setOffline] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const data = await (await api("")).json()
      setJobs(data.jobs)
      setSecondsPerWindow(data.seconds_per_window)
      setOffline(false)
    } catch {
      setOffline(true)
    }
  }, [])

  useEffect(() => {
    const first = setTimeout(refresh)
    const timer = setInterval(refresh, 1500)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [refresh])

  const job = jobs?.find((j) => j.id === picked) ?? jobs?.[0]

  return (
    <div className="mx-auto grid min-h-svh max-w-7xl content-start gap-6 p-4 md:grid-cols-[19rem_minmax(0,1fr)] md:p-6">
      <aside className="flex min-w-0 flex-col gap-4">
        <div className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <AudioLinesIcon className="size-5" />
          DeFormer
        </div>
        <UploadCard
          secondsPerWindow={secondsPerWindow}
          onAdded={(added) => {
            setPicked(added.id)
            void refresh()
          }}
        />
        {!!jobs?.length && <SongList jobs={jobs} selected={job?.id} onSelect={setPicked} />}
      </aside>
      <main className="flex min-w-0 flex-col gap-5">
        {offline && (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>Нет связи с сервером</AlertTitle>
            <AlertDescription>Запустите webui/server.py, страница подключится сама.</AlertDescription>
          </Alert>
        )}
        {job && <SongView key={job.id} job={job} secondsPerWindow={secondsPerWindow} onChanged={refresh} />}
        {jobs?.length === 0 && (
          <Empty className="min-h-80 border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <AudioLinesIcon />
              </EmptyMedia>
              <EmptyTitle>Пока нет песен</EmptyTitle>
              <EmptyDescription>
                Загрузите трек, и он разложится на 12 дорожек: вокал, ударные, бас, гитары и другие партии.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </main>
    </div>
  )
}
