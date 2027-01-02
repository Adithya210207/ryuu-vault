/**
 * Plays songs one after the other. On the phone Android's own player does the work (PlayerService), because a page is
 * silenced when the screen goes off; on Windows the page plays them itself. Both are steered from here in the same way.
 */
import { useSyncExternalStore } from 'react'
import { isSong } from './albums'
import { db } from './db'
import { native, onPhone } from './native'
import { everything, say, subscribe } from './store'
import { PHONE, type Item } from './types'

export type Loop = 'off' | 'all' | 'one'
export type PlayState = { songs: string[]; index: number; playing: boolean; at: number; length: number; shuffle: boolean; loop: Loop; /** When the music stops by itself: a time, -1 after this song, 0 never. */ sleep: number }

let state: PlayState = { songs: [], index: 0, playing: false, at: 0, length: 0, shuffle: false, loop: 'off', sleep: 0 }
/** When `at` was true, so the time can be shown in between. */
let told = Date.now()
const listeners = new Set<() => void>()
function set(more: Partial<PlayState>) {
  state = { ...state, ...more }
  told = Date.now()
  listeners.forEach((l) => l())
}
export const getPlayer = () => state
export const usePlayer = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, getPlayer)
export const timeNow = () => Math.min(state.length || Infinity, state.at + (state.playing ? (Date.now() - told) / 1000 : 0))

const find = (id?: string) => everything().find((i) => i.id === id)
export const current = () => find(state.songs[state.index])
const fileOf = (i: Item) => i.files.find((f) => f.mime.startsWith('audio/')) ?? i.files[0]
/** Songs are called "Artist - Title"; the artist has a line of its own. */
export const songName = (i: Item) => (i.creator && i.title.startsWith(`${i.creator} - `) ? i.title.slice(i.creator.length + 3) : i.title)
const forPhone = (i: Item) => ({ id: i.id, path: fileOf(i).path, title: songName(i), artist: i.creator ?? '' })

const keepHabits = () => void db.put('misc', 'player', { shuffle: state.shuffle, loop: state.loop })

// ---- Windows: the page plays

let sound: HTMLAudioElement | undefined
/** The order songs are played in: as listed, or shuffled with the current one first. */
let order: number[] = []
let failures = 0
function mix() {
  const rest = state.songs.map((_, i) => i).filter((i) => i !== state.index)
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]] }
  order = state.shuffle ? [state.index, ...rest] : state.songs.map((_, i) => i)
}
let turn = 0
async function load(index: number, play = true) {
  const mine = ++turn
  const item = find(state.songs[index])
  set({ index, at: 0, length: item?.seconds ?? 0, playing: play })
  if (!item || !sound) return
  const { url } = await native.address({ path: fileOf(item).path })
  // Another song was chosen in the meantime.
  if (mine !== turn) return
  sound.src = url
  if (play) await sound.play().catch(() => undefined)
  const art = (await db.get<string>('thumbs', item.id)) ?? ''
  if (navigator.mediaSession && state.songs[state.index] === item.id) navigator.mediaSession.metadata = new MediaMetadata({ title: songName(item), artist: item.creator ?? '', artwork: art.startsWith('data:') ? [{ src: art }] : [] })
}
/** The next one in order, or undefined at the end of a list that is not repeated. */
function step(by: 1 | -1, wrap: boolean): number | undefined {
  const to = order.indexOf(state.index) + by
  if (to >= 0 && to < order.length) return order[to]
  if (!wrap || !order.length) return undefined
  if (by > 0 && state.shuffle) { mix(); return order[order.length > 1 ? 1 : 0] }
  return by > 0 ? order[0] : order.at(-1)
}
function ended() {
  if (state.sleep < 0) { set({ playing: false, at: 0, sleep: 0 }); sound!.currentTime = 0; return }
  if (state.loop === 'one') { sound!.currentTime = 0; void sound!.play(); return }
  const to = step(1, state.loop === 'all')
  if (to === undefined) { set({ playing: false, at: 0 }); sound!.currentTime = 0 } else void load(to)
}
function broken() {
  if (!sound?.src || !state.songs.length) return
  const item = current()
  say(item && fileOf(item).path.startsWith(PHONE) ? 'That song is on your phone, which did not answer.' : 'That song could not be played.')
  const to = step(1, state.loop === 'all')
  if (++failures < state.songs.length && to !== undefined) void load(to); else set({ playing: false })
}

// ---- for everyone

/** Starts a list of songs, at one of them, or anywhere when it is shuffled. */
export async function playSongs(items: Item[], first?: Item, shuffle = state.shuffle) {
  const songs = items.filter(isSong)
  if (!songs.length) return
  const index = first ? Math.max(0, songs.findIndex((i) => i.id === first.id)) : shuffle ? Math.floor(Math.random() * songs.length) : 0
  set({ songs: songs.map((i) => i.id), index, shuffle, at: 0, length: songs[index].seconds ?? 0, playing: true })
  keepHabits()
  failures = 0
  if (!onPhone) { mix(); await load(index); return }
  await picture(songs[index])
  await native.playSongs({ songs: songs.map(forPhone), index, shuffle, loop: state.loop }).catch((e: Error) => { say(e.message); set({ playing: false }) })
  for (const i of songs) await picture(i)
}
const pictured = new Set<string>()
/** The lock screen shows the song's picture, which only the page has. */
async function picture(i: Item) {
  const key = `${i.id} ${i.pictured}`
  if (!i.pictured || pictured.has(key)) return
  pictured.add(key)
  const data = (await db.get<string>('thumbs', i.id))?.split(',')[1]
  if (data) await native.playPicture({ id: i.id, data }).catch(() => undefined)
}

