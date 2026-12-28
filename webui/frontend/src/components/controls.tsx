import type { ComponentProps, ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"

export type Option = { value: string; label: string; disabled?: boolean }

export function Choice(props: { label: string; value: string; options: Option[]; onChange: (value: string) => void; id?: string; className?: string; disabled?: boolean; placeholder?: string }) {
  return (
    <Select value={props.value} onValueChange={props.onChange} disabled={props.disabled}>
      <SelectTrigger id={props.id} aria-label={props.label} className={cn("min-h-9 bg-well", props.className)}>
        <SelectValue placeholder={props.placeholder} />
      </SelectTrigger>
      <SelectContent>
        {props.options.map((o) => (
          <SelectItem key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** A button that stays pressed. */
export function Switch({ on, className, ...props }: { on: boolean } & ComponentProps<typeof Button>) {
  return (
    <Button
      variant="secondary"
      size="lg"
      aria-pressed={on}
      className={cn("aria-pressed:bg-primary aria-pressed:text-primary-foreground", className)}
      {...props}
    />
  )
}

export function Check(props: { checked: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
        className="mt-px size-5 shrink-0 accent-cycle"
      />
      {props.children}
    </label>
  )
}

export const Tools = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-2 px-3 py-3 md:px-4">{children}</div>
)
