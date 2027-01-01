/**
 * The Wi-Fi link between the user's phone and laptop, one way only: the laptop shows what is on the phone.
 * On the phone this answers; on the laptop it keeps titles, pictures and texts up to date. The files themselves
 * stay on the phone and come over only while one is open on the laptop.
 */
import { db } from './db'
import { native, onPhone, type Ask } from './native'
import { getState, setPhone, whenAsked } from './store'
import { PHONE, type Item, type Texts } from './types'

// ---- on the phone

type Card = { item: Item; texts?: Texts; thumb?: string }
const shown = (i: Item) => i.files.length > 0
const stampOf = (i: Item) => i.changed ?? i.added

/** Only what the laptop shows. Where a file is kept on the phone stays on the phone. */
const light = ({ id, key, url, folder, theme, kind, title, creator, seconds, summary, tags, notes, files, pictured, private: hidden, added, ...i }: Item): Item => ({
  id, key, url, folder, theme, kind, title, creator, seconds, summary, tags, notes, pictured, private: hidden, added, status: 'ready', changed: i.changed ?? added,
  files: files.map((f, n) => ({ ...f, path: `${PHONE}${id}/${n}` })),
})

export async function answerTo(ask: Ask): Promise<unknown> {
  const { items } = getState()
  if (ask.what === 'index') return items.filter(shown).map((i) => [i.id, stampOf(i)])
  if (ask.what === 'file') {
    const file = items.find((i) => i.id === ask.ids?.[0])?.files[ask.n ?? 0]
    return file ? { path: file.path, mime: file.mime } : {}
  }
  return Promise.all((ask.ids ?? []).slice(0, BATCH).flatMap((id) => items.find((i) => i.id === id && shown(i)) ?? [])
    .map(async (i): Promise<Card> => ({ item: light(i), texts: await db.get<Texts>('texts', i.id), thumb: await db.get<string>('thumbs', i.id) })))
}
whenAsked(async (ask) => native.answer({ id: ask.id, body: JSON.stringify(await answerTo(ask).catch(() => ({}))) }))

// ---- on the laptop

const BATCH = 50
let syncing = false

/** Quietly does nothing when no phone is connected or it is out of reach. */
export async function syncPhone() {
  if (onPhone || syncing) return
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
  } catch { /* out of reach halfway: what has come stays, and the rest follows next time */ } finally { syncing = false }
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
  setPhone({ link: undefined })
}

export async function startPhone() {
  if (onPhone) return
  setPhone({ phone: (await db.all<Item>('phone')).sort((a, b) => b.added - a.added) })
  void syncPhone()
  addEventListener('focus', () => void syncPhone())
  setInterval(() => { if (document.visibilityState === 'visible') void syncPhone() }, 60_000)
}
