/** The library: what is saved, what is being fetched, and where every file belongs. */
import { useSyncExternalStore } from 'react'
import { db } from './db'
import { explain, fetchList, fetchMedia, fetchSong, findSong, look, type Preview, type SongList } from './engine'
import { chooseModel, chosenModel, fitting, forgetLimits, GeminiProblem, limitedUntil, notesIn, onlyRefused, patiently, readFile, recipe, rehome, wholePrompt, STAY, transcribe, type Input, type Reading } from './gemini'
import { brokenOff, callsOut, placeFor, safeName, usefulName } from './names'
import { findProject, forAssistants } from './github'
import { nameKey, tidy } from './repeats'
import { addMissed, asSkill, CODING, leftOut, looksMissed, maybeSkills, missing, pluginsOut, sortOut, withChoices, withoutPieces, withProjects } from './notes'
import { allInside, atOf, below, childrenOf, DEEPEST, isIn, sameAt, type At } from './inside'
import { inBackground, native, onPhone, type Ask, type Loose, type Shared } from './native'
import { FILES, findLinks, isSound, MAIN_FOLDERS, OLD_FOLDERS, SONGS, readLink, type Link } from './sources'
import { FAVOURITES, FIRST_SONG_THEMES, FIRST_THEMES, isLinked, onThePhone, UNSORTED, type AiNote, type Check, type Item, type Kind, type Moved, type SavedFile, type SongChoice, type Texts, type Want } from './types'

type State = {
  ready: boolean; items: Item[]; themes: string[]
  /** The themes of the Spotify folder. */
  songThemes: string[]
  /** Private files open only with the phone's own lock. `unlocked` lasts until Ryuu has been out of sight for a minute. */
  lock: boolean; unlocked: boolean
  /** On the laptop: what is on the connected phone. Shown with the rest, but never changed from here. */
  phone: Item[]; link?: { name: string; near: boolean; problem?: string }
  /** While the backup of the phone is on: how many files still have to come over. */
  backup?: { left: number; total: number; problem?: string }
  /** Level-one folders the user made; the others appear by themselves. */
  folders: string[]; progress: Record<string, number>
  /** Folders the user made inside a theme. */
  inside: At[]
  keySaved: boolean
  /** The Gemini model the user chose; '' is Auto. */
  model: string
  /** When Gemini's limit is expected back, while files are waiting for it. */
  refresh?: number
  /** The new folder or theme being filled right now, and the last one that was. */
  checking?: string; moved?: Moved
  message?: { text: string; item?: string; at: number }
}
let state: State = { ready: false, items: [], phone: [], themes: FIRST_THEMES, songThemes: FIRST_SONG_THEMES, folders: [], inside: [], lock: false, unlocked: false, progress: {}, keySaved: false, model: '' }
const listeners = new Set<() => void>()
function set(change: Partial<State>) {
  state = { ...state, ...change }
  listeners.forEach((l) => l())
}
export const getState = () => state
export const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const useStore = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, getState)
let all: { items: Item[]; phone: Item[]; hide: boolean; both: Item[] } | undefined
const mask = (i: Item): Item => ({ id: i.id, key: i.key, folder: i.folder, theme: i.theme, sub: i.sub, kind: i.kind, title: 'Private file', summary: '', tags: [], notes: [], files: i.files.map((f) => ({ ...f, path: '' })), private: true, masked: true, status: i.status, added: i.added })
/** This device's files and the phone's together. A file that is on both counts once, as the one that is here. */
export function everything(): Item[] {
  const { items, phone } = state
  const hide = state.lock && !state.unlocked
  if (!phone.length && !hide) return items
  if (all?.items !== items || all.phone !== phone || all.hide !== hide) {
    const here = new Set(items.flatMap((i) => i.files.map((f) => f.hash)))
    all = { items, phone, hide, both: [...(hide ? items.map((i) => (i.private ? mask(i) : i)) : items), ...phone.filter((i) => !i.files.every((f) => here.has(f.hash)))].sort((a, b) => b.added - a.added) }
  }
  return all.both
}
export const useEverything = () => ({ ...useStore(), items: everything() })
export const setPhone = (more: Partial<Pick<State, 'phone' | 'link' | 'backup'>>) => set(more)

let telling: ReturnType<typeof setTimeout> | undefined
/** On the phone: a connected laptop will ask for what is new. */
function tellLaptop() {
  if (!onPhone && !inBackground) return
  clearTimeout(telling)
  telling = setTimeout(() => void native.changed().catch(() => undefined), 500)
}

export const useProgress = (id: string) => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => state.progress[id])
export const say = (text: string, item?: string) => set({ message: { text, item, at: Date.now() } })
/** Songs have their own themes; everything else shares the general ones. */
const themesIn = (songs: boolean) => (songs ? state.songThemes : state.themes)
export const themesFor = (folder: string) => themesIn(folder === SONGS)
/** A theme that still makes sense in another folder. */
const themeIn = (folder: string, theme: string) => (theme === UNSORTED || themesFor(folder).includes(theme) ? theme : 'Other')
export const itemOf = (id: string) => state.items.find((i) => i.id === id)

const newId = () => crypto.randomUUID()
const endingOf = (name: string) => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? ''
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Undefined when the item was deleted in the meantime: late results are then dropped. */
async function change(id: string, more: Partial<Item>): Promise<Item | undefined> {
  const old = itemOf(id)
  if (!old) return undefined
  const item = { ...old, ...more, changed: Date.now() }
  set({ items: state.items.map((i) => (i.id === id ? item : i)) })
  await db.put('items', id, item)
  tellLaptop()
  return item
}

async function addItem(more: Partial<Item> & Pick<Item, 'key' | 'folder'>): Promise<Item> {
  const item: Item = { id: newId(), theme: UNSORTED, kind: 'video', title: 'New file', summary: '', tags: [], notes: [], files: [], status: 'waiting', added: Date.now(), ...more }
  set({ items: [item, ...state.items] })
  await db.put('items', item.id, item)
  return item
}

async function forget(id: string) {
  set({ items: state.items.filter((i) => i.id !== id) })
  await Promise.all([db.remove('items', id), db.remove('texts', id), db.remove('thumbs', id)])
  tellLaptop()
}

// ---- one thing at a time: two moves at once could pick the same name

let moving: Promise<unknown> = Promise.resolve()
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = moving.then(work, work)
  moving = next.catch(() => undefined)
  return next
}

/** Finds a free name and puts the file there, stepping past files Ryuu does not know about. */
async function settle(folder: string, theme: string, sub: string[] | undefined, name: string, ending: string, part: number | undefined, own: string | undefined, act: (path: string) => Promise<void>): Promise<string> {
  const used = new Set(state.items.flatMap((i) => i.files.map((f) => f.path.toLowerCase())))
  if (own) used.delete(own.toLowerCase())
  for (;;) {
    const path = placeFor(folder, theme, name, ending, (p) => used.has(p.toLowerCase()), part, sub)
    // Only other capitals: to the device that is the same place, and the file would be in its own way.
    if (own && same(path, own)) return own
    try { await act(path); return path } catch (e) {
      if (!/already exists/i.test(String((e as Error)?.message))) throw e
      used.add(path.toLowerCase())
    }
  }
}

/**
 * Moves an item's files to match its folder, theme and title. In another theme it is in no folder inside that, unless `more` names one.
 * The user's own files stay where they are:
 * their folder and theme exist only in Ryuu, unless `bring` says the user wants them moved in.
 */
function arrange(id: string, theme: string, title: string, more: Partial<Item> = {}, bring = false): Promise<Item | undefined> {
  return inTurn(async () => {
    const item = itemOf(id)
    if (!item) return undefined
    const folder = more.folder ?? item.folder
    const stays = folder === item.folder && theme === item.theme
    const sub = 'sub' in more ? more.sub : stays ? item.sub : undefined
    const files: SavedFile[] = [...item.files]
    for (const [i, file] of files.entries()) {
      if (isLinked(file) && !bring) continue
      const path = await settle(folder, theme, sub, safeName(title) || 'File', endingOf(file.path), files.length > 1 ? i + 1 : undefined, file.path, (to) => native.move({ from: file.path, to }))
      files[i] = { ...file, path }
      // Saved after every file, so the list is right even if a later one cannot be moved.
      await change(id, { files: [...files] })
    }
    return change(id, { ...(stays ? {} : { kept: undefined }), ...more, theme, title, sub: sub?.length ? sub : undefined })
  })
}

// ---- saving

const kindOf = (files: Loose[], folder: string): Kind => {
  if (files.some((f) => f.mime.startsWith('video/'))) return 'video'
  if (files.some((f) => f.mime.startsWith('image/'))) return 'photo'
  if (files.some((f) => isSound(f.mime, f.name)) || folder === 'Audio') return 'audio'
  return 'document'
}

const discard = (found: Loose[]) => Promise.all(found.filter((f) => !f.linked).map((f) => native.discard({ temp: f.temp })))

