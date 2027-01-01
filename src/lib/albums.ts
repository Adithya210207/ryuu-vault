/** Albums are lists of songs. A song in an album stays where it is; nothing is copied or moved. */
import { useSyncExternalStore } from 'react'
import { db } from './db'
import { safeName } from './names'
import { SONGS } from './sources'
import { everything, whenSongs } from './store'
import type { Item } from './types'

/** `folder` is where the album is shown; its songs can come from anywhere. */
export type Album = { id: string; name: string; folder: string; songs: string[]; made: number }

let albums: Album[] = []
const listeners = new Set<() => void>()
async function keep(next: Album[]) {
  albums = next
  listeners.forEach((l) => l())
  await db.put('misc', 'albums', next)
}
export const getAlbums = () => albums
export const useAlbums = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, getAlbums)
export async function startAlbums() { albums = (await db.get<Album[]>('misc', 'albums')) ?? []; listeners.forEach((l) => l()) }
let started: Promise<void> | undefined
/** Also used by the page that works while the app is closed, where nothing has been read yet. */
const ready = () => (started ??= startAlbums())
export const albumsReady = ready
/** Albums from a backup; one that is there already gets the songs it lacks. */
export async function bringAlbums(more: Album[]) {
  await ready()
  for (const a of more) {
    const old = albums.find((b) => b.id === a.id || (b.folder === a.folder && b.name.toLowerCase() === a.name.toLowerCase()))
    if (old) await setSongs(old.id, [...old.songs, ...a.songs]); else await keep([...albums, a])
  }
}
whenSongs(async (name, songs) => {
  await ready()
  const good = safeName(name, 40) || 'Spotify'
  const old = albums.find((a) => a.folder === SONGS && a.name.toLowerCase() === good.toLowerCase())
  if (old) await setSongs(old.id, [...old.songs, ...songs]); else await addAlbum(SONGS, good, songs)
}, (gone, kept) => void ready().then(() => { if (albums.some((a) => a.songs.includes(gone))) return keep(albums.map((a) => ({ ...a, songs: [...new Set(a.songs.map((s) => (s === gone ? kept : s)))] }))) }))

export const isSong = (i: Item) => i.kind === 'audio' && i.files.length > 0 && !i.masked
/** In the album's order. Songs that were deleted since are left out. */
export function songsIn(album: Album): Item[] {
  const all = new Map(everything().map((i) => [i.id, i]))
  return album.songs.flatMap((id) => { const i = all.get(id); return i && isSong(i) ? [i] : [] })
}

const taken = (folder: string, name: string, but?: string) => albums.some((a) => a.folder === folder && a.id !== but && a.name.toLowerCase() === name.toLowerCase())
/** Gives the new album's id, or what is wrong with the name. */
export async function addAlbum(folder: string, name: string, songs: string[] = []): Promise<{ id?: string; problem?: string }> {
  const good = safeName(name, 40)
  if (!good) return { problem: 'Type a name for the album.' }
  if (taken(folder, good)) return { problem: `There is already an album called ${good}.` }
  const id = crypto.randomUUID()
  await keep([...albums, { id, name: good, folder, songs, made: Date.now() }])
  return { id }
}
export async function renameAlbum(id: string, name: string): Promise<string | undefined> {
  const album = albums.find((a) => a.id === id)
  const good = safeName(name, 40)
  if (!album || !good) return 'Type a name for the album.'
  if (taken(album.folder, good, id)) return `There is already an album called ${good}.`
  await keep(albums.map((a) => (a.id === id ? { ...a, name: good } : a)))
  return undefined
}
export const removeAlbum = (id: string) => keep(albums.filter((a) => a.id !== id))
export const setSongs = (id: string, songs: string[]) => keep(albums.map((a) => (a.id === id ? { ...a, songs: [...new Set(songs)] } : a)))
export const addSong = (id: string, song: string) => setSongs(id, [...(albums.find((a) => a.id === id)?.songs ?? []), song])
/** One place up or down. */
export function shift(id: string, song: string, by: 1 | -1) {
  const songs = [...(albums.find((a) => a.id === id)?.songs ?? [])]
  const from = songs.indexOf(song)
  const to = from + by
  if (from < 0 || to < 0 || to >= songs.length) return Promise.resolve()
  ;[songs[from], songs[to]] = [songs[to], songs[from]]
  return setSongs(id, songs)
}
