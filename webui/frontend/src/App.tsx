import { useCallback, useEffect, useState } from "react"
import { CircleAlertIcon, PlusIcon, Trash2Icon } from "lucide-react"

import { Choice } from "@/components/controls"
import { NewSong } from "@/components/new-song"
import { report } from "@/lib/report"
import { Song } from "@/components/song"
import { SongStatus } from "@/components/song-status"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { api, getJson, type Job } from "@/lib/api"
import type { Tab } from "@/lib/studio"
import { switchLanguage, text } from "@/lib/text"

const TABS: Tab[] = ["stems", "notes", "practice"]
const tabFromUrl = () => TABS.find((t) => `#${t}` === location.hash) ?? "stems"
const LAST = "stemroom.song"

function Footer() {
  const link = "text-foreground underline underline-offset-2"
  return (
    <footer className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-seam bg-bar px-4 pt-2 pb-18 text-xs text-muted-foreground md:pb-2">
      <span className="text-sm text-foreground">
        {text.powered} <a className={link} href="https://github.com/facebookresearch/DeFormer">Meta DeFormer</a>
      </span>
      <span>
        {text.independent} <a className={link} href="https://creativecommons.org/licenses/by-nc/4.0/">CC BY-NC 4.0</a>
      </span>
      <button type="button" className={`ml-auto cursor-pointer ${link}`} onClick={switchLanguage}>{text.otherLanguage}</button>
    </footer>
  )
}

export default function App() {
  const [jobs, setJobs] = useState<Job[]>()
  const [secondsPerWindow, setSecondsPerWindow] = useState(34)
  const [picked, setPicked] = useState(() => localStorage.getItem(LAST))
  const [offline, setOffline] = useState(false)
  const [tab, setTab] = useState(tabFromUrl)
  const [adding, setAdding] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [exporting, setExporting] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const data = await getJson<{ jobs: Job[]; seconds_per_window: number }>("")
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

  useEffect(() => {
    const hash = () => setTab(tabFromUrl())
    const over = (e: DragEvent) => e.preventDefault()
    const drop = (e: DragEvent) => {
      e.preventDefault()
      const dropped = e.dataTransfer?.files[0]
      if (!dropped) return
      setFile(dropped)
      setAdding(true)
    }
    window.addEventListener("hashchange", hash)
    window.addEventListener("dragover", over)
    window.addEventListener("drop", drop)
    return () => {
      window.removeEventListener("hashchange", hash)
      window.removeEventListener("dragover", over)
      window.removeEventListener("drop", drop)
    }
  }, [])

  const go = (next: Tab) => {
    location.hash = next
    setTab(next)
  }
  const open = (id: string) => {
    localStorage.setItem(LAST, id)
    setPicked(id)
  }
  const job = jobs?.find((j) => j.id === picked) ?? jobs?.find((j) => j.credit) ?? jobs?.[0]
  const ready = job?.status === "done"

  return (
    <div className="flex min-h-dvh flex-col text-[15px]">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-seam bg-bar px-3 py-2 md:px-4">
        <h1 className="font-bold">{text.product}</h1>
        {job && (
          <div className="order-last flex min-w-0 basis-full items-center gap-1 sm:order-none sm:flex-1">
            <Choice label={text.song} className="max-w-60 min-w-0" value={job.id} onChange={open} options={jobs!.map((j) => ({ value: j.id, label: j.name }))} />
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="ghost" size="icon-lg" aria-label={text.deleteTitle} title={text.delete}><Trash2Icon /></Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{text.deleteTitle}</AlertDialogTitle>
                  <AlertDialogDescription>{text.deleteHint(job.name)}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{text.keep}</AlertDialogCancel>
                  <AlertDialogAction variant="destructive" onClick={() => void api(`/${job.id}`, { method: "DELETE" }).then(refresh, report(text.cannotDelete))}>{text.delete}</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            {job.credit && (
              <span className="hidden truncate text-sm text-muted-foreground lg:inline">
                <a className="underline underline-offset-2" href={job.credit.page}>{text.by(job.credit.artist)}</a>, <a className="underline underline-offset-2" href={job.credit.licenseUrl}>{job.credit.license}</a>
              </span>
            )}
          </div>
        )}
        <nav className="order-last flex w-full gap-1 rounded-lg bg-desk p-1 md:order-none md:w-auto">
          {TABS.map((t) => (
            <Button key={t} variant="ghost" className="flex-1 aria-[current=page]:bg-muted" aria-current={t === tab ? "page" : undefined} onClick={() => go(t)}>{text.tabs[t]}</Button>
          ))}
        </nav>
        <Button variant="secondary" size="lg" className="ml-auto md:ml-0" onClick={() => setAdding(true)}><PlusIcon /> <span className="hidden sm:inline">{text.newSong}</span><span className="sr-only sm:hidden">{text.newSong}</span></Button>
        <Button size="lg" disabled={!ready} onClick={() => setExporting(true)}>{text.export}</Button>
        {job?.credit && (
          <p className="w-full text-xs text-muted-foreground lg:hidden">
            <a className="underline" href={job.credit.page}>{text.by(job.credit.artist)}</a>, <a className="underline" href={job.credit.licenseUrl}>{job.credit.license}</a>
          </p>
        )}
      </header>
      <main className="flex min-w-0 flex-1 flex-col">
        {offline && (
          <Alert variant="destructive" className="rounded-none border-x-0">
            <CircleAlertIcon />
            <AlertTitle>{text.offline}</AlertTitle>
            <AlertDescription>{text.offlineHint}</AlertDescription>
          </Alert>
        )}
        {job && ready && <Song key={job.id} job={job} tab={tab} onTab={go} exporting={exporting} onExporting={setExporting} onChanged={refresh} />}
        {job && !ready && <SongStatus job={job} secondsPerWindow={secondsPerWindow} onChanged={refresh} />}
        {jobs?.length === 0 && (
          <div className="mx-auto my-[14vh] grid max-w-md justify-items-center gap-3 px-4 text-center">
            <h2 className="text-2xl font-semibold">{text.noSongs}</h2>
            <p className="text-muted-foreground">{text.noSongsHint}</p>
            <Button size="lg" onClick={() => setAdding(true)}>{text.newSong}</Button>
          </div>
        )}
      </main>
      <Footer />
      <NewSong open={adding} onOpenChange={setAdding} file={file} onFile={setFile} secondsPerWindow={secondsPerWindow} onAdded={(added) => { open(added.id); if (added.kind === "drums") go("notes"); void refresh() }} />
    </div>
  )
}
