/** Chat threads: finds files, answers from them, and proposes changes that wait for a yes. */
import { useSyncExternalStore } from 'react'
import { db } from './db'
import { GeminiProblem, patiently, reply, widen, type Turn } from './gemini'
import { makeDoc, search, wordsOf, type Doc } from './search'
import { addTag, everything, getState, itemOf, rename, setTheme, themesFor } from './store'
import type { Item, Message, Proposal, Texts, Thread } from './types'

let threads: Thread[] = []
let busy: string | undefined
let view = { threads, busy }
const listeners = new Set<() => void>()
function tell() { view = { threads, busy }; listeners.forEach((l) => l()) }
export const useChat = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => view)

export async function startChat() {
  threads = (await db.all<Thread>('threads')).sort((a, b) => b.updated - a.updated)
  tell()
}

async function keep(thread: Thread) {
  threads = [thread, ...threads.filter((t) => t.id !== thread.id)].sort((a, b) => b.updated - a.updated)
  tell()
  await db.put('threads', thread.id, thread)
}
export async function dropThread(id: string) {
  threads = threads.filter((t) => t.id !== id)
  tell()
  await db.remove('threads', id)
}

// ---- searching

const made = new Map<string, { item: Item; doc: Doc; texts?: Texts }>()
async function library() {
  const saved = everything().filter((i) => i.files.length)
  const missing = saved.filter((i) => made.get(i.id)?.item !== i)
  // The first search reads everything in one go, which is far quicker than file by file.
  const every = missing.length > 50 ? new Map((await db.all<Texts>('texts')).map((t) => [t.id, t])) : undefined
  await Promise.all(missing.map(async (item) => {
    const texts = every ? every.get(item.id) : await db.get<Texts>('texts', item.id)
    made.set(item.id, { item, doc: makeDoc(item, texts), texts })
  }))
  const ids = new Set(saved.map((i) => i.id))
  for (const id of made.keys()) if (!ids.has(id)) made.delete(id)
  return saved.map((i) => made.get(i.id)!)
}

/** Search box: instant, on this device, no Gemini. */
export async function quickSearch(query: string): Promise<Item[]> {
  const all = await library()
  return search(all.map((e) => e.doc), query).flatMap((h) => made.get(h.id)?.item ?? [])
}

/** The part of a long text where the words that were asked for appear closest together. */
export function excerpt(text: string, words: string[], size = 1200): string {
  if (text.length <= size) return text
  const low = text.toLowerCase()
  const at = words.flatMap((w) => { const all: number[] = []; for (let i = low.indexOf(w); w && i >= 0 && all.length < 200; i = low.indexOf(w, i + 1)) all.push(i); return all }).sort((a, b) => a - b)
  if (!at.length) return `${text.slice(0, size)}…`
  let best = at[0]
  let most = 0
  for (const from of at) {
    const count = at.filter((p) => p >= from && p < from + size * 0.8).length
    if (count > most) { most = count; best = from }
  }
  const begin = Math.max(0, Math.round(best - size * 0.1))
  return `${begin ? '…' : ''}${text.slice(begin, begin + size)}…`
}

function card(n: number, item: Item, texts: Texts | undefined, words: string[]) {
  const long = n <= 6 ? 1500 : 400
  return [
    `[${n}] ${item.title}`, `Folder: ${[item.folder, item.theme, ...(item.sub ?? [])].join(' / ')}. Saved ${new Date(item.added).toDateString()}.${item.creator ? ` By ${item.creator}.` : ''}`,
    item.summary && `Summary: ${item.summary}`, item.tags.length && `Tags: ${item.tags.join(', ')}`,
    item.notes.length && `AI notes: ${item.notes.map((x) => `${x.kind}: ${x.text}${x.use ? ` (${x.use})` : ''}${x.link ? ` ${x.link}` : ''}${x.at !== undefined ? ` (at ${x.at}s)` : ''}${x.unsure ? ' (unsure)' : ''}`).join(' | ').slice(0, 3000)}`,
    texts?.caption && `Caption: ${excerpt(texts.caption, words, 500)}`, texts?.onScreen && `On screen: ${excerpt(texts.onScreen, words, 500)}`,
    texts?.transcript && `Speech: ${excerpt(texts.transcript, words, long)}`,
  ].filter(Boolean).join('\n')
}

/** Sentence-long questions share a few words with many files; only close matches are worth showing. */
const close = <T extends { score: number }>(hits: T[]) => hits.filter((h) => h.score >= hits[0].score * 0.35)

