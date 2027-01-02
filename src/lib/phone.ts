/**
 * The Wi-Fi link between the user's phone and laptop, one way only: the laptop shows what is on the phone.
 * On the phone this answers; on the laptop it keeps titles, pictures and texts up to date. The files themselves
 * stay on the phone and come over only while one is open on the laptop.
 */
import { albumsReady, bringAlbums, getAlbums, type Album } from './albums'
import { db } from './db'
import { placeFor, safeName } from './names'
import { native, onPhone, type Ask } from './native'
import { getState, say, setPhone, sortAll, takeBack, whenAsked } from './store'
import { PHONE, type Item, type Texts } from './types'

// ---- on the phone

/** Gemini's whole answer stays on the phone: nothing on the laptop needs it, and it would only make the backup big. */
const shortTexts = async (id: string) => { const t = await db.get<Texts>('texts', id); return t && { ...t, raw: undefined } }
type Card = { item: Item; texts?: Texts; thumb?: string }
/** Locked files stay on the phone altogether: a laptop cannot ask for the fingerprint. */
const shown = (i: Item) => i.files.length > 0 && !(i.private && getState().lock)
const stampOf = (i: Item) => i.changed ?? i.added

/** Only what the laptop shows. Where a file is kept on the phone stays on the phone. */
const light = ({ id, key, url, folder, theme, sub, kept, kind, title, creator, seconds, summary, tags, notes, files, pictured, private: hidden, starred, added, check, named, placed, given, dropped, read, noted, ...i }: Item): Item => ({
  id, key, url, folder, theme, sub, kept, kind, title, creator, seconds, summary, tags, notes, pictured, private: hidden, starred, added, check, named, placed, given, dropped, read, noted, status: 'ready', changed: i.changed ?? added,
  files: files.map((f, n) => ({ ...f, path: `${PHONE}${id}/${n}`, ending: /\.([a-z0-9]{1,8})$/i.exec(f.path)?.[1] })),
})

export async function answerTo(ask: Ask): Promise<unknown> {
  const { items } = getState()
  if (ask.what === 'index') return items.filter(shown).map((i) => [i.id, stampOf(i)])
  if (ask.what === 'library') {
    await albumsReady()
    const { themes, songThemes, folders, inside } = getState()
    return { themes, songThemes, folders, inside, albums: getAlbums() }
  }
  if (ask.what === 'file') {
    const file = items.find((i) => i.id === ask.ids?.[0] && shown(i))?.files[ask.n ?? 0]
    return file ? { path: file.path, mime: file.mime } : {}
  }
  return Promise.all((ask.ids ?? []).slice(0, BATCH).flatMap((id) => items.find((i) => i.id === id && shown(i)) ?? [])
    .map(async (i): Promise<Card> => ({ item: light(i), texts: await shortTexts(i.id), thumb: await db.get<string>('thumbs', i.id) })))
}
whenAsked(async (ask) => native.answer({ id: ask.id, body: JSON.stringify(await answerTo(ask).catch(() => ({}))) }))

// ---- on the laptop

const BATCH = 50
let syncing = false
let running: Promise<void> | undefined

