/** In which order files are shown, and which file lies beside which. */
import { atOf, sameAt } from './inside'
import type { Item } from './types'

const sizeOf = (i: Item) => i.files.reduce((n, f) => n + f.size, 0)
export const SORTS: Record<string, [string, (a: Item, b: Item) => number]> = {
  new: ['Newest first', (a, b) => b.added - a.added],
  old: ['Oldest first', (a, b) => a.added - b.added],
  name: ['Name, A to Z', (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true })],
  big: ['Largest first', (a, b) => sizeOf(b) - sizeOf(a)],
  long: ['Longest first', (a, b) => (b.seconds ?? 0) - (a.seconds ?? 0)],
}
export const sortNow = () => globalThis.localStorage?.getItem('ryuu-sort') ?? 'new'
export const inOrder = (items: Item[], sort = sortNow()) => [...items].sort((SORTS[sort] ?? SORTS.new)[1])
/** What lies in the same folder as a file, in the order the folder shows it. */
export const sameFolder = (items: Item[], item: Item) => inOrder(items.filter((i) => sameAt(atOf(i), atOf(item))))

/** The list a file was opened from, such as a folder, Favourites or search results, and the file of it that is open. */
let trail: { ids: string[]; id: string } | undefined
export const opened = (ids: string[], id: string) => { trail = { ids, id } }

export type Beside = { before?: Item; after?: Item; /** The open file is number `at` of `of`. */ at: number; of: number; ids: string[] }
/** The files before and after an open one. Without a list it was opened from, its folder counts. Locked files are passed over. */
export function beside(items: Item[], item: Item): Beside {
  const all = new Map(items.map((i) => [i.id, i]))
  const from = trail?.id === item.id && trail.ids.includes(item.id) ? trail.ids.flatMap((id) => all.get(id) ?? []) : sameFolder(items, item)
  const list = from.filter((i) => i.id === item.id || (i.files.length && !i.masked))
  const n = list.findIndex((i) => i.id === item.id)
  return n < 0 ? { at: 0, of: 0, ids: [] } : { before: list[n - 1], after: list[n + 1], at: n + 1, of: list.length, ids: list.map((i) => i.id) }
}

/** What a finger wanted: 1 for the next file (finger to the left), -1 for the one before, 0 for neither. */
export function swiped(dx: number, dy: number, ms: number, width: number): 1 | -1 | 0 {
  const far = Math.abs(dx)
  if (far < Math.abs(dy) * 1.2) return 0
  return far > Math.min(110, width * 0.25) || (far > 36 && far / Math.max(1, ms) > 0.45) ? (dx < 0 ? 1 : -1) : 0
}