/** Puts finished files into the library. Returns undefined when they were all there already. */
async function land(id: string, found: Loose[], title: string, caption: string): Promise<Item | undefined> {
  const known = (f: Loose) => state.items.find((i) => i.id !== id && i.files.some((o) => o.hash === f.hash && o.size === f.size))
  const twin = found.map(known)
  if (twin.every(Boolean)) {
    await discard(found)
    await findAgain(twin[0]!, found)
    sameSong?.(id, twin[0]!.id)
    await forget(id)
    say(`Already saved as “${twin[0]!.title}”.`, twin[0]!.id)
    return undefined
  }
  await inTurn(async () => {
    const item = itemOf(id)
    if (!item) { await discard(found); return }
    const files: SavedFile[] = []
    for (const [i, f] of found.entries()) {
      const path = f.linked ?? await settle(item.folder, UNSORTED, undefined, safeName(title) || 'File', endingOf(f.name), found.length > 1 ? i + 1 : undefined, undefined, (to) => native.place({ temp: f.temp, path: to }))
      files.push({ path, mime: f.mime, size: f.size, hash: f.hash })
      await change(id, { files: [...files] })
    }
    await db.put('texts', id, { id, caption, transcript: '', onScreen: '' } satisfies Texts)
    await change(id, { title, kind: kindOf(found, item.folder), theme: UNSORTED, problem: undefined, choices: undefined, incoming: undefined })
  })
  return itemOf(id)
}

/** The user moved a file of their own and added it again: the saved item then follows it. */
async function findAgain(item: Item, found: Loose[]) {
  const { paths } = await native.missing({ paths: item.files.map((f) => f.path) })
  const files = item.files.map((f) => ({ ...f, path: (paths.includes(f.path) && found.find((n) => n.linked && n.hash === f.hash)?.linked) || f.path }))
  if (files.some((f, i) => f.path !== item.files[i].path)) await change(item.id, { files })
}

const jpeg = (data: string) => (data ? `data:image/jpeg;base64,${data}` : undefined)

async function preview(item: Item, address?: string) {
  let thumb: string | undefined
  try { if (address) thumb = jpeg((await native.picture({ url: address })).data) } catch { /* made from the file instead */ }
  const file = item.files[0]
  try {
    if (!thumb && file?.mime.startsWith('image/')) thumb = jpeg((await native.read({ path: file.path, width: 480 })).data)
    if (!thumb && file?.mime.startsWith('video/')) thumb = jpeg((await native.frames({ path: file.path, at: [1], width: 480 })).frames[0]?.data ?? (await native.frames({ path: file.path, at: [0], width: 480 })).frames[0]?.data ?? '')
  } catch { /* a file without a picture still works */ }
  if (!thumb || !itemOf(item.id)) return
  await db.put('thumbs', item.id, thumb)
  await change(item.id, { pictured: Date.now() })
}

/** What `look` found just before the user pressed Save, so it is not asked for twice. */
const looked = new Map<string, Preview>()
export async function lookAt(link: Link): Promise<Preview> {
  const got = await look(link)
  looked.set(link.key, got)
  return got
}

/** Files of the user's own are already on the device. */
async function placeOwn(item: Item, file: Loose) {
  const name = file.name.replace(/\.[^.]+$/, '')
  const saved = await land(item.id, [file], usefulName(name.replace(/_+/g, ' ')) ?? 'New file', name)
  if (!saved) return
  if (saved.kind === 'video' || saved.kind === 'audio') await change(item.id, { seconds: (await native.length({ path: saved.files[0].path })).seconds || undefined })
  await afterSaving(itemOf(item.id) ?? saved)
}

async function fetchItem(item: Item) {
  if (item.incoming) {
    await change(item.id, { status: 'downloading', problem: undefined })
    return placeOwn(item, item.incoming)
  }
  const link = readLink(item.url!)!
  await change(item.id, { status: 'downloading', problem: undefined })
  if (link.kind === 'song') return fetchSongItem(item)
  if (link.kind === 'file') {
    const name = decodeURIComponent(new URL(link.url).pathname.split('/').pop() ?? '') || 'file'
    const { files } = await native.fetchFile({ job: item.id, url: link.url, name: `file.${endingOf(name)}` })
    const saved = await land(item.id, files, usefulName(name.replace(/\.[^.]+$/, '').replace(/[-_+]+/g, ' ')) ?? 'New file', name)
    if (saved) await afterSaving(saved)
    return
  }
  const seen = looked.get(link.key) ?? await look(link)
  looked.delete(link.key)
  await change(item.id, { creator: seen.creator, seconds: seen.seconds, title: usefulName(seen.title, seen.caption) ?? item.title })
  const files = await fetchMedia(item.id, link, seen, item.want)
  const caption = [seen.title, seen.caption].filter(Boolean).join('\n')
  // "Video by someone" counts as no name, so Gemini's name replaces it later.
  const plain = `${files[0].mime.startsWith('image/') ? 'Photo' : files[0].mime.startsWith('audio/') ? 'Audio' : 'Video'}${seen.creator ? ` by ${safeName(seen.creator)}` : ' from a link'}`
  const saved = await land(item.id, files, usefulName(seen.title, seen.caption) ?? plain, caption)
  if (saved) await afterSaving(saved, seen.thumb)
}

async function fetchSongItem(item: Item, chosen?: SongChoice) {
  const { song, sure, top } = await findSong(item.url!)
  const pick = chosen ?? sure
  if (!pick) { await change(item.id, { status: 'choose', title: `${song.artist} - ${song.title}`, choices: top }); return }
  const files = await fetchSong(item.id, song, pick.url)
  const saved = await land(item.id, files, `${song.artist} - ${song.title}`, `${song.title} ${song.artist} ${song.album ?? ''}`)
  if (!saved) return
  // The page already says everything about a song. Gemini only finds its type, for many songs in one request.
  await arrange(saved.id, UNSORTED, saved.title, {
    status: 'ready', kind: 'audio', creator: song.artist, seconds: song.seconds, named: true,
    summary: `Song by ${song.artist}${song.album ? ` from “${song.album}”` : ''}.`, tags: ['song', song.artist.toLowerCase(), ...(song.album ? [song.album.toLowerCase()] : [])],
  })
  const id = /[?&]v=([\w-]{11})/.exec(pick.url)?.[1]
  await preview(itemOf(saved.id) ?? saved, id && `https://i.ytimg.com/vi/${id}/hqdefault.jpg`)
  void sortAll()
}

async function afterSaving(item: Item, thumb?: string) {
  await change(item.id, { status: 'unsorted' })
  await preview(item, thumb)
  void sortAll()
}

let fetching = false
/** Downloads one link at a time, with a pause between them so sites are not flooded. */
async function fetchAll() {
  if (fetching) return
  fetching = true
  try {
    for (;;) {
      const next = state.items.filter((i) => i.status === 'waiting').at(-1)
      if (!next) break
      await native.busy({ text: next.title === 'New file' ? 'Saving a file' : `Saving ${next.title}` }).catch(() => undefined)
      await plan(Date.now() + 15 * 60_000)
      try { await fetchItem(next) } catch (e) {
        await change(next.id, { status: 'failed', problem: /cancelled/i.test(String(e)) ? 'You stopped this download.' : explain(e) })
      }
      const { [next.id]: _, ...progress } = state.progress
      set({ progress })
      if (next.url && state.items.some((i) => i.status === 'waiting' && i.url)) await new Promise((r) => setTimeout(r, 3000))
    }
  } finally { fetching = false }
  // The last one may have failed, and the songs before it still wait for their themes.
  void sortAll()
  await rest()
}

/** Tells Android when all work is done, so the notice disappears and the closed-app page can stop. */
async function rest() {
  if (taking || listing || fetching || sorting || filling) return
  await (inBackground ? native.finished() : native.busy({ text: '' })).catch(() => undefined)
}

/** Saves every link in the text. Links already in the library open the saved item instead. */
export async function save(text: string, want?: Want): Promise<Item[]> {
  const links = findLinks(text)
  if (!links.length) { say('There is no link in that text.'); return [] }
  const all: Item[] = []
  let repeated: Item | undefined
  for (const link of links) {
    if (link.kind === 'list') { await keepLists([...lists.filter((l) => l.url !== link.url), { url: link.url }]); void readLists(); continue }
    const old = state.items.find((i) => i.key === link.key)
    if (old?.status === 'failed') { await change(old.id, { status: 'waiting', problem: undefined, want }); all.push(old) }
    else if (old) { repeated = old; all.push(old) }
    else all.push(await addItem({ key: link.key, folder: link.folder, url: link.url, want, kind: link.kind === 'song' || link.folder === 'Audio' ? 'audio' : 'video' }))
  }
  if (repeated) say(links.length > 1 ? 'Some of these were already saved.' : `Already saved as “${repeated.title}”.`, repeated.id)
  void fetchAll()
  return all
}

/** Albums are kept elsewhere; this tells them about a list of songs, and about a song that turned out to be there already. */
let albumFor: ((name: string, songs: string[]) => Promise<void>) | undefined
let sameSong: ((gone: string, kept: string) => void) | undefined
export const whenSongs = (list: NonNullable<typeof albumFor>, twin: NonNullable<typeof sameSong>) => { albumFor = list; sameSong = twin }

