/**
 * Folders inside a theme, one or two levels deep. They belong to that theme in that one level-one folder only:
 * Instagram Reels / Anime / Some Series / Her is in no other folder called Anime.
 */
import type { Item } from './types'

/** A place in the library from the top: level-one folder, theme, and then one or two names. */
export type At = string[]
/** Level-one folder, theme and two more. */
export const DEEPEST = 4

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
export const sameAt = (a: At, b: At) => a.length === b.length && a.every((n, i) => same(n, b[i]))
/** True for a place and everything below it. */
export const isIn = (at: At, place: At) => place.length >= at.length && at.every((n, i) => same(n, place[i]))
export const atOf = (i: Pick<Item, 'folder' | 'theme' | 'sub'>): At => [i.folder, i.theme, ...(i.sub ?? [])]

/** Every folder inside a theme: those the user made, also while empty, and those that files are in. A folder comes before what is in it. */
export function allInside(made: At[], items: Pick<Item, 'folder' | 'theme' | 'sub' | 'files'>[]): At[] {
  const all = new Map<string, At>()
  const add = (at: At) => { for (let n = 3; n <= Math.min(at.length, DEEPEST); n++) { const key = at.slice(0, n).join('/').toLowerCase(); if (!all.has(key)) all.set(key, at.slice(0, n)) } }
  made.forEach(add)
  for (const i of items) if (i.sub?.length && i.files.length) add(atOf(i))
  return [...all.values()].sort((a, b) => a.join('/').localeCompare(b.join('/'), undefined, { numeric: true }))
}
/** The folders directly in a place. */
export const childrenOf = (all: At[], at: At) => all.filter((p) => p.length === at.length + 1 && isIn(at, p))
/** Everything below a place, as names for the user and for Gemini. */
export const below = (all: At[], at: At) => all.filter((p) => p.length > at.length && isIn(at, p))
