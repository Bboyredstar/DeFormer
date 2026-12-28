/** How the Notes view of one stem was left: compact or not, and which suggestions the user does not want. */
export type CompactView = { on: boolean; left: string[] }

const key = (song: string, stem: string) => `stemroom.compact.${song}.${stem}`

export function loadCompact(song: string, stem: string): CompactView {
  try {
    const saved = JSON.parse(localStorage.getItem(key(song, stem)) ?? "null")
    return { on: saved?.on === true, left: Array.isArray(saved?.left) ? saved.left : [] }
  } catch {
    return { on: false, left: [] }
  }
}
export const saveCompact = (song: string, stem: string, view: CompactView) => localStorage.setItem(key(song, stem), JSON.stringify(view))
export const isCompact = (song: string, stem: string | undefined) => !!stem && loadCompact(song, stem).on