/** Playlists that are still to be read. Written down, because a long one takes a while and Ryuu may be closed or opened meanwhile. `later`: something was wrong while nobody could see it. */
let lists: { url: string; later?: true }[] = []
const keepLists = (next: typeof lists) => { lists = next; return db.put('misc', 'lists', next) }
const nextList = () => lists.find((l) => !inBackground || !l.later)
let listing = false
async function readLists() {
  if (listing) return
  listing = true
  try {
    for (let next = nextList(); next; next = nextList()) {
      const { url } = next
      await native.busy({ text: 'Looking at a playlist' }).catch(() => undefined)
      let problem = ''
      try {
        const list = await fetchList(url)
        await saveList(list)
        if (list.missing || list.more) problem = `${list.missing ? `${list.missing} songs` : 'Some songs'} of ${list.name} could not be read. Save the same link again to get them.`
      } catch (e) { problem = (e as Error).message }
      await keepLists(problem && inBackground ? lists.map((l) => (l.url === url ? { url, later: true } : l)) : lists.filter((l) => l.url !== url))
      if (problem) say(problem)
    }
  } finally { listing = false }
  await rest()
}

/** Every song of a playlist, in its order, and an album with the same name that holds them. */
export async function saveList({ name, tracks }: SongList): Promise<Item[]> {
  const all: Item[] = []
  for (const t of tracks) {
    const key = `spotify:${t.id}`
    const old = state.items.find((i) => i.key === key)
    if (old?.status === 'failed') await change(old.id, { status: 'waiting', problem: undefined })
    all.push(old ?? await addItem({ key, folder: SONGS, url: `https://open.spotify.com/track/${t.id}`, kind: 'audio', title: `${t.artist} - ${t.title}`, seconds: t.seconds }))
  }
  await albumFor?.(name, all.map((i) => i.id))
  void fetchAll()
  return all
}

/** Files picked in Ryuu or shared from the gallery. They stay where they are; Ryuu only remembers the place. */
export async function addOwn(found: Loose[]): Promise<Item[]> {
  const all: Item[] = []
  // All are written down first, so none is lost when the app is closed halfway.
  for (const file of found) all.push(await addItem({ key: `own:${file.hash}`, folder: FILES, incoming: file }))
  void fetchAll()
  return all
}

export async function retry(id: string) { await change(id, { status: 'waiting', problem: undefined }); void fetchAll() }
export const stop = (id: string) => native.cancel({ job: id })
export async function chooseSong(id: string, choice: SongChoice) {
  const item = await change(id, { status: 'downloading', choices: undefined })
  if (item) try { await fetchSongItem(item, choice) } catch (e) { await change(id, { status: 'failed', problem: explain(e) }) }
}

// ---- sorting with Gemini

/** Longest stretch of sound sent at once. */
const STRETCH = 1500
const LONGEST = 10 * STRETCH

/** Asked right before anything is sent, because the user may have made the file private during a wait. */
function mayRead(id: string) { const item = itemOf(id); if (!item || item.private) throw new Error('withdrawn') }

/** Raised when files are looked at more closely than before, so that older ones can be read again. */
const READING = 5
/** Raised when what can be told about AI notes without Gemini has changed. */
const NOTED = 3
/** From here on the transcript comes from the sound alone, so it need not be made again. */
const HEARD = 2
/** Together with the sound, well below the 20 MB Google takes at once. */
const MOST = 14_000_000
/** When to take a picture of a video. A whole prompt is often there for less than a second, and a link only at the very end. */
export function moments(seconds: number): number[] {
  const count = Math.max(3, Math.min(seconds <= 180 ? 60 : 24, Math.round(seconds / 0.7)))
  const at = Array.from({ length: count }, (_, i) => ((i + 0.5) * Math.max(seconds, 1)) / count)
  return [...at, Math.max(seconds - 0.2, 0)].map((s) => Math.round(s * 10) / 10)
}

const sizeOf = (input: Input[]) => input.reduce((sum, p) => sum + ('data' in p ? p.data.length : 0), 0)
/** Every second picture goes until they fit; the last one stays. */
function fitted<T extends { data: string }>(frames: T[], room: number): T[] {
  while (frames.length > 1 && frames.reduce((sum, f) => sum + f.data.length, 0) > room) frames = frames.filter((_, i) => (frames.length - 1 - i) % 2 === 0)
  return frames
}
async function gather(item: Item, texts: Texts): Promise<{ input: Input[]; speech?: string; seconds?: number }> {
  const input: Input[] = []
  const [file] = item.files
  // Instagram takes up to 20 pictures in one post. Many are sent a little smaller, so that all of them fit.
  const pictures = item.files.filter((f) => f.mime.startsWith('image/')).slice(0, 20)
  for (const [n, f] of pictures.entries()) {
    if (pictures.length > 1) input.push({ type: 'text', text: `Picture ${n + 1} of ${pictures.length} of this post:` })
    input.push({ type: 'image', data: (await native.read({ path: f.path, width: pictures.length > 10 ? 1024 : 1280 })).data, mime_type: 'image/jpeg' })
  }
  let speech: string | undefined
  let long: number | undefined
  const media = item.files.find((f) => /^(video|audio)\//.test(f.mime))
  if (media) {
    const { seconds } = await native.length({ path: media.path })
    long = seconds || undefined
    // The sound goes alone first: next to a caption or pictures, Gemini copies those instead of listening.
    // Kept after every stretch, so a limit halfway does not mean starting again.
    const parts = texts.parts ?? []
    for (let from = parts.length * STRETCH; from < Math.min(Math.max(seconds, 1), LONGEST); from += STRETCH) {
      const { data } = await native.sound({ path: media.path, from, seconds: STRETCH })
      parts.push(data && await patiently(() => { mayRead(item.id); return transcribe(data) }))
      await db.put('texts', item.id, { ...texts, parts } satisfies Texts)
    }
    speech = parts.filter(Boolean).join('\n')
    if (seconds <= STRETCH) {
      // Once more with the rest, for the moment something is said and for music.
      const { data } = await native.sound({ path: media.path, from: 0, seconds: STRETCH })
      if (data) input.push({ type: 'audio', data, mime_type: 'audio/mp3' })
    }
    if (media.mime.startsWith('video/')) {
      let { frames } = await native.frames({ path: media.path, at: moments(seconds), width: 768 })
      frames = fitted(frames, MOST - sizeOf(input))
      for (const f of frames) input.push({ type: 'text', text: `Picture at ${f.at} seconds:` }, { type: 'image', data: f.data, mime_type: 'image/jpeg' })
    }
  }
  // A post can hold more videos than one. The others are short, and get fewer pictures each.
  const others = item.files.filter((f) => f !== media && /^(video|audio)\//.test(f.mime)).slice(0, 19)
  for (const [n, f] of others.entries()) {
    const { seconds } = await native.length({ path: f.path })
    const { data } = await native.sound({ path: f.path, from: 0, seconds: STRETCH })
    const said = data && await patiently(() => { mayRead(item.id); return transcribe(data) })
    if (said && !speech?.includes(said)) speech = [speech, said].filter(Boolean).join('\n')
    if (!f.mime.startsWith('video/')) continue
    const all = moments(seconds), each = Math.max(1, Math.ceil(all.length / Math.max(4, Math.floor(60 / others.length))))
    const frames = fitted((await native.frames({ path: f.path, at: all.filter((_, i) => i % each === 0), width: 768 })).frames, 1.25 * MOST - sizeOf(input))
    input.push({ type: 'text', text: `Pictures of video ${n + 2} of this post. Give no seconds for what is in them:` }, ...frames.map((p) => ({ type: 'image' as const, data: p.data, mime_type: 'image/jpeg' })))
  }
  // Of any other kind of file Gemini only gets the name, so there is no need to read it.
  const pdf = file.mime === 'application/pdf'
  if (item.kind === 'document' && (pdf || file.mime.startsWith('text/')) && file.size < 40 * 1024 * 1024) {
    const { data } = await native.read({ path: file.path })
    if (pdf) input.push({ type: 'document', data, mime_type: file.mime })
    else texts.transcript = new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))).slice(0, 200_000)
  }
  return { input, speech, seconds: long }
}

/** Only a whole web address is worth keeping. */
const AI_THEME = 'AI & Tech'
/** What can be added to an AI is looked for under AI, unless the user chose a theme or has one of their own for it. */
const themeWith = (theme: string, notes: AiNote[], placed?: boolean) =>
  !placed && notes.some((n) => n.kind === 'skill') && FIRST_THEMES.includes(theme) && state.themes.includes(AI_THEME) ? AI_THEME : theme
/** Themes that can hold how something is made with AI or a program. Anime, Chess or Food cannot. */
const MAKING = /\b(ai|tech|technology|prompts?|cod(e|ing)|program\w*|software|apps?|tools?|design|art|photo\w*|video\w*|edit\w*|3d|blender|games?|web\w*|tutorials?)\b/i
const wordsOf = (item: Item, t?: Texts) => [item.title, item.summary, t?.caption, t?.transcript, t?.onScreen].filter(Boolean).join('\n')

