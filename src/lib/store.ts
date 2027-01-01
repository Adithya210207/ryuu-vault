/** The library: what is saved, what is being fetched, and where every file belongs. */
import { useSyncExternalStore } from 'react'
import { db } from './db'
import { explain, fetchMedia, fetchSong, findSong, look, type Preview } from './engine'
import { chooseModel, chosenModel, fitting, forgetLimits, GeminiProblem, limitedUntil, readFile, rehome, STAY, transcribe, type Input, type Reading } from './gemini'
import { placeFor, safeName, usefulName } from './names'
import { inBackground, native, onPhone, type Ask, type Loose, type Shared } from './native'
import { FILES, findLinks, isSound, MAIN_FOLDERS, OLD_FOLDERS, readLink, type Link } from './sources'
import { FIRST_THEMES, isLinked, UNSORTED, type Check, type Item, type Kind, type Moved, type SavedFile, type SongChoice, type Texts, type Want } from './types'

type State = {
  ready: boolean; items: Item[]; themes: string[]
  /** On the laptop: what is on the connected phone. Shown with the rest, but never changed from here. */
  phone: Item[]; link?: { name: string; near: boolean; problem?: string }
  /** Level-one folders the user made; the others appear by themselves. */
  folders: string[]; progress: Record<string, number>
  keySaved: boolean
  /** The Gemini model the user chose; '' is Auto. */
  model: string
  /** When Gemini's limit is expected back, while files are waiting for it. */
  refresh?: number
  /** The new folder or theme being filled right now, and the last one that was. */
  checking?: string; moved?: Moved
  message?: { text: string; item?: string; at: number }
}
let state: State = { ready: false, items: [], phone: [], themes: FIRST_THEMES, folders: [], progress: {}, keySaved: false, model: '' }
const listeners = new Set<() => void>()
function set(change: Partial<State>) {
  state = { ...state, ...change }
  listeners.forEach((l) => l())
}
export const getState = () => state
export const useStore = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, getState)
let all: { items: Item[]; phone: Item[]; both: Item[] } | undefined
/** This device's files and the phone's together. A file that is on both counts once, as the one that is here. */
export function everything(): Item[] {
  const { items, phone } = state
  if (!phone.length) return items
  if (all?.items !== items || all.phone !== phone) {
    const here = new Set(items.flatMap((i) => i.files.map((f) => f.hash)))
    all = { items, phone, both: [...items, ...phone.filter((i) => !i.files.every((f) => here.has(f.hash)))].sort((a, b) => b.added - a.added) }
  }
  return all.both
}
export const useEverything = () => ({ ...useStore(), items: everything() })
export const setPhone = (more: Partial<Pick<State, 'phone' | 'link'>>) => set(more)

let telling: ReturnType<typeof setTimeout> | undefined
/** On the phone: a connected laptop will ask for what is new. */
function tellLaptop() {
  if (!onPhone && !inBackground) return
  clearTimeout(telling)
  telling = setTimeout(() => void native.changed().catch(() => undefined), 500)
}

export const useProgress = (id: string) => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => state.progress[id])
export const say = (text: string, item?: string) => set({ message: { text, item, at: Date.now() } })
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
async function settle(folder: string, theme: string, name: string, ending: string, part: number | undefined, own: string | undefined, act: (path: string) => Promise<void>): Promise<string> {
  const used = new Set(state.items.flatMap((i) => i.files.map((f) => f.path.toLowerCase())))
  if (own) used.delete(own.toLowerCase())
  for (;;) {
    const path = placeFor(folder, theme, name, ending, (p) => used.has(p.toLowerCase()), part)
    if (path === own) return path
    try { await act(path); return path } catch (e) {
      if (!/already exists/i.test(String((e as Error)?.message))) throw e
      used.add(path.toLowerCase())
    }
  }
}

/**
 * Moves an item's files to match its folder, theme and title. The user's own files stay where they are:
 * their folder and theme exist only in Ryuu, unless `bring` says the user wants them moved in.
 */
