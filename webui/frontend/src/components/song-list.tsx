import { CircleAlertIcon, CircleCheckIcon, CircleSlashIcon, ClockIcon } from "lucide-react"

import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import type { Job } from "@/lib/api"
import { clock, percent } from "@/lib/format"
import { cn } from "@/lib/utils"

const ICONS = {
  queued: <ClockIcon />,
  running: <Spinner />,
  done: <CircleCheckIcon />,
  cancelled: <CircleSlashIcon />,
  error: <CircleAlertIcon className="text-destructive" />,
}

const describe = (job: Job) =>
  ({
    queued: "В очереди",
    running: job.windows ? `Разделяем, ${percent(job)}%` : "Готовим модель",
    done: `Готово, ${clock(job.duration ?? 0)}`,
    cancelled: "Остановлено",
    error: "Ошибка",
  })[job.status]

export function SongList({ jobs, selected, onSelect }: { jobs: Job[]; selected?: string; onSelect: (id: string) => void }) {
  return (
    <nav aria-label="Песни" className="flex flex-col gap-1">
      {jobs.map((job) => (
        <Item
          key={job.id}
          asChild
          size="sm"
          variant={job.id === selected ? "muted" : "default"}
          className={cn("flex-nowrap text-left hover:bg-muted", job.id === selected && "bg-muted")}
        >
          <button type="button" aria-current={job.id === selected} onClick={() => onSelect(job.id)}>
            <ItemMedia variant="icon">{ICONS[job.status]}</ItemMedia>
            <ItemContent className="min-w-0">
              <ItemTitle className="block w-full truncate" title={job.name}>
                {job.name}
              </ItemTitle>
              <ItemDescription>{describe(job)}</ItemDescription>
            </ItemContent>
          </button>
        </Item>
      ))}
    </nav>
  )
}