/** A typed prompt is often whole for a third of a second only, too short for the pictures of the whole video. */
async function finishPrompts(item: Item, notes: AiNote[], seconds?: number): Promise<AiNote[]> {
  const video = item.files.find((f) => f.mime.startsWith('video/'))
  const open = notes.filter((n) => n.kind === 'prompt' && n.unsure && !n.was && n.at !== undefined).slice(0, 3)
  if (!video || !open.length) return notes
  const done = new Map<AiNote, AiNote>()
  for (const n of open) {
    const at = Array.from({ length: 14 }, (_, i) => Math.round((n.at! - 0.5 + i * 0.2) * 10) / 10).filter((t) => t >= 0 && (!seconds || t < seconds + 1))
    try {
      const { frames } = await native.frames({ path: video.path, at, width: 768 })
      const got = await patiently(() => { mayRead(item.id); return wholePrompt(n.text, frames.map((f) => ({ type: 'image' as const, data: f.data, mime_type: 'image/jpeg' }))) })
      const text = got.text.trim()
      // Longer, or the same with its end in sight: some prompts simply have no full stop.
      if (text.length > n.text.length || (got.whole && text.length > n.text.length * 0.9)) done.set(n, { ...n, text: text.length > n.text.length ? text : n.text, unsure: !got.whole })
    } catch { /* it stays as it was, marked unsure */ }
  }
  return notes.map((n) => done.get(n) ?? n)
}