function arrange(id: string, theme: string, title: string, more: Partial<Item> = {}, bring = false): Promise<Item | undefined> {
  return inTurn(async () => {
    const item = itemOf(id)
    if (!item) return undefined
    const folder = more.folder ?? item.folder
    const files: SavedFile[] = [...item.files]
    for (const [i, file] of files.entries()) {
      if (isLinked(file) && !bring) continue
      const path = await settle(folder, theme, safeName(title) || 'File', endingOf(file.path), files.length > 1 ? i + 1 : undefined, file.path, (to) => native.move({ from: file.path, to }))
      files[i] = { ...file, path }
      // Saved after every file, so the list is right even if a later one cannot be moved.
      await change(id, { files: [...files] })
    }
    return change(id, { ...more, theme, title })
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
    await forget(id)
    say(`Already saved as “${twin[0]!.title}”.`, twin[0]!.id)
    return undefined
  }
  await inTurn(async () => {
    const item = itemOf(id)
    if (!item) { await discard(found); return }
    const files: SavedFile[] = []
    for (const [i, f] of found.entries()) {
      const path = f.linked ?? await settle(item.folder, UNSORTED, safeName(title) || 'File', endingOf(f.name), found.length > 1 ? i + 1 : undefined, undefined, (to) => native.place({ temp: f.temp, path: to }))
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
  // The page already says everything about a song, so Gemini's limit is kept for other files.
  const theme = state.themes.find((t) => same(t, 'Music')) ?? 'Other'
  await arrange(saved.id, theme, saved.title, {
    status: 'ready', kind: 'audio', creator: song.artist, seconds: song.seconds, named: true,
    summary: `Song by ${song.artist}${song.album ? ` from “${song.album}”` : ''}.`, tags: ['song', song.artist.toLowerCase(), ...(song.album ? [song.album.toLowerCase()] : [])],
  })
  const id = /[?&]v=([\w-]{11})/.exec(pick.url)?.[1]
  await preview(itemOf(saved.id) ?? saved, id && `https://i.ytimg.com/vi/${id}/hqdefault.jpg`)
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
      try { await fetchItem(next) } catch (e) {
        await change(next.id, { status: 'failed', problem: /cancelled/i.test(String(e)) ? 'You stopped this download.' : explain(e) })
      }
      const { [next.id]: _, ...progress } = state.progress
      set({ progress })
      if (next.url && state.items.some((i) => i.status === 'waiting' && i.url)) await new Promise((r) => setTimeout(r, 3000))
    }
  } finally { fetching = false }
  await rest()
}

/** Tells Android when all work is done, so the notice disappears and the closed-app page can stop. */
async function rest() {
  if (taking || fetching || sorting || filling) return
  await (inBackground ? native.finished() : native.busy({ text: '' })).catch(() => undefined)
}

/** Saves every link in the text. Links already in the library open the saved item instead. */
export async function save(text: string, want?: Want): Promise<Item[]> {
  const links = findLinks(text)
  if (!links.length) { say('There is no link in that text.'); return [] }
  const all: Item[] = []
  let repeated: Item | undefined
  for (const link of links) {
    const old = state.items.find((i) => i.key === link.key)
    if (old?.status === 'failed') { await change(old.id, { status: 'waiting', problem: undefined, want }); all.push(old) }
    else if (old) { repeated = old; all.push(old) }
    else all.push(await addItem({ key: link.key, folder: link.folder, url: link.url, want, kind: link.kind === 'song' || link.folder === 'Audio' ? 'audio' : 'video' }))
  }
  if (repeated) say(links.length > 1 ? 'Some of these were already saved.' : `Already saved as “${repeated.title}”.`, repeated.id)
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

/** Waits out the short limits (so many requests a minute) here; a longer one is for the caller. */
async function patiently<T>(work: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try { return await work() } catch (e) {
      const wait = e instanceof GeminiProblem && e.reason === 'limit' && e.until ? e.until - Date.now() : Infinity
      if (tries >= 3 || wait > 90_000) throw e
      await new Promise((r) => setTimeout(r, Math.max(wait, 0)))
    }
  }
}
/** Asked right before anything is sent, because the user may have made the file private during a wait. */
function mayRead(id: string) { const item = itemOf(id); if (!item || item.private) throw new Error('withdrawn') }

async function gather(item: Item, texts: Texts): Promise<{ input: Input[]; speech?: string }> {
  const input: Input[] = []
  const [file] = item.files
  if (item.kind === 'photo' || item.files.some((f) => f.mime.startsWith('image/'))) {
    for (const f of item.files.filter((f) => f.mime.startsWith('image/')).slice(0, 10)) input.push({ type: 'image', data: (await native.read({ path: f.path, width: 1280 })).data, mime_type: 'image/jpeg' })
  }
  let speech: string | undefined
  const media = item.files.find((f) => /^(video|audio)\//.test(f.mime))
  if (media) {
    const { seconds } = await native.length({ path: media.path })
    if (seconds > STRETCH) {
      // Kept after every stretch, so a limit halfway does not mean starting again.
      const parts = texts.parts ?? []
      for (let from = parts.length * STRETCH; from < Math.min(seconds, LONGEST); from += STRETCH) {
        const { data } = await native.sound({ path: media.path, from, seconds: STRETCH })
        parts.push(data && await patiently(() => { mayRead(item.id); return transcribe(data) }))
        await db.put('texts', item.id, { ...texts, parts } satisfies Texts)
      }
      speech = parts.filter(Boolean).join('\n')
    } else {
      const { data } = await native.sound({ path: media.path, from: 0, seconds: STRETCH })
      if (data) input.push({ type: 'audio', data, mime_type: 'audio/mp3' })
    }
    if (media.mime.startsWith('video/')) {
      // Reels change picture quickly, so short videos are looked at more closely.
      const count = Math.max(3, Math.min(16, Math.round(seconds / 4)))
      const at = Array.from({ length: count }, (_, i) => Math.round(((i + 0.5) * Math.max(seconds, 1) / count) * 10) / 10)
      const { frames } = await native.frames({ path: media.path, at, width: 768 })
      for (const f of frames) input.push({ type: 'text', text: `Picture at ${f.at} seconds:` }, { type: 'image', data: f.data, mime_type: 'image/jpeg' })
    }
  }
  // Of any other kind of file Gemini only gets the name, so there is no need to read it.
  const pdf = file.mime === 'application/pdf'
  if (item.kind === 'document' && (pdf || file.mime.startsWith('text/')) && file.size < 40 * 1024 * 1024) {
    const { data } = await native.read({ path: file.path })
    if (pdf) input.push({ type: 'document', data, mime_type: file.mime })
    else texts.transcript = new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))).slice(0, 200_000)
  }
  return { input, speech }
}