/** Quietly does nothing when no phone is connected or it is out of reach. */
/** One at a time; who asks meanwhile waits for the one that is running. */
export const syncPhone = () => (running ??= sync().finally(() => { running = undefined }))
/** For the Refresh button: asks the phone for everything that changed, now. Says how it went. */
export async function refresh() {
  await running
  await db.put('misc', 'phoneStamp', undefined)
  await syncPhone()
  void sortAll()
  const { link } = getState()
  say(!link ? 'Everything is up to date.' : link.near ? `Up to date with ${link.name}.` : link.problem ?? `${link.name} was not found. Open Ryuu on it, with both on the same Wi-Fi.`)
}
async function sync() {
  if (onPhone) return
  syncing = true
  try {
    const { phone: name } = await native.linked()
    if (!name) { if (getState().link) setPhone({ link: undefined }); return }
    const { near, stamp, problem } = await native.phoneHello()
    setPhone({ link: { name, near, problem } })
    if (!near || stamp === (await db.get('misc', 'phoneStamp'))) return
    const index = JSON.parse((await native.phoneAsk({ what: 'index' })).body) as [string, number][]
    const have = new Map(getState().phone.map((i) => [i.id, i]))
    const there = new Set(index.map(([id]) => id))
    const gone = [...have.keys()].filter((id) => !there.has(id))
    await drop(gone)
    const wanted = index.filter(([id, at]) => have.get(id)?.changed !== at).map(([id]) => id)
    for (let from = 0; from < wanted.length; from += BATCH) {
      const cards = JSON.parse((await native.phoneAsk({ what: 'cards', ids: wanted.slice(from, from + BATCH) })).body) as Card[]
      const came: Item[] = []
      for (const { item, texts, thumb } of cards) {
        // Nothing but this phone's own files can be meant by a path from the phone.
        if (!/^[\w-]{1,64}$/.test(item.id) || getState().items.some((i) => i.id === item.id)) continue
        const safe: Item = { ...item, files: item.files.map((f, n) => ({ ...f, path: `${PHONE}${item.id}/${n}` })) }
        if (texts) await db.put('texts', item.id, { ...texts, id: item.id })
        if (thumb?.startsWith('data:image/')) await db.put('thumbs', item.id, thumb)
        await db.put('phone', item.id, safe)
        came.push(safe)
      }
      const ids = new Set(came.map((i) => i.id))
      setPhone({ phone: [...getState().phone.filter((i) => !ids.has(i.id)), ...came].sort((a, b) => b.added - a.added) })
    }
    await db.put('misc', 'phoneStamp', stamp)
  } catch { /* out of reach halfway: what has come stays, and the rest follows next time */ } finally {
    syncing = false
    if (getState().link?.near) void runBackup()
  }
}

// ---- the backup on the PC

