import { complete, type DrumSettings } from "@/lib/drum-rules"

const KEY = "stemroom.drum-rules"

/** The drum rules for recordings that have none of their own yet: what the user saved for new ones, or the usual rules. */
export function ownDefaults(): DrumSettings {
  try {
    return { ...complete(JSON.parse(localStorage.getItem(KEY) ?? "null")), keep: [] }
  } catch {
    return complete(null)
  }
}
export const saveDefaults = ({ rules, sticks, apart, absent }: DrumSettings) => localStorage.setItem(KEY, JSON.stringify({ rules, sticks, apart, absent }))