export async function answer(turns: Turn[]): Promise<Omit<Message, 'role' | 'at'>> {
  const question = turns.at(-1)!.text
  const all = await library()
  const hidden = all.filter((e) => e.item.private)
  // Private files are only ever searched here on the device.
  const own = close(search(hidden.map((e) => e.doc), question)).slice(0, 3).map((h) => h.id)
  try {
    const open = all.filter((e) => !e.item.private)
    const extra = await patiently(() => widen(turns), 40_000)
    const words = [...new Set([...wordsOf(question), ...extra.flatMap(wordsOf)])].filter((w) => w.length > 1)
    const hits = search(open.map((e) => e.doc), question, extra).slice(0, 14).map((h) => h.id)
    // The newest files are always included, for questions such as "the last thing I saved".
    const ids = [...new Set([...hits, ...open.slice(0, 4).map((e) => e.item.id)])]
    const counts = new Map<string, number>()
    for (const { item } of open) counts.set(`${item.folder} / ${item.theme}`, (counts.get(`${item.folder} / ${item.theme}`) ?? 0) + 1)
    const cards = [`Whole library: ${open.length} files. ${[...counts].map(([k, n]) => `${k}: ${n}`).join('; ')}`, ...ids.map((id, i) => card(i + 1, made.get(id)!.item, made.get(id)!.texts, words))]
    const got = await patiently(() => reply(turns, cards, getState().themes, getState().songThemes), 40_000)
    const pick = (n: number) => ids[n - 1] as string | undefined
    const proposals = got.changes.flatMap((c): Proposal[] => {
      const itemId = pick(c.file)
      const value = c.type === 'theme' ? themesFor(itemId ? made.get(itemId)!.item.folder : '').find((t) => t.toLowerCase() === c.value.trim().toLowerCase()) : c.value.trim()
      // What is on the phone is changed on the phone.
      return itemId && itemOf(itemId) && value ? [{ type: c.type, itemId, value, state: 'asked' }] : []
    })
    // The numbers are only between Ryuu and Gemini.
    const text = got.text.replace(/(?:\b(?:files?|videos?|photos?)\s*)?\[(\d+)\]/gi, (all, n) => (pick(Number(n)) ? `“${made.get(pick(Number(n))!)!.item.title}”` : all))
    return { text, items: [...new Set([...got.files.flatMap((n) => pick(n) ?? []), ...own])], proposals: proposals.length ? proposals : undefined }
  } catch (e) {
    if (!(e instanceof GeminiProblem)) throw e
    const items = close(search(all.map((x) => x.doc), question)).slice(0, 6).map((h) => h.id)
    return { text: `${e.message} ${items.length ? 'These files match your words:' : 'No file matches your words.'}`, items }
  }
}

/** Adds a question to a thread, or starts a new one. Returns the thread's id. */
export async function send(text: string, id?: string): Promise<string> {
  const old = threads.find((t) => t.id === id)
  const asked: Message = { role: 'user', text, at: Date.now() }
  let thread: Thread = old ? { ...old, messages: [...old.messages, asked], updated: Date.now() }
    : { id: crypto.randomUUID(), title: text.length > 48 ? `${text.slice(0, 48).trimEnd()}…` : text, messages: [asked], updated: Date.now() }
  busy = thread.id
  await keep(thread)
  void (async () => {
    let got: Omit<Message, 'role' | 'at'>
    try { got = await answer(thread.messages.map(({ role, text }) => ({ role, text }))) } catch { got = { text: 'Something went wrong while searching. Please ask again.' } }
    busy = undefined
    if (!threads.some((t) => t.id === thread.id)) { tell(); return }
    thread = { ...thread, messages: [...thread.messages, { role: 'ryuu', at: Date.now(), ...got }], updated: Date.now() }
    await keep(thread)
  })()
  return thread.id
}

export async function decide(threadId: string, at: number, index: number, yes: boolean) {
  const thread = threads.find((t) => t.id === threadId)
  const wish = thread?.messages.find((m) => m.at === at && m.role === 'ryuu')?.proposals?.[index]
  if (!thread || wish?.state !== 'asked') return
  if (yes) {
    if (wish.type === 'theme') await setTheme(wish.itemId, wish.value)
    else if (wish.type === 'rename') await rename(wish.itemId, wish.value)
    else await addTag(wish.itemId, wish.value)
  }
  await keep({ ...thread, messages: thread.messages.map((m) => (m.at === at && m.role === 'ryuu' ? { ...m, proposals: m.proposals?.map((p, i) => (i === index ? { ...p, state: yes ? 'done' : 'declined' } : p)) } : m)) })
}