/** `done` says which files are in the backup, and where. Files deleted on the phone stay in it: that is what it is for. */
type Backup = { on: boolean; done: Record<string, string>; kept: Item[] }
const EMPTY: Backup = { on: false, done: {}, kept: [] }
/** For files that came without their ending. */
const ENDINGS: Record<string, string> = { 'video/mp4': 'mp4', 'image/jpeg': 'jpg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'application/pdf': 'pdf', 'text/plain': 'txt' }
let backup: Backup | undefined
const getBackup = async () => (backup ??= (await db.get<Backup>('misc', 'backup')) ?? EMPTY)
const keepBackup = async (more: Partial<Backup>) => { backup = { ...(await getBackup()), ...more }; await db.put('misc', 'backup', backup) }

export async function setBackup(on: boolean) {
  await keepBackup({ on })
  setPhone({ backup: on ? { left: 0, total: 0 } : undefined })
  if (on) void syncPhone()
}
/** Another folder is filled from the start. */
export async function moveBackup() {
  const before = (await native.backupInfo()).folder
  const { folder } = await native.backupChoose()
  if (folder === before) return
  await keepBackup({ done: {}, kept: [] })
  void runBackup()
}

let saving = false
/** Copies what is new on the phone to the PC, one file at a time. Stops quietly when the phone goes away and goes on next time. */
export async function runBackup() {
  if (saving || syncing || !(await getBackup()).on) return
  saving = true
  let problem: string | undefined
  try {
    const { done, kept } = await getBackup()
    const places = { ...done }
    const used = new Set(Object.values(places).map((p) => p.toLowerCase()))
    const jobs = getState().phone.flatMap((i) => i.files.map((f, n) => {
      const id = `${i.id}/${n}`
      const mine = places[id]
      const end = f.ending ?? ENDINGS[f.mime] ?? f.mime.split('/')[1] ?? 'bin'
      const to = placeFor(i.folder, i.theme, safeName(i.title) || 'File', end, (p) => p.toLowerCase() !== mine?.toLowerCase() && used.has(p.toLowerCase()), i.files.length > 1 ? n + 1 : undefined, i.sub)
      used.add(to.toLowerCase())
      return { id, item: i, to, old: mine, size: f.size, from: f.path }
    })).filter((j) => j.to !== j.old)
    setPhone({ backup: { left: jobs.length, total: getState().phone.length } })
    const room = jobs.reduce((n, j) => n + (j.old ? 0 : j.size), 0)
    const { free } = await native.backupInfo()
    if (room > free - 1e9) { problem = `There is not enough free space: ${Math.ceil(room / 1e9)} GB is needed.`; return }
    let left = jobs.length
    for (const j of jobs) {
      if (!(await getBackup()).on || !getState().link?.near) return
      try {
        await native.backupFile({ from: j.from, to: j.to, old: j.old, size: j.size })
        places[j.id] = j.to
        await keepBackup({ done: { ...places } })
      } catch (e) {
        // A file that is gone on the phone has nothing to copy; anything else is tried again next time.
        if (!/gone/.test((e as Error).message)) { problem = 'The phone stopped answering. The backup goes on when it is back.'; return }
      }
      setPhone({ backup: { left: --left, total: getState().phone.length } })
    }
    // What Ryuu knows about the files goes next to them, also for files that have left the phone since.
    const now = getState().phone.map((i): Item => ({ ...i, files: i.files.flatMap((f, n) => (places[`${i.id}/${n}`] ? [{ ...f, ending: undefined, path: places[`${i.id}/${n}`] }] : [])) })).filter((i) => i.files.length)
    const here = new Set(now.map((i) => i.id))
    const all = [...now, ...kept.filter((i) => !here.has(i.id))]
    const print = JSON.stringify(all)
    if (jobs.length || print !== JSON.stringify(kept)) {
      const texts = (await Promise.all(all.map((i) => shortTexts(i.id)))).filter(Boolean)
      const more = JSON.parse((await native.phoneAsk({ what: 'library' })).body) as object
      await native.backupLibrary({ data: JSON.stringify({ ryuu: 1, made: Date.now(), items: all, texts, ...more }) })
      await keepBackup({ kept: all })
    }
  } catch { problem = 'The backup could not go on. It is tried again in a minute.' } finally {
    saving = false
    const now = getState().backup
    if (now) setPhone({ backup: { ...now, problem } })
  }
}

async function drop(ids: string[]) {
  if (!ids.length) return
  const gone = new Set(ids)
  setPhone({ phone: getState().phone.filter((i) => !gone.has(i.id)) })
  for (const id of ids) await Promise.all([db.remove('phone', id), db.remove('texts', id), db.remove('thumbs', id)])
}

export async function acceptPhone(yes: boolean) {
  await native.linkAccept({ yes })
  if (!yes) return
  await db.put('misc', 'phoneStamp', undefined)
  void syncPhone()
}
/** The phone's files leave this laptop's library; nothing changes on the phone. */
export async function unlinkPhone() {
  await native.unlink()
  await drop(getState().phone.map((i) => i.id))
  await db.put('misc', 'phoneStamp', undefined)
  // The backup itself stays on the PC.
  await keepBackup({ on: false })
  setPhone({ link: undefined, backup: undefined })
}

export async function startPhone() {
  if (onPhone) return
  setPhone({ phone: (await db.all<Item>('phone')).sort((a, b) => b.added - a.added), backup: (await getBackup()).on ? { left: 0, total: 0 } : undefined })
  void syncPhone()
  addEventListener('focus', () => void syncPhone())
  setInterval(() => { if (document.visibilityState === 'visible') void syncPhone() }, 60_000)
}

// ---- bringing a backup back

type Saved = { ryuu: number; items: Item[]; texts: Texts[]; themes?: string[]; songThemes?: string[]; folders?: string[]; inside?: string[][]; albums?: Album[] }
/** Reads the list that lies next to the files of a backup, after the user has copied both into the Ryuu folder. Gives how many files came back. */
export async function restore(): Promise<number> {
  let saved: Saved
  try {
    const { data } = await native.read({ path: 'ryuu-library.json' })
    saved = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)))) as Saved
  } catch { throw new Error('No backup was found. Copy everything from the Ryuu Backup folder on your PC into the Ryuu folder first.') }
  if (saved.ryuu !== 1 || !Array.isArray(saved.items)) throw new Error('This backup cannot be read.')
  const { paths } = await native.missing({ paths: saved.items.flatMap((i) => i.files.map((f) => f.path)) })
  const gone = new Set(paths)
  const count = await takeBack(saved.items.map((i) => ({ ...i, files: i.files.filter((f) => !gone.has(f.path)) })).filter((i) => i.files.length), saved.texts ?? [], saved)
  await bringAlbums(saved.albums ?? [])
  return count
}
