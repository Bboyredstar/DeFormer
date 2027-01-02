import type { Stem } from "@/lib/api"
import { text } from "@/lib/text"

const COLORS: Record<string, string> = {
  drums: "#d9773f", bass: "#4f86e0", vocals: "#cf5f93", piano: "#3f9f78", ac_guitar: "#b99a35", e_guitar: "#cc5b50",
  wind: "#7f9f3d", pitched_perc: "#8d74d6", keys: "#3d9f98", sitar: "#a67f45", sfx: "#7f8897", strings: "#a767c4",
}
export const stemColor = (name: string) => COLORS[name] ?? "#7f8897"
export const stemLabel = (name: string) => text.stems[name] ?? name

/** A recording of one instrument has no leakage, however quiet it is. Otherwise: leakage from louder stems stays about 23 dB below the loudest one; Dettato invents notes in it. */
export const isSilent = (stem: Stem, all: Stem[]) => all.length > 1 && stem.db < Math.max(-50, Math.max(...all.map((s) => s.db)) - 23)
export const canNotate = (stem: Stem, all: Stem[]) => !isSilent(stem, all)