async function sortItem(item: Item) {
  await change(item.id, { status: 'sorting' })
  const texts = (await db.get<Texts>('texts', item.id)) ?? { id: item.id, caption: '', transcript: '', onScreen: '' }
  const { input, speech } = await gather(item, texts)
  const about = [`Saved from: ${item.folder}`, item.creator && `Account: ${item.creator}`, item.seconds && `Length: ${item.seconds} seconds`, `File name or caption: ${texts.caption || '(none)'}`,
    (speech ?? texts.transcript) && `Its text or speech, already written down (return an empty transcript):\n${speech ?? texts.transcript}`].filter(Boolean).join('\n')
  let judged = ''
  const got: Reading = await patiently(() => { mayRead(item.id); judged = themesNow(); return readFile(state.themes, item.placed ? [] : state.folders, about, input) })
  mayRead(item.id)
  const now = itemOf(item.id)!
  await db.put('texts', item.id, { ...texts, parts: undefined, transcript: speech ?? (texts.transcript || got.transcript), onScreen: got.onScreen } satisfies Texts)
  const listed = state.themes.find((t) => same(t, got.theme)) ?? 'Other'
  // A theme the user picked while Gemini was reading wins.
  const theme = now.theme === UNSORTED ? listed : now.theme
  const wish = safeName(got.newTheme ?? '', 40)
  const title = now.named ? now.title : usefulName(now.title === 'New file' ? undefined : now.title, texts.caption) ?? (safeName(got.title) || now.title)
  const folder = now.placed || !got.folder || got.folder === STAY ? undefined : state.folders.find((f) => same(f, got.folder!))
  await arrange(item.id, theme, title, {
    ...(folder ? { folder } : {}), status: 'ready', problem: undefined, tries: undefined, judged, summary: got.summary.trim(), tags: [...new Set(got.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 10),
    notes: got.notes.map(({ seconds, ...n }) => ({ ...n, at: seconds })),
    suggested: listed === 'Other' && wish && !state.themes.some((t) => same(t, wish)) ? wish : undefined,
  })
}

let sorting = false
let pausedUntil = 0
let badKey = false
const inLine = (now = false) => state.items.filter((i) => i.status === 'unsorted' && !i.private && (now || i.problem !== UNREADABLE))

/** Gemini cannot be used: everything stays in line until `until`, also when Ryuu is closed meanwhile. */
function pause(e: GeminiProblem) {
  const limit = e.reason === 'limit'
  badKey = e.reason === 'key'
  // A short limit that comes back again and again is given more time.
  pausedUntil = limit ? Math.max(e.until ?? 0, Date.now() + 10 * 60_000) : Date.now() + (badKey ? 60 : 2) * 60_000
  set({ refresh: limit ? pausedUntil : undefined })
}
/** Asks Android to open the closed app's page when there is something to go on with. */
async function plan(at: number) {
  const waiting = state.keySaved && !badKey && (inLine().length || checks.length || homeless().length)
  await native.wakeAt({ at: waiting ? at : 0 }).catch(() => undefined)
}

/** Sorts everything in line. Stops quietly when Gemini cannot be used and carries on later. */
export async function sortAll(now = false) {
  if (now && !sorting) { pausedUntil = 0; await forgetLimits() }
  if (sorting) return
  if (Date.now() < pausedUntil) return plan(pausedUntil)
  sorting = true
  badKey = false
  const tried = new Set<string>()
  try {
    // In case Android stops Ryuu halfway.
    if (inLine(now).length) await plan(Date.now() + 15 * 60_000)
    for (;;) {
      // Oldest first, but a file that ran into the limit before lets the others go ahead.
      const next = inLine(now).filter((i) => !tried.has(i.id)).reduce<Item | undefined>((a, b) => (a && (a.tries ?? 0) < (b.tries ?? 0) ? a : b), undefined)
      if (!next) break
      tried.add(next.id)
      await native.busy({ text: 'Sorting your files' }).catch(() => undefined)
      try { await sortItem(next); if (state.refresh) set({ refresh: undefined }) } catch (e) {
        const stopped = e instanceof GeminiProblem && e.reason !== 'refused' ? e : undefined
        await change(next.id, { status: 'unsorted', problem: itemOf(next.id)?.private ? undefined : stopped ? stopped.message : UNREADABLE, ...(stopped?.reason === 'limit' ? { tries: (next.tries ?? 0) + 1 } : {}) })
        if (stopped) { pause(stopped); break }
      }
    }
  } finally { sorting = false }
  if (!inLine().length && state.refresh) set({ refresh: undefined })
  await runChecks()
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
export const dropTag = (id: string, tag: string) => change(id, { tags: itemOf(id)?.tags.filter((t) => t !== tag) ?? [] })

export async function setPrivate(id: string, on: boolean) {
  const item = itemOf(id)
  if (!item) return
  await change(id, { private: on, ...(on && item.status === 'unsorted' ? { problem: undefined } : {}) })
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

const exists = ({ kind, name }: Check) => (kind === 'folder' ? state.folders : state.themes).includes(name)
let checks: Check[] = []
const keepChecks = async (next: Check[]) => { checks = next; await db.put('misc', 'checks', next) }
const BATCH = 150

async function fill(check: Check) {
  await keepChecks([...checks, check])
  void runChecks().then(() => { if (checks.length) void plan(pausedUntil) }).then(rest)
}

const themesNow = () => state.themes.join('|')
/** Files in Other that Gemini has not yet compared with the themes there are now. */
const homeless = () => state.items.filter((i) => i.status === 'ready' && i.files.length && !i.private && !i.placed && same(i.theme, 'Other') && i.judged !== themesNow())
const cardOf = (i: Item, n: number) => (itemOf(i.id)?.private ? [] : [`[${n + 1}] ${i.title} | ${i.folder} / ${i.theme} | ${i.summary} | ${i.tags.join(', ')}`])

/** Looks again at the files in Other, so none stays there once a theme fits it. */
async function findHomes() {
  const moved: Moved[] = []
  for (let part = homeless().slice(0, BATCH); part.length; part = homeless().slice(0, BATCH)) {
    const judged = themesNow()
    let places: { file: number; theme: string }[] = []
    try { places = await patiently(() => rehome(state.themes, part.flatMap(cardOf))) } catch (e) {
      // An answer that makes no sense is not asked for again and again.
      if (e instanceof GeminiProblem && e.reason !== 'refused') throw e
    }
    for (const [n, { id }] of part.entries()) {
      const item = itemOf(id)
      if (!item || item.private || item.placed || !same(item.theme, 'Other')) continue
      const theme = state.themes.find((t) => same(t, places.find((p) => p.file === n + 1)?.theme ?? ''))
      await change(id, { judged })
      if (!theme || same(theme, 'Other')) continue
      try {
        await arrange(id, theme, item.title, { suggested: undefined })
        const was = { id, folder: item.folder, theme: item.theme }
        const group = moved.find((m) => m.name === theme)
        if (group) group.was.push(was); else moved.push({ kind: 'theme', name: theme, was: [was] })
      } catch { /* a file that cannot be moved stays where it is */ }
    }
  }
  if (moved.length === 1 && !state.moved) await keepMoved(moved[0])
  else if (moved.length) say(`Moved out of Other: ${moved.map((m) => `${m.was.length} to ${m.name}`).join(', ')}.`)
}

let filling = false
/** Looks through the saved files for each new folder or theme. Waits for later when Gemini cannot be used. */
export async function runChecks() {
  if (filling || !(checks.length || (state.keySaved && homeless().length)) || Date.now() < pausedUntil) return
  filling = true
  try {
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
    await findHomes()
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
  const open = state.items.filter((i) => i.status === 'ready' && i.files.length && !i.private && !i.placed && !seen.has(i.id) && (check.kind === 'folder' ? i.folder : i.theme) !== check.name)
  for (let from = 0; from < open.length; from += BATCH) {
    const part = open.slice(from, from + BATCH)
    const chosen = new Set<string>()
    const numbers = await patiently(() => fitting(check.kind, check.name, part.flatMap(cardOf)))
    for (const n of numbers) if (part[n - 1]) chosen.add(part[n - 1].id)
    for (const id of chosen) {
      const item = itemOf(id)
      if (!item || item.private || item.placed || !exists(check)) continue
      try {
        await arrange(id, check.kind === 'theme' ? check.name : item.theme, item.title, check.kind === 'folder' ? { folder: check.name } : { suggested: undefined })
        was.push({ id, folder: item.folder, theme: item.theme })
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
  for (const { id, folder, theme } of moved.was) {
    const item = itemOf(id)
    if (item && (moved.kind === 'folder' ? item.folder : item.theme) === moved.name) await arrange(id, state.themes.includes(theme) || theme === UNSORTED ? theme : 'Other', item.title, { folder, placed: true })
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
  for (const item of state.items.filter((i) => i.folder === old)) await arrange(item.id, item.theme, item.title, { folder })
  return undefined
}

/** Only the user's own folders, and only once they are empty, so no file is ever lost with one. */
export async function removeFolder(folder: string) {
  if (!state.items.some((i) => i.folder === folder && i.files.length)) await keepFolders(state.folders.filter((f) => f !== folder))
}

export const setFolder = (id: string, folder: string) => {
  const item = itemOf(id)
  return item && arrange(id, item.theme, item.title, { folder, placed: true })
}

// ---- themes

const keepThemes = async (themes: string[]) => { set({ themes }); await db.put('misc', 'themes', themes) }

/** Returns what is wrong with the name, or undefined when the theme was made. */
export async function addTheme(name: string): Promise<string | undefined> {
  const theme = safeName(name, 40)
  if (!theme) return 'Type a name for the theme.'
  if (same(theme, UNSORTED) || state.themes.some((t) => same(t, theme))) return `There is already a theme called ${theme}.`
  await keepThemes([...state.themes.filter((t) => t !== 'Other'), theme, 'Other'])
  void fill({ kind: 'theme', name: theme })
  return undefined
}

export async function renameTheme(old: string, name: string): Promise<string | undefined> {
  const theme = safeName(name, 40)
  if (!theme || old === 'Other') return 'Type a name for the theme.'
  if (theme === old) return undefined
  if (same(theme, UNSORTED) || state.themes.some((t) => t !== old && same(t, theme))) return `There is already a theme called ${theme}.`
  await keepThemes(state.themes.map((t) => (t === old ? theme : t)))
  for (const item of state.items.filter((i) => i.theme === old)) await arrange(item.id, theme, item.title)
  return undefined
}

/** Files are never deleted with their theme: they move to Other. */
export async function removeTheme(theme: string) {
  if (theme === 'Other') return
  await keepThemes(state.themes.filter((t) => t !== theme))
  for (const item of state.items.filter((i) => i.theme === theme)) await arrange(item.id, 'Other', item.title)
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
    for (const one of shared) await receive(one)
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
  set({ model: id, refresh: pausedUntil && inLine().length ? pausedUntil : undefined })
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
  // Work that was cut off when the app closed starts again.
  const items2 = (await lighten(items)).map((i): Item => (i.status === 'downloading' ? { ...i, status: i.files.length ? 'unsorted' : 'waiting', files: i.files } : i.status === 'sorting' ? { ...i, status: 'unsorted' } : i))
  set({ ready: true, items: items2.sort((a, b) => b.added - a.added), themes: themes ?? FIRST_THEMES, folders: folders ?? [], moved, keySaved: saved, model: await chosenModel() })
  // Songs from Spotify links were in Audio, and the user's own files in several folders, before they had one of their own.
  const newHome = (i: Item) => (i.key.startsWith('spotify:') && i.folder === 'Audio' && !i.placed ? 'Spotify' : OLD_FOLDERS.includes(i.folder) && !state.folders.includes(i.folder) ? FILES : undefined)
  for (const i of state.items) { const folder = newHome(i); if (folder) await arrange(i.id, i.theme, i.title, { folder }).catch(() => undefined) }
  native.addListener('progress', ({ job, percent }) => { if (itemOf(job)) set({ progress: { ...state.progress, [job]: percent } }) })
  native.addListener('shared', () => void takeShared().then(rest))
  native.addListener('wake', () => void sortAll().then(rest))
  pausedUntil = await limitedUntil()
  if (pausedUntil && inLine().length) set({ refresh: pausedUntil })
  await takeShared()
  // Sorting first: saving with nothing to save would report that all work is done.
  void sortAll()
  void fetchAll()
  if (inBackground) return
  addEventListener('online', () => { if (!state.refresh) pausedUntil = 0; void sortAll() })
  setInterval(() => { if (Date.now() >= pausedUntil && (inLine().length || checks.length || homeless().length)) void sortAll() }, 60_000)
}