const act = (what: string, value?: unknown) => void native.playAct({ what, value }).catch(() => undefined)
export function toggle() {
  const play = !state.playing
  if (!play) set({ at: timeNow(), playing: false }); else set({ playing: true })
  if (onPhone) act(play ? 'play' : 'pause')
  else if (play) void sound?.play().catch(() => undefined)
  else sound?.pause()
}
export const pause = () => { if (state.playing) toggle() }
export function next() { if (onPhone) act('next'); else { const to = step(1, state.loop !== 'off'); if (to !== undefined) void load(to) } }
export function previous() {
  if (onPhone) { act('previous'); return }
  const to = timeNow() > 4 ? undefined : step(-1, state.loop !== 'off')
  if (to === undefined) seek(0); else void load(to)
}
/** The song before this one, also in the middle of it. */
export function before() { seek(0); previous() }
/** Goes on with another song of the list that is on, or with that song's own folder. */
export function goTo(item: Item, around: Item[]) {
  const at = state.songs.indexOf(item.id)
  if (at >= 0) jump(at); else void playSongs(around, item)
}
export function jump(index: number) { if (onPhone) act('jump', index); else { void load(index); if (state.shuffle) mix() } }
export function seek(at: number) { set({ at }); if (onPhone) act('seek', at); else if (sound) sound.currentTime = at }
export function setShuffle(shuffle: boolean) { set({ shuffle, at: timeNow() }); keepHabits(); if (onPhone) act('shuffle', shuffle); else mix() }
/** Off, then the whole list, then only this song. */
export function nextLoop() {
  const loop: Loop = state.loop === 'off' ? 'all' : state.loop === 'all' ? 'one' : 'off'
  set({ loop, at: timeNow() }); keepHabits(); if (onPhone) act('loop', loop)
}
let bedtime: ReturnType<typeof setTimeout> | undefined
/** Minutes until the music stops, -1 after this song, 0 to forget it. */
export function setSleep(minutes: number) {
  set({ sleep: minutes > 0 ? Date.now() + minutes * 60_000 : minutes, at: timeNow() })
  if (onPhone) { act('sleep', minutes); return }
  clearTimeout(bedtime)
  if (minutes > 0) bedtime = setTimeout(() => { pause(); set({ sleep: 0, at: timeNow() }) }, minutes * 60_000)
}
export function stop() {
  clearTimeout(bedtime)
  if (onPhone) act('stop')
  else if (sound) { sound.pause(); sound.removeAttribute('src'); sound.load() }
  set({ songs: [], index: 0, playing: false, at: 0, length: 0, sleep: 0 })
}

/** Songs that were moved or deleted while they are in the list. */
let places = new Map<string, string>()
function follow() {
  if (!state.songs.length) { places.clear(); return }
  const now = new Map<string, string>()
  const all = new Map(everything().map((i) => [i.id, i]))
  for (const id of state.songs) {
    const item = all.get(id)
    if (item?.files.length) {
      now.set(id, `${fileOf(item).path}|${item.title}`)
      if (onPhone && places.has(id) && places.get(id) !== now.get(id)) void native.playMoved(forPhone(item)).catch(() => undefined)
    }
  }
  const gone = state.songs.filter((id) => !now.has(id))
  places = now
  if (!gone.length) return
  const was = state.songs[state.index]
  if (onPhone) gone.forEach((id) => void native.playDropped({ id }).catch(() => undefined))
  const songs = state.songs.filter((id) => now.has(id))
  if (!songs.length) { stop(); return }
  const index = Math.max(0, songs.includes(was) ? songs.indexOf(was) : Math.min(state.index, songs.length - 1))
  set({ songs, index, at: timeNow() })
  if (!onPhone) { mix(); if (!songs.includes(was)) void load(index, state.playing) }
}

export async function startPlayer() {
  const habits = await db.get<Pick<PlayState, 'shuffle' | 'loop'>>('misc', 'player')
  if (habits) set(habits)
  subscribe(follow)
  // A video with sound takes over.
  document.addEventListener('play', (e) => { if (e.target instanceof HTMLVideoElement && !e.target.muted) pause() }, true)
  if (onPhone) {
    const take = (now: PlayState & { problem?: string }) => {
      const { problem, ...more } = now
      // Without songs Android knows nothing about the user's habits.
      set(more.songs.length ? more : { songs: [], index: 0, playing: false, at: 0, length: 0, sleep: 0 })
      if (problem) say(problem)
    }
    native.addListener('player', take)
    const ask = () => void native.playState().then(take, () => undefined)
    ask()
    // The page hears nothing while it sleeps, so it asks when it is looked at again.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') ask() })
    return
  }
  sound = new Audio()
  sound.preload = 'auto'
  sound.addEventListener('ended', ended)
  sound.addEventListener('error', broken)
  sound.addEventListener('playing', () => { failures = 0; set({ playing: true, at: sound!.currentTime }) })
  sound.addEventListener('durationchange', () => { if (Number.isFinite(sound!.duration)) set({ length: sound!.duration, at: sound!.currentTime }) })
  sound.addEventListener('seeked', () => set({ at: sound!.currentTime }))
  // The play button on keyboards and headphones.
  const keys: [MediaSessionAction, () => void][] = [['play', () => { if (!state.playing) toggle() }], ['pause', pause], ['nexttrack', next], ['previoustrack', previous]]
  for (const [key, work] of keys) navigator.mediaSession?.setActionHandler(key, work)
}