/** `again` is for a file that was read before: it stays as it is until the new reading is there. */
async function sortItem(item: Item, again = false) {
  if (!again) await change(item.id, { status: 'sorting' })
  const texts = (await db.get<Texts>('texts', item.id)) ?? { id: item.id, caption: '', transcript: '', onScreen: '' }
  // A transcript that came from the sound alone is as good as a new one. All stretches count as done.
  if (again && !item.again && ((item.read ?? 0) >= HEARD || (item.seconds ?? 0) > STRETCH)) texts.parts ??= Array.from({ length: LONGEST / STRETCH }, (_, n) => (n ? '' : texts.transcript))
  const { input, speech, seconds } = await gather(item, texts)
  const about = [`Saved from: ${item.folder}`, item.creator && `Account: ${item.creator}`, item.seconds && `Length: ${item.seconds} seconds`, item.title !== 'New file' && `Its name now: ${item.title}`, `File name or caption: ${texts.caption || '(none)'}`,
    item.again && `The owner read your earlier description of this file and says what is wrong with it: ${item.again}`,
    (speech ?? texts.transcript) && `Its text or speech, already written down word for word:\n${speech ?? texts.transcript}`].filter(Boolean).join('\n')
  let judged = ''
  // The folder inside the theme is chosen in this same reading, so it costs nothing extra. Not for a file the user has put in its place.
  const choices = item.placed ? [] : state.folders
  const deeper = item.kept || item.sub?.length ? [] : below(inside(), []).filter((p) => (p[0] === item.folder && (!item.placed || same(p[1], item.theme))) || choices.includes(p[0]))
  const namesOf = (p: At) => (p[0] === item.folder ? p.slice(1) : p).join(' / ')
  const got: Reading = await patiently(() => { mayRead(item.id); judged = themesNow(); return readFile(state.themes, choices, about, input, deeper.map(namesOf)) })
  const words = [got.summary, texts.caption, speech ?? texts.transcript, got.onScreen].join('\n')
  let read = got.notes
  if (got.making && !sortOut(read, words).some((n) => n.kind === 'prompt')) try { read = [...await patiently(() => { mayRead(item.id); return recipe(words) }), ...read] } catch (e) { onlyRefused(e) }
  const found = withProjects(withoutPieces(await finishPrompts(item, sortOut(read, words), seconds)), words, got.summary)
  mayRead(item.id)
  const now = itemOf(item.id)!
  await db.put('texts', item.id, { ...texts, parts: undefined, transcript: speech ?? texts.transcript, onScreen: got.onScreen, raw: got.raw } satisfies Texts)
  // Tags of the user's own stay. Where it is not known whose they are, only doubles such as "3dlighting" go.
  const bare = (t: string) => t.replace(/[^\p{L}\p{M}\p{N}]/gu, '')
  const given = [...new Map(got.tags.map((t) => t.trim().toLowerCase().replace(/^#/, '')).filter(Boolean).map((t) => [bare(t), t])).values()].slice(0, 10)
  const kept = again ? now.tags.filter((t) => !now.given?.includes(t) && !given.some((g) => bare(g) === bare(t))) : []
  // Not when the owner said the file was read wrongly: then the old skills may be what is wrong.
  const notes = withChoices(now, again && item.read !== undefined ? [...found, ...leftOut(now.notes, found, words)] : found)
  const said = state.themes.find((t) => same(t, got.theme)) ?? 'Other'
  // Gemini knows that it is about the making, and yet now and then goes by what the thing looks like.
  const listed = themeWith(got.making && !MAKING.test(said) && state.themes.includes(AI_THEME) ? AI_THEME : said, notes)
  // A theme the user picked while Gemini was reading wins.
  // A theme the owner made is left alone when everything is read once more: they may have said yes to it, which is not written down.
  const mine = item.read !== undefined && !FIRST_THEMES.includes(now.theme) && state.themes.includes(now.theme)
  const theme = now.theme === UNSORTED || (now.again !== undefined && !now.placed && !mine && listed !== 'Other') ? listed : now.theme
  const wish = safeName(got.newTheme ?? '', 40)
  const title = now.named ? now.title : brokenOff(now.title, texts.caption) || callsOut(now.title) || (got.nameSays === false && now.title.split(/\s+/).length <= 3 && now.title !== 'New file') ? safeName(got.title) || now.title : usefulName(now.title === 'New file' ? undefined : now.title, texts.caption) ?? (safeName(got.title) || now.title)
  const folder = now.placed || !got.folder || got.folder === STAY ? undefined : state.folders.find((f) => same(f, got.folder!))
  // Only in the theme and folder it really goes to, and only where that folder still is.
  const to = now.kept || now.sub?.length ? undefined : deeper.find((p) => same(namesOf(p), got.inside ?? '') && p[0] === (folder ?? now.folder) && same(p[1], theme) && inside().some((q) => sameAt(p, q)))
  await arrange(item.id, theme, title, {
    ...(folder ? { folder } : {}), ...(to ? { sub: to.slice(2) } : {}), status: 'ready', problem: undefined, tries: undefined, again: undefined, read: READING, judged, summary: got.summary.trim(), seconds: now.seconds ?? seconds,
    tags: [...given, ...kept], given,
    notes, noted: looksMissed(notes, words) ? undefined : NOTED, check: got.making ? missing(speech ? about : `${about}\n${got.onScreen}`, found, got.reached, now.seconds ?? seconds) : undefined,
    suggested: listed === 'Other' && wish && !state.themes.some((t) => same(t, wish)) ? wish : undefined,
  })
}

/** How often a file may go unanswered, over about an hour, before the others go ahead for good. A busy Gemini often is so for a while. */
const TRIES = 5
let sorting = false
let pausedUntil = 0
let badKey = false
const inLine = (now = false) => state.items.filter((i) => i.status === 'unsorted' && !i.private && (now || i.problem !== UNREADABLE))

/** How many files of this device are still to be read once more. */
export const toReadAgain = (items: Item[]) => items.filter((i) => i.again !== undefined && i.status === 'ready' && !i.private && !onThePhone(i)).length

/** Gemini cannot be used: everything stays in line until `until`, also when Ryuu is closed meanwhile. */
function pause(e: GeminiProblem, tries = e.tries ?? 1) {
  const limit = e.reason === 'limit'
  badKey = e.reason === 'key'
  // A short limit that comes back again and again is given more time. So is a Gemini that does not answer: 2 minutes, then 4, up to 30.
  pausedUntil = limit ? Math.max(e.until ?? 0, Date.now() + 10 * 60_000) : Date.now() + (badKey ? 60 : Math.min(30, 2 ** Math.max(1, tries))) * 60_000
  set({ refresh: limit ? pausedUntil : undefined })
}
/** Asks Android to open the closed app's page when there is something to go on with. */
async function plan(at: number) {
  const saving = nextList() || state.items.some((i) => i.status === 'waiting')
  const waiting = state.keySaved && !badKey && (inLine().length || checks.length || unfinished())
  await native.wakeAt({ at: saving ? Math.min(at, Date.now() + 15 * 60_000) : waiting ? at : 0 }).catch(() => undefined)
}

/** Sorts everything in line. Stops quietly when Gemini cannot be used and carries on later. */
/** `now`: also what could not be read before. `forget`: ask every model again, even one that is out for the day. */
export async function sortAll(now = false, forget = now) {
  if (now && !sorting) { pausedUntil = 0; if (forget) await forgetLimits() }
  if (sorting) return
  if (Date.now() < pausedUntil) return plan(pausedUntil)
  sorting = true
  badKey = false
  const tried = new Set<string>()
  try {
    // In case Android stops Ryuu halfway.
    if (inLine(now).length || unfinished()) await plan(Date.now() + 15 * 60_000)
    for (;;) {
      // Oldest first, but a file that ran into the limit before lets the others go ahead.
      const next = inLine(now).filter((i) => !tried.has(i.id)).reduce<Item | undefined>((a, b) => (a && (a.tries ?? 0) < (b.tries ?? 0) ? a : b), undefined)
      if (!next) break
      tried.add(next.id)
      await native.busy({ text: 'Sorting your files' }).catch(() => undefined)
      try { await sortItem(next); if (state.refresh) set({ refresh: undefined }) } catch (e) {
        const tries = (next.tries ?? 0) + 1
        const stopped = e instanceof GeminiProblem && e.reason !== 'refused' && !(e.reason === 'busy' && tries > TRIES) ? e : undefined
        await change(next.id, { status: 'unsorted', problem: itemOf(next.id)?.private ? undefined : stopped ? stopped.message : UNREADABLE, ...(stopped?.reason === 'limit' || stopped?.reason === 'busy' ? { tries } : {}) })
        if (stopped) { pause(stopped, stopped.reason === 'busy' ? tries : 1); break }
      }
    }
  } finally { sorting = false }
  if (!inLine().length && !toReadAgain(state.items) && state.refresh) set({ refresh: undefined })
  await runChecks()
  await linkSkills()
  await plan(Math.max(pausedUntil, Date.now() + 15 * 60_000))
  await rest()
}
export const UNREADABLE = 'Gemini could not read this file. Choose a theme yourself, or try again.'

// ---- changes made by the user

export const setTheme = (id: string, theme: string) => {
  const item = itemOf(id)
  return item && arrange(id, theme, item.title, { placed: true, suggested: undefined, ...(item.status === 'unsorted' && (item.private || item.problem === UNREADABLE) ? { status: 'ready' as const, problem: undefined } : {}) })
}
export const rename = (id: string, title: string) => {
  const item = itemOf(id)
  const name = safeName(title)
  return item && name ? arrange(id, item.theme, name, { named: true }) : undefined
}
export async function addTag(id: string, tag: string) {
  const item = itemOf(id)
  const word = tag.trim().toLowerCase().replace(/^#/, '')
  if (item && word && !item.tags.includes(word)) await change(id, { tags: [...item.tags, word] })
}
/** Puts an AI note in another list, or takes it away. Reading the file again does not change that. */
export async function moveNote(id: string, note: AiNote, kind?: AiNote['kind']) {
  const item = itemOf(id)
  const at = item ? item.notes.indexOf(note) : -1
  if (!item || at < 0 || kind === note.kind) return
  const was = note.was ?? { kind: note.kind, text: note.text }
  if (!kind) return change(id, { notes: item.notes.filter((n) => n !== note), dropped: [...(item.dropped ?? []), was, ...(note.was ? [{ kind: note.kind, text: note.text }] : [])] })
  // Only a skill has a line of its own for what it does.
  const text = note.kind === 'skill' && kind === 'feature' && note.use ? `${note.text}: ${note.use}` : note.text
  const [, name, use] = (note.kind === 'feature' && kind === 'skill' && /^(.{2,60}?):\s+([\s\S]+)$/.exec(note.text)) || []
  const notes = item.notes.map((n) => (n === note ? { ...note, kind, text, was, ...(name ? { text: name, use } : {}) } : n))
  // What a skill does stands with it, and with a tool it is a feature.
  if (note.kind === 'skill' && kind === 'tool' && note.use && !notes.some((n) => n.kind === 'feature' && nameKey(n.text.split(': ')[0]) === nameKey(note.text))) notes.push({ kind: 'feature', text: `${note.text}: ${note.use}`, at: note.at })
  return change(id, { notes: kind === 'skill' ? tidy(notes) : notes })
}
/** The user looked at what may be missing and is fine with it. */
export const checked = (id: string) => change(id, { check: undefined })
export const dropTag = (id: string, tag: string) => change(id, { tags: itemOf(id)?.tags.filter((t) => t !== tag) ?? [] })

/** A favourite shows in Favourites as well; the file itself stays where it is. */
export const setStarred = (id: string, on: boolean) => change(id, { starred: on || undefined })

export async function setPrivate(id: string, on: boolean) {
  const item = itemOf(id)
  if (!item) return
  await change(id, { private: on, ...(on ? { again: undefined } : {}), ...(on && item.status === 'unsorted' ? { problem: undefined } : {}) })
  if (!on) void sortAll()
}

/** The user wants a file of their own inside the Ryuu folder after all: moved, so there is still only one. */
export const moveIn = (id: string) => {
  const item = itemOf(id)
  return item && arrange(id, item.theme, item.title, {}, true)
}

/** Files Ryuu saved are deleted. The user's own files stay where they are and only leave the list. */
export async function remove(id: string) {
  const item = itemOf(id)
  if (!item) return
  if (item.status === 'downloading') await stop(id).catch(() => undefined)
  await inTurn(async () => {
    for (const file of itemOf(id)?.files ?? []) if (!isLinked(file)) await native.remove({ path: file.path })
    await forget(id)
  })
}

// ---- filling a new folder or theme with the files that belong there

const exists = ({ kind, name, songs }: Check) => (kind === 'folder' ? state.folders : themesIn(!!songs)).includes(name)
let checks: Check[] = []
const keepChecks = async (next: Check[]) => { checks = next; await db.put('misc', 'checks', next) }
const BATCH = 150

async function fill(check: Check) {
  await keepChecks([...checks, check])
  void runChecks().then(() => { if (checks.length) void plan(pausedUntil) }).then(rest)
}

const themesNow = (songs = false) => themesIn(songs).join('|')
const isSong = (i: Item) => i.folder === SONGS
/** Without a real theme: in Other, or for a song, anywhere but in a song theme. */
const isHomeless = (i: Item) => (isSong(i) ? same(i.theme, 'Other') || !state.songThemes.includes(i.theme) : same(i.theme, 'Other'))
/** Files without a theme that Gemini has not yet compared with the themes there are now. */
const homeless = () => state.items.filter((i) => i.status === 'ready' && i.files.length && !i.private && !i.placed && i.again === undefined && !i.sub?.length && isHomeless(i) && i.judged !== themesNow(isSong(i)))
/** Songs and other files are never asked about together. */
const nextHomeless = () => {
  const all = homeless()
  const others = all.filter((i) => !isSong(i))
  // While more songs are on their way, 50 are asked about at a time: every question counts against Gemini's small limit.
  const coming = state.items.some((i) => isSong(i) && (i.status === 'waiting' || i.status === 'downloading'))
  return (others.length ? others : coming && all.length < 50 ? [] : all).slice(0, BATCH)
}
const cardOf = (i: Item, n: number) => (itemOf(i.id)?.private ? [] : [`[${n + 1}] ${i.title} | ${i.folder} / ${i.theme} | ${i.summary} | ${i.tags.join(', ')}`])

/** Looks again at the files in Other, so none stays there once a theme fits it. */
async function findHomes() {
  const moved: Moved[] = []
  for (let part = nextHomeless(); part.length; part = nextHomeless()) {
    const songs = isSong(part[0])
    const judged = themesNow(songs)
    let places: { file: number; theme: string }[] = []
    // Songs are not read, so the folder inside the theme is chosen together with the theme.
    const deeper = songs ? below(inside(), [SONGS]).filter((p) => themesIn(true).some((t) => same(t, p[1]))) : []
    const namesOf = (p: At) => p.slice(1).join(' / ')
    try { places = await patiently(() => rehome([...themesIn(songs), ...deeper.map(namesOf)], part.flatMap(cardOf), songs)) } catch (e) {
      // An answer that makes no sense is not asked for again and again.
      if (e instanceof GeminiProblem && e.reason !== 'refused') throw e
    }
    for (const [n, { id }] of part.entries()) {
      const item = itemOf(id)
      if (!item || item.private || item.placed || isSong(item) !== songs || item.sub?.length || !isHomeless(item)) continue
      const answer = places.find((p) => p.file === n + 1)?.theme ?? ''
      const to = deeper.find((p) => same(namesOf(p), answer) && inside().some((q) => sameAt(p, q)))
      const theme = themesIn(songs).find((t) => same(t, to?.[1] ?? answer)) ?? 'Other'
      await change(id, { judged })
      if (theme === item.theme) continue
      try {
        await arrange(id, theme, item.title, { suggested: undefined, ...(to && { sub: to.slice(2) }) })
        // A song that was just saved finds its place quietly.
        if (songs) continue
        const was = { id, folder: item.folder, theme: item.theme }
        const group = moved.find((m) => m.name === theme)
        if (group) group.was.push(was); else moved.push({ kind: 'theme', name: theme, was: [was] })
      } catch { /* a file that cannot be moved stays where it is */ }
    }
  }
  if (moved.length === 1 && !state.moved) await keepMoved(moved[0])
  else if (moved.length) say(`Moved out of Other: ${moved.map((m) => `${m.was.length} to ${m.name}`).join(', ')}.`)
}

/** Files whose text has not been looked through a second time. */
const unnoted = () => state.items.filter((i) => i.status === 'ready' && i.noted !== NOTED && !i.private && i.files.length && !isSong(i))
/** Files the user wants read again, recordings from when the caption could end up as the transcript, and files about AI from when prompts were missed or taken for features. */
const misread = () => state.items.filter((i) => i.status === 'ready' && !i.private && i.files.length && !isSong(i) && (i.again !== undefined || (i.read !== READING && (i.seconds ?? 0) <= STRETCH && ((/^(video|audio)$/.test(i.kind) && (i.read ?? 0) < HEARD) || i.notes.length > 0))))
const unfinished = () => homeless().length + unnoted().length + misread().length
async function readOld() {
  for (let all = misread(); all.length; all = misread()) {
    // What the user asked for just now goes first.
    await lookForNew()
    const item = all.reduce((a, b) => ((b.tries ?? 0) < (a.tries ?? 0) ? b : a))
    await native.busy({ text: 'Sorting your files' }).catch(() => undefined)
    try { await sortItem(item, true); if (state.refresh) set({ refresh: undefined }) } catch (e) {
      const tries = (item.tries ?? 0) + 1
      if (e instanceof GeminiProblem && e.reason !== 'refused' && !(e.reason === 'busy' && tries > TRIES)) {
        if (e.reason === 'busy') { e.tries = tries; await change(item.id, { tries }) }
        throw e
      }
      await change(item.id, { read: READING, again: undefined, tries: undefined })
      if (item.again !== undefined) say('This file could not be read again. Nothing was changed.')
    }
  }
}
/** The user saw that a file was described wrongly. `wrong` is what they say about it, if anything. */
export async function readAgain(id: string, wrong = '') {
  // Heard anew as well, because the transcript may be what is wrong.
  await change(id, { again: wrong.trim().slice(0, 500), read: undefined, tries: -1 })
  void sortAll(true, false)
}

/** Raised whenever the rules for notes change, so that there is a copy of all notes from before. */
const RULES = 1
type Copy = { rules: number; at: number; notes: Record<string, AiNote[]>; places?: Record<string, { theme: string; title: string }>; items?: Item[]; texts?: Texts[] }
async function copyNotes() {
  // A mark of its own, because this is asked every minute and the copy holds the whole library.
  if ((await db.get<number>('misc', 'copied')) === RULES) return
  if ((await db.get<Copy>('misc', 'notesBefore'))?.rules === RULES) return db.put('misc', 'copied', RULES)
  const texts = (await db.all<Texts>('texts')).filter((t) => itemOf(t.id))
  await db.put('misc', 'notesBefore', { rules: RULES, at: Date.now(), items: state.items, texts, notes: Object.fromEntries(state.items.filter((i) => i.notes.length).map((i) => [i.id, i.notes])),
    places: Object.fromEntries(state.items.map((i) => [i.id, { theme: i.theme, title: i.title }])) } satisfies Copy)
  await db.put('misc', 'copied', RULES)
  // Files read before this was looked at. Their text is here, so Gemini is not needed.
  for (const { id } of state.items.filter((i) => i.status === 'ready' && !i.private && i.files.length && !i.check && (i.theme === AI_THEME || i.notes.some((n) => n.kind === 'prompt')))) {
    const t = await db.get<Texts>('texts', id)
    const check = missing([itemOf(id)?.title, t?.caption, t?.transcript || t?.onScreen].filter(Boolean).join('\n'), itemOf(id)?.notes ?? [])
    if (check) await change(id, { check })
  }
}
/** Puts the notes back as they were before the rules changed, for when new rules turn out to be wrong. */
export async function restoreNotes() {
  const copy = await db.get<Copy>('misc', 'notesBefore')
  for (const t of copy?.texts ?? []) if (itemOf(t.id)) await db.put('texts', t.id, t)
  for (const { id, theme, title, folder, sub, kept, placed, summary, tags, given, notes, check, suggested, judged, noted } of copy?.items ?? []) {
    const more = { folder, sub, kept, placed, summary, tags, given, notes, check, suggested, judged, noted, read: READING, again: undefined, tries: undefined }
    if (itemOf(id)) await arrange(id, theme, title, more).catch(() => change(id, { ...more, theme, title }))
  }
  if (copy?.items) return
  for (const [id, notes] of Object.entries(copy?.notes ?? {})) if (itemOf(id)) await change(id, { notes })
  for (const [id, { theme, title }] of Object.entries(copy?.places ?? {})) { const now = itemOf(id); if (now && (now.theme !== theme || now.title !== title)) await arrange(id, theme, title) }
}
/**
 * The owner asked for this with version 1.3.9, for that one time only: every file there is now is read again with the better rules.
 * What they chose themselves stays. Never do this again without asking them: a new name here would repeat it.
 */
const ONCE = '1.3.9'
async function readAllOnce() {
  if ((await db.get<string>('misc', 'readAll')) === ONCE) return
  // Only after the copy was made; without it this throws and is tried at the next start.
  await copyNotes()
  for (const { id, read = 0 } of state.items.filter((i) => i.status === 'ready' && !i.private && i.files.length && !isSong(i) && i.again === undefined)) await change(id, { again: '', read })
  await db.put('misc', 'readAll', ONCE)
}

/** Names that GitHub has no certain project for, so that they are not looked at every minute. */
const unknown = new Set<string>()
let linking = false
/** Files whose tools were looked at, with when they last changed, so that nothing is looked at every minute. */
const toolsSeen = new Map<string, number | undefined>()
/** A file often only names a skill. Its page is looked for on GitHub, and kept only when it can be no other. */
async function linkSkills() {
  if (linking) return
  linking = true
  const open = (n: AiNote) => n.kind === 'skill' && !n.link && !unknown.has(n.text)
  try {
    await copyNotes()
    for (const { id } of state.items.filter((i) => i.status === 'ready' && !i.private && i.notes.some(open))) {
      for (const { text } of itemOf(id)?.notes.filter(open) ?? []) {
        const link = await findProject(text)
        if (!link) { unknown.add(text); continue }
        const item = itemOf(id)
        if (item && !item.private) await change(id, { notes: item.notes.map((n) => (n.text === text && open(n) ? { ...n, link, found: true } : n)) })
      }
    }
    // A plugin is a tool. And a project on GitHub that is made for assistants is a skill, also when Gemini had it among the tools.
    for (const { id } of state.items.filter((i) => i.status === 'ready' && !i.private && i.notes.some((n) => n.kind === 'tool' || n.kind === 'skill') && !(toolsSeen.has(i.id) && toolsSeen.get(i.id) === i.changed))) {
      const text = wordsOf(itemOf(id)!, await db.get<Texts>('texts', id))
      const before = itemOf(id)
      const sorted = pluginsOut(before?.notes ?? [], text)
      if (before && !before.private && sorted !== before.notes) await keepNotes(id, sorted, !!before.noted)
      for (const { note, repo } of maybeSkills(itemOf(id)?.notes ?? [], text)) {
        const is = await forAssistants(repo)
        if (is === 'no' || (is === 'maybe' && !CODING.test(text))) continue
        const item = itemOf(id)
        if (!item || item.private || !item.notes.includes(note)) continue
        const notes = asSkill(item.notes, note, repo, text)
        await keepNotes(id, notes, !!item.noted)
      }
      toolsSeen.set(id, itemOf(id)?.changed)
    }
  } catch { /* no connection, or too many questions just now: later */ } finally { linking = false }
}
async function keepNotes(id: string, notes: AiNote[], noted: boolean) {
  const item = itemOf(id)
  if (!item || item.private || (notes === item.notes && !noted)) return
  const theme = themeWith(item.theme, notes, item.placed)
  const more = { notes: withChoices(item, notes), noted: noted ? NOTED : item.noted }
  if (theme === item.theme) return change(id, more)
  // A file that cannot be moved keeps its theme, but not without its notes.
  try { await arrange(id, theme, item.title, more) } catch { await change(id, more) }
}
/** Projects on GitHub in the text of saved files. Needs no Gemini, so it also works without key or limit. */
async function addProjects() {
  // Without the copy nothing is changed.
  await copyNotes()
  for (const { id } of unnoted()) {
    const t = await db.get<Texts>('texts', id)
    const item = itemOf(id)
    if (!item) continue
    const words = wordsOf(item, t)
    const notes = withProjects(sortOut(item.notes, words), words, item.summary)
    // Looked through by Gemini before, so that need not be done again.
    await keepNotes(id, notes, !!item.noted || !looksMissed(notes, words))
  }
}
/** Goes by the speech and text that were written down then, so no file is sent again. */
async function findNotes() {
  // A tool may turn out to be the skill that seemed to be missing. GitHub knows that, so Gemini need not be asked.
  await addProjects()
  if (unnoted().length) await linkSkills()
  for (let part = unnoted().slice(0, 8); part.length; part = unnoted().slice(0, 8)) {
    const texts = new Map(await Promise.all(part.map(async (i) => [i.id, await db.get<Texts>('texts', i.id)] as const)))
    const card = (i: Item, n: number) => {
      const t = texts.get(i.id)
      return itemOf(i.id)?.private ? [] : [`[${n + 1}] ${i.title}\n${i.summary}\nCaption: ${(t?.caption ?? '').slice(0, 3000)}\nOn screen: ${(t?.onScreen ?? '').slice(0, 6000)}\nSpeech: ${(t?.transcript ?? '').slice(0, 12_000)}`]
    }
    let got: Awaited<ReturnType<typeof notesIn>> = []
    try { got = await patiently(() => notesIn(part.flatMap(card))) } catch (e) { if (e instanceof GeminiProblem && e.reason !== 'refused') throw e }
    for (const [n, { id }] of part.entries()) await keepNotes(id, addMissed(itemOf(id)?.notes ?? [], got.filter((f) => f.file === n + 1).flatMap((f) => f.notes), itemOf(id) ? wordsOf(itemOf(id)!, texts.get(id)) : ''), true)
  }
}

let filling = false
/** Finds the files for folders and themes the user just made. */
async function lookForNew() {
  while (checks.length) {
    const [check] = checks
    if (exists(check)) {
      set({ checking: check.name })
      const was = await findFor(check)
      if (was.length) await keepMoved({ kind: check.kind, name: check.name, was })
      else say(`No saved file belongs in ${check.name} yet. New ones that fit will go there.`)
    }
    await keepChecks(checks.slice(1))
  }
  set({ checking: undefined })
}
/** Looks through the saved files for each new folder or theme. Waits for later when Gemini cannot be used. */
export async function runChecks() {
  if (filling || !(checks.length || (state.keySaved && unfinished())) || Date.now() < pausedUntil) return
  filling = true
  try {
    do { await lookForNew(); await findHomes(); await readOld(); await findNotes() } while (misread().length || nextHomeless().length || checks.length)
  } catch (e) {
    if (!(e instanceof GeminiProblem) || e.reason === 'refused') await keepChecks(checks.slice(1))
    else {
      pause(e)
      if (checks.length) say(`${e.message} Ryuu will look for files for ${checks[0].name} when Gemini works again.`)
    }
  } finally { filling = false; set({ checking: undefined }) }
}

const keepMoved = async (moved?: Moved) => { set({ moved }); await db.put('misc', 'moved', moved) }

async function findFor(check: Check): Promise<Moved['was']> {
  const was = [...(check.was ?? [])]
  const seen = new Set(check.seen)
  // Private files are never described to Gemini, and files the user placed stay where they were put.
  const open = state.items.filter((i) => i.status === 'ready' && i.files.length && !i.private && !i.placed && !seen.has(i.id) && (check.kind === 'folder' ? i.folder : i.theme) !== check.name && (check.kind === 'folder' || isSong(i) === !!check.songs))
  for (let from = 0; from < open.length; from += BATCH) {
    const part = open.slice(from, from + BATCH)
    const chosen = new Set<string>()
    const numbers = await patiently(() => fitting(check.kind, check.name, part.flatMap(cardOf)))
    for (const n of numbers) if (part[n - 1]) chosen.add(part[n - 1].id)
    for (const id of chosen) {
      const item = itemOf(id)
      if (!item || item.private || item.placed || !exists(check)) continue
      try {
        await arrange(id, check.kind === 'theme' ? check.name : themeIn(check.name, item.theme), item.title, check.kind === 'folder' ? { folder: check.name } : { suggested: undefined })
        was.push({ id, folder: item.folder, theme: item.theme, sub: item.sub })
      } catch { /* a file that cannot be moved stays where it is */ }
    }
    for (const i of part) seen.add(i.id)
    // Kept after every part, so a limit halfway through a large library does not mean starting again.
    await keepChecks([{ ...check, seen: [...seen], was }, ...checks.slice(1)])
  }
  return was
}

/** Puts the files back, and leaves them there from now on. */
export async function undoMoved() {
  const moved = state.moved
  if (!moved) return
  await keepMoved(undefined)
  for (const { id, folder, theme, sub } of moved.was) {
    const item = itemOf(id)
    if (item && (moved.kind === 'folder' ? item.folder : item.theme) === moved.name) await arrange(id, themeIn(folder, theme), item.title, { folder, placed: true, ...(themeIn(folder, theme) === theme && { sub }) })
  }
}
export const closeMoved = () => keepMoved(undefined)

// ---- level-one folders

const keepFolders = async (folders: string[]) => { set({ folders }); await db.put('misc', 'folders', folders) }

/** Every level-one folder there is: the main ones first, then the user's own, also while empty, and any other with files. */
export function allFolders({ items, folders }: Pick<State, 'items' | 'folders'> = state): string[] {
  const names = folders.filter((f) => !MAIN_FOLDERS.some((m) => same(m, f)))
  for (const { folder, files } of items) if (files.length && ![...MAIN_FOLDERS, ...names].some((n) => same(n, folder))) names.push(folder)
  return [...MAIN_FOLDERS, ...names.sort((a, b) => a.localeCompare(b))]
}

/** Returns what is wrong with the name, or undefined when the folder was made. */
export async function addFolder(name: string): Promise<string | undefined> {
  const folder = safeName(name, 40)
  if (!folder) return 'Type a name for the folder.'
  if (allFolders().some((f) => same(f, folder))) return `There is already a folder called ${folder}.`
  await keepFolders([...state.folders, folder])
  void fill({ kind: 'folder', name: folder })
  return undefined
}

export async function renameFolder(old: string, name: string): Promise<string | undefined> {
  const folder = safeName(name, 40)
  if (!folder) return 'Type a name for the folder.'
  if (folder === old) return undefined
  if (allFolders().some((f) => f !== old && same(f, folder))) return `There is already a folder called ${folder}.`
  await keepFolders(state.folders.map((f) => (f === old ? folder : f)))
  await keepInside(state.inside.map((p) => (same(p[0], old) ? [folder, ...p.slice(1)] : p)))
  for (const item of state.items.filter((i) => i.folder === old)) await follow(item, item.theme, { folder, ...insideOf(item) })
  return undefined
}

/** Only the user's own folders, and only once they are empty, so no file is ever lost with one. */
export async function removeFolder(folder: string) {
  if (state.items.some((i) => i.folder === folder && i.files.length)) return
  await keepFolders(state.folders.filter((f) => f !== folder))
  await keepInside(state.inside.filter((p) => !same(p[0], folder)))
}

export const setFolder = (id: string, folder: string) => {
  const item = itemOf(id)
  return item && arrange(id, themeIn(folder, item.theme), item.title, { folder, placed: true })
}

// ---- folders inside a theme

const keepInside = async (made: At[]) => { set({ inside: made }); await db.put('misc', 'inside', made) }
const inside = () => allInside(state.inside, state.items)
/** For the screens, with what is on the phone as well. */
export const insideAll = () => allInside(state.inside, everything())
/** What stays with a file when only the name of its folder or theme changes. */
const insideOf = ({ sub, kept }: Item) => ({ sub, kept })
const canHold = (at: At) => at.length >= 2 && at.length < DEEPEST && !same(at[1], UNSORTED) && !same(at[1], FAVOURITES)
/** Makes a folder in a theme, or in a folder of a theme. Returns what is wrong with the name, or undefined when it was made. */
export async function addInside(at: At, name: string): Promise<string | undefined> {
  const folder = safeName(name, 40)
  if (!folder) return 'Type a name for the folder.'
  if (!canHold(at)) return 'No folder can be made here.'
  if (childrenOf(allInside(state.inside, everything()), at).some((p) => same(p[at.length], folder))) return `There is already a folder called ${folder} here.`
  await keepInside([...state.inside, [...at, folder]])
  // Files that are there already are not looked at again: that would use up the owner's Gemini limit, and they asked for it to be so.
  if (state.keySaved) say(`New files that fit go into ${folder} by themselves. Older ones you can move there with Select.`)
  return undefined
}

/** A file that cannot be moved, such as one deleted in the gallery, must not keep the others back. Its entry goes along. */
const follow = (item: Item, theme: string, more: Partial<Item>) => arrange(item.id, theme, item.title, more).catch(() => change(item.id, { ...more, theme, sub: more.sub?.length ? more.sub : undefined }))
export async function renameInside(at: At, name: string): Promise<string | undefined> {
  const folder = safeName(name, 40)
  const last = at.length - 1
  if (!folder) return 'Type a name for the folder.'
  if (folder === at[last]) return undefined
  if (childrenOf(allInside(state.inside, everything()), at.slice(0, last)).some((p) => !sameAt(p, at) && same(p[last], folder))) return `There is already a folder called ${folder} here.`
  const to = (p: At) => (isIn(at, p) ? [...at.slice(0, last), folder, ...p.slice(at.length)] : p)
  // Kept in the list as well when only files made it appear, so that it does not go with the last one.
  await keepInside([...state.inside.filter((p) => !sameAt(p, at)).map(to), to(at)])
  for (const item of state.items.filter((i) => isIn(at, atOf(i)))) await follow(item, item.theme, { sub: to(atOf(item)).slice(2) })
  return undefined
}

/** Files are never deleted with their folder: they move up to the one it was in. */
export async function removeInside(at: At) {
  await keepInside(state.inside.filter((p) => !isIn(at, p)))
  for (const item of state.items.filter((i) => isIn(at, atOf(i)))) await follow(item, item.theme, { sub: at.slice(2, -1), kept: undefined })
}

/** The user puts a file into a folder inside its theme, or with none, takes it out. */
export const setInside = (id: string, sub: string[]) => {
  const item = itemOf(id)
  return item && arrange(id, item.theme, item.title, { sub, kept: true, placed: true })
}

// ---- a backup that comes back

/** Adds files that lie in the library folder again, with all that was known about them. */
export async function takeBack(items: Item[], texts: Texts[], lists: { themes?: string[]; songThemes?: string[]; folders?: string[]; inside?: string[][] }): Promise<number> {
  const join = (now: string[], more: string[] = []) => [...now.filter((t) => t !== 'Other'), ...more.filter((t) => t !== 'Other' && !now.some((n) => same(n, t)))]
  await keepThemes([...join(state.themes, lists.themes), 'Other'], false)
  await keepThemes([...join(state.songThemes, lists.songThemes), 'Other'], true)
  await keepFolders(join(state.folders, lists.folders))
  await keepInside([...state.inside, ...(lists.inside ?? []).filter((p) => !state.inside.some((q) => sameAt(p, q)))])
  const known = new Set(state.items.flatMap((i) => [i.id, ...i.files.map((f) => f.hash)]))
  // They were read before they came into the backup. Without this Gemini would read them all once more, and the notes could change.
  const back = items.filter((i) => !known.has(i.id) && !i.files.every((f) => known.has(f.hash))).map((i): Item => (i.status !== 'ready' ? i
    // The phone calls every file ready, also one that still waits for its theme.
    : i.theme === UNSORTED && !isSong(i) ? { ...i, status: 'unsorted' } : { ...i, read: i.read ?? READING, noted: i.noted ?? NOTED }))
  for (const t of texts) if (back.some((i) => i.id === t.id)) await db.put('texts', t.id, t)
  for (const i of back) await db.put('items', i.id, i)
  set({ items: [...state.items, ...back.map((i) => ({ ...i, pictured: undefined }))].sort((a, b) => b.added - a.added) })
  tellLaptop()
  void (async () => { for (const i of back) await preview(itemOf(i.id) ?? i) })()
  return back.length
}

// ---- the lock on private files

/** Asks for the fingerprint, face or screen lock of the phone. */
export async function unlock(): Promise<boolean> {
  if (!(await native.lockReady().catch(() => ({ ready: false }))).ready) { say('Your phone has no fingerprint or screen lock any more. Set one up in its settings to open private files.'); return false }
  const { ok } = await native.unlock({ title: 'Open private files' }).catch(() => ({ ok: false }))
  if (ok) set({ unlocked: true })
  return ok
}
/** Turning the lock on or off needs the owner as well. */
export async function setLock(on: boolean) {
  if (!(await native.unlock({ title: on ? 'Lock private files' : 'Stop locking private files' })).ok) return
  set({ lock: on, unlocked: on })
  await db.put('misc', 'lock', on)
  tellLaptop()
}
export const lockNow = () => set({ unlocked: false })
function watchLock() {
  let hidden = 0
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hidden = Date.now()
    else if (state.unlocked && hidden && Date.now() - hidden > 60_000) lockNow()
  })
}

// ---- themes

const keepThemes = async (themes: string[], songs: boolean) => { set(songs ? { songThemes: themes } : { themes }); await db.put('misc', songs ? 'songThemes' : 'themes', themes) }

/** Returns what is wrong with the name, or undefined when the theme was made. */
export async function addTheme(name: string, songs = false): Promise<string | undefined> {
  const theme = safeName(name, 40)
  if (!theme) return 'Type a name for the theme.'
  const all = themesIn(songs)
  if (same(theme, UNSORTED) || same(theme, FAVOURITES) || all.some((t) => same(t, theme))) return `There is already a theme called ${theme}.`
  await keepThemes([...all.filter((t) => t !== 'Other'), theme, 'Other'], songs)
  void fill({ kind: 'theme', name: theme, songs })
  return undefined
}

export async function renameTheme(old: string, name: string, songs = false): Promise<string | undefined> {
  const theme = safeName(name, 40)
  if (!theme || old === 'Other') return 'Type a name for the theme.'
  if (theme === old) return undefined
  const all = themesIn(songs)
  if (same(theme, UNSORTED) || same(theme, FAVOURITES) || all.some((t) => t !== old && same(t, theme))) return `There is already a theme called ${theme}.`
  await keepThemes(all.map((t) => (t === old ? theme : t)), songs)
  await keepInside(state.inside.map((p) => (same(p[1], old) && (p[0] === SONGS) === songs ? [p[0], theme, ...p.slice(2)] : p)))
  for (const item of state.items.filter((i) => i.theme === old && isSong(i) === songs)) await follow(item, theme, insideOf(item))
  return undefined
}

/** Files are never deleted with their theme: they move to Other. */
export async function removeTheme(theme: string, songs = false) {
  if (theme === 'Other') return
  await keepThemes(themesIn(songs).filter((t) => t !== theme), songs)
  await keepInside(state.inside.filter((p) => !(same(p[1], theme) && (p[0] === SONGS) === songs)))
  for (const item of state.items.filter((i) => i.theme === theme && isSong(i) === songs)) await follow(item, 'Other', { sub: undefined, kept: undefined })
}

export async function answerSuggestion(id: string, yes: boolean) {
  const wish = itemOf(id)?.suggested
  if (!wish) return
  if (yes && !state.themes.some((t) => same(t, wish))) await addTheme(wish)
  // Other files that asked for the same new theme go along.
  for (const item of state.items.filter((i) => i.id === id || (i.suggested && same(i.suggested, wish)))) {
    if (yes) await arrange(item.id, state.themes.find((t) => same(t, wish))!, item.title, { suggested: undefined })
    else await change(item.id, { suggested: undefined })
  }
}

// ---- starting

let taking = 0
async function takeShared() {
  taking++
  try {
    const { shared } = await native.take()
    // The laptop waits for its answers, so they come before a long list.
    for (const one of [...shared].sort((a, b) => Number(!!b.ask) - Number(!!a.ask))) await receive(one)
  } finally { taking-- }
}
let answerLaptop: ((ask: Ask) => Promise<void>) | undefined
export const whenAsked = (answer: (ask: Ask) => Promise<void>) => { answerLaptop = answer }
async function receive({ text, files, ask }: Shared) {
  if (ask) await answerLaptop?.(ask)
  else if (files?.length) await addOwn(files)
  else if (text) await save(text)
}

/** Files that wait for one model's limit go on at once with a model that has some left. */
export async function setModel(id: string) {
  await chooseModel(id)
  pausedUntil = await limitedUntil()
  set({ model: id, refresh: pausedUntil && (inLine().length || toReadAgain(state.items)) ? pausedUntil : undefined })
  void sortAll()
}

export async function saveKey(value: string) {
  await native.keySet({ value })
  await forgetLimits()
  set({ keySaved: (await native.keySaved()).saved })
}

/** Versions before kept the preview pictures inside the list. */
async function lighten(items: (Item & { thumb?: string })[]): Promise<Item[]> {
  return Promise.all(items.map(async ({ thumb, ...item }) => {
    if (!thumb) return item
    await db.put('thumbs', item.id, thumb)
    const light = { ...item, pictured: item.added }
    await db.put('items', item.id, light)
    return light
  }))
}

export async function start() {
  const [items, themes, folders, { saved }] = await Promise.all([db.all<Item>('items'), db.get<string[]>('misc', 'themes'), db.get<string[]>('misc', 'folders'), native.keySaved()])
  checks = (await db.get<Check[]>('misc', 'checks')) ?? []
  const moved = await db.get<Moved>('misc', 'moved')
  const made = (await db.get<At[]>('misc', 'inside')) ?? []
  const songThemes = (await db.get<string[]>('misc', 'songThemes')) ?? FIRST_SONG_THEMES
  const lock = (await db.get<boolean>('misc', 'lock')) ?? false
  // Work that was cut off when the app closed starts again.
  const marked = (await db.get<string>('misc', 'readAll')) === ONCE
  const items2 = (await lighten(items)).map((i): Item => (i.status === 'downloading' ? { ...i, status: i.files.length ? 'unsorted' : 'waiting', files: i.files } : i.status === 'sorting' ? { ...i, status: 'unsorted' } : i))
    // Left over from sorting everything again, which is no longer there. One file read again on request has no "read".
    .map((i) => (!marked && i.again === '' && i.read !== undefined ? { ...i, again: undefined } : i))
  set({ ready: true, items: items2.sort((a, b) => b.added - a.added), themes: themes ?? FIRST_THEMES, songThemes, lock, folders: folders ?? [], inside: made, moved, keySaved: saved, model: await chosenModel() })
  // Songs from Spotify links were in Audio, and the user's own files in several folders, before they had one of their own.
  const newHome = (i: Item) => (i.key.startsWith('spotify:') && i.folder === 'Audio' && !i.placed ? SONGS : OLD_FOLDERS.includes(i.folder) && !state.folders.includes(i.folder) ? FILES : undefined)
  for (const i of state.items) { const folder = newHome(i); if (folder) await arrange(i.id, i.theme, i.title, { folder }).catch(() => undefined) }
  native.addListener('progress', ({ job, percent }) => { if (itemOf(job)) set({ progress: { ...state.progress, [job]: percent } }) })
  native.addListener('shared', () => void takeShared().then(rest))
  native.addListener('wake', () => void sortAll().then(rest))
  pausedUntil = await limitedUntil()
  if (pausedUntil && (inLine().length || toReadAgain(state.items))) set({ refresh: pausedUntil })
  lists = (await db.get<typeof lists>('misc', 'lists')) ?? []
  await takeShared()
  // Waited for, and sorting first: with nothing under way, saving would report that all work is done, and the hidden page would close.
  await addProjects().then(readAllOnce).catch(() => undefined)
  void sortAll()
  void readLists()
  void fetchAll()
  if (inBackground) return
  if (onPhone) watchLock()
  addEventListener('online', () => { if (!state.refresh) pausedUntil = 0; void sortAll() })
  void linkSkills()
  setInterval(() => { void linkSkills(); if (Date.now() >= pausedUntil && (inLine().length || checks.length || unfinished())) void sortAll() }, 60_000)
}
