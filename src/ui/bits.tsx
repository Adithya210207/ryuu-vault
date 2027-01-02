import { memo, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react'
import { db } from '../lib/db'
import { atOf } from '../lib/inside'
import { native, onPhone, readClipboard } from '../lib/native'
import { refresh } from '../lib/phone'
import { opened } from '../lib/order'
import { findLinks } from '../lib/sources'
import { addOwn, closeMoved, save, say, setStarred, undoMoved, useProgress, useStore } from '../lib/store'
import { onThePhone, type Item, type Kind } from '../lib/types'
import { Icon, type IconName } from './Icon'

export const go = (hash: string) => { location.hash = hash }
export const folderHash = (...at: string[]) => `#/f/${at.map(encodeURIComponent).join('/')}`
/** The way to a place in the library. The place itself is a link only where another page shows this. */
export const Crumbs = ({ at, linked }: { at: string[]; linked?: boolean }) => (
  <p className="crumbs">{!linked && <><a href="#/">Library</a> › </>}{at.map((name, n) => <span key={n}>{n > 0 && ' › '}{linked || n < at.length - 1 ? <a href={folderHash(...at.slice(0, n + 1))}>{name}</a> : name}</span>)}</p>
)
/** With `at`, a video or song opens at that second. */
export const itemHash = (id: string, at?: number) => `#/i/${id}${at ? `/${Math.floor(at)}` : ''}`

/** On a list of cards: remembers the list, so that the files in it can be swiped through once one is open. */
export const openedFrom = (list: Item[]) => (e: MouseEvent) => {
  const card = (e.target as Element).closest<HTMLAnchorElement>('a.card')
  if (card) opened(list.map((i) => i.id), card.hash.split('/')[2])
}

const query = matchMedia('(min-width: 900px)')
export const useWide = () => useSyncExternalStore((l) => { query.addEventListener('change', l); return () => query.removeEventListener('change', l) }, () => query.matches)

export const length = (s?: number) => (s ? `${s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` : Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '')
export const size = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`)
export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export const KIND_ICON: Record<Kind, IconName> = { video: 'video', photo: 'photo', audio: 'music', document: 'file' }

/** The day is only named when it is not today. */
export const clock = (at: number) => new Date(at).toLocaleString(undefined, { ...(new Date(at).toDateString() === new Date().toDateString() ? {} : { weekday: 'long' }), hour: 'numeric', minute: '2-digit' })

/** Preview pictures are read one by one, only for what is on screen. The last few hundred are kept at hand. */
const pictures = new Map<string, string>()
export function usePicture(item?: Item): string | undefined {
  const key = item?.pictured ? `${item.id} ${item.pictured}` : ''
  const [got, setGot] = useState<{ key: string; data: string }>()
  useEffect(() => {
    if (!key || pictures.has(key)) return
    let live = true
    void db.get<string>('thumbs', item!.id).then((data) => {
      if (!data) return
      if (pictures.size >= 300) pictures.delete(pictures.keys().next().value!)
      pictures.set(key, data)
      if (live) setGot({ key, data })
    })
    return () => { live = false }
  }, [key])
  return got?.key === key ? got.data : pictures.get(key)
}
export function Picture({ item }: { item: Item }) {
  const picture = usePicture(item)
  return picture ? <img src={picture} alt="" /> : <Icon name={KIND_ICON[item.kind]} size={26} />
}

/** Draws a long list a page at a time as it is scrolled, and remembers how far for the way back. */
const PAGE = 60
const reached = new Map<string, number>()
export function usePages<T>(all: T[], place = location.hash): [T[], ReactNode] {
  const [, redraw] = useState(0)
  const end = useRef<HTMLDivElement>(null)
  const shown = reached.get(place) ?? PAGE
  useEffect(() => {
    if (!end.current) return
    const watch = new IntersectionObserver(([e]) => { if (e.isIntersecting) { reached.set(place, shown + PAGE); redraw((n) => n + 1) } }, { rootMargin: '900px' })
    watch.observe(end.current)
    return () => watch.disconnect()
  }, [place, shown, all.length > shown])
  return [all.slice(0, shown), all.length > shown && <div ref={end} className="more" />]
}

export const Thumb = ({ item }: { item: Item }) => (
  <span className="thumb">
    <Picture item={item} />
    {(item.seconds || item.files.length > 1) && <span className="badge">{item.files.length > 1 ? item.files.length : length(item.seconds)}</span>}
    {onThePhone(item) && <span className="badge away"><Icon name="phone" size={14} /><span className="sr-only">On your phone</span></span>}
    {item.private && <span className="badge left"><Icon name="lock" size={13} /><span className="sr-only">Private</span></span>}
  </span>
)

export function status(item: Item, percent?: number): string | undefined {
  switch (item.status) {
    case 'waiting': return 'Waiting to download'
    case 'downloading': return percent ? `Downloading ${percent}%` : 'Downloading'
    case 'sorting': return 'Gemini is sorting this'
    case 'unsorted': return item.private ? 'Private: choose a theme yourself' : item.problem ?? 'Waiting to be sorted'
    case 'choose': return 'Choose the right song'
    case 'failed': return item.problem
    default: return item.again === undefined ? undefined : 'To be read again'
  }
}

export const Card = memo(function Card({ item, where, picked, onPick }: { item: Item; where?: boolean; picked?: boolean; onPick?: () => void }) {
  const now = status(item, useProgress(item.id))
  const inside = <>
    <Thumb item={item} />
    {picked !== undefined && <span className="tick">{picked && <Icon name="check" size={16} />}</span>}
    <span className="card-text">
      <b>{item.title}</b>
      {item.masked ? <small>Tap to open it</small> : now ? <small className={item.status === 'failed' ? 'bad' : 'now'}>{now}</small> : <small>{where ? atOf(item).join(' › ') : item.summary}</small>}
    </span></>
  return onPick ? <button className="card" aria-pressed={!!picked} onClick={onPick}>{inside}</button> : <a className="card" href={itemHash(item.id)}>{inside}</a>
})

export function Grid({ items, where }: { items: Item[]; where?: boolean }) {
  const [shown, more] = usePages(items)
  return <><ul className="grid">{shown.map((i) => <li key={i.id}><Card item={i} where={where} /></li>)}</ul>{more}</>
}

export const Empty = ({ icon, title, children }: { icon: IconName; title: string; children?: ReactNode }) => (
  <div className="empty"><Icon name={icon} size={34} /><h2>{title}</h2>{children}</div>
)

/** What happened after a new folder or theme was made, with a way back. */
export function Moves() {
  const { checking, moved } = useStore()
  if (checking) return <div className="notice" role="status"><p>Looking through your files for <b>{checking}</b>…</p></div>
  if (!moved) return null
  return (
    <div className="notice" role="status"><p>Moved {count(moved.was.length, 'file')} to <b>{moved.name}</b>.</p>
      <div className="row"><button className="pill" onClick={() => void undoMoved()}>Undo</button><button className="pill solid" onClick={() => void closeMoved()}>OK</button></div></div>
  )
}

/** Links pasted here open a preview; single songs and plain files have nothing to choose, so they save at once. */
export async function open(text: string) {
  const links = findLinks(text)
  if (links.length === 1 && (links[0].kind === 'media' || links[0].kind === 'list')) go(`#/add/${encodeURIComponent(links[0].url)}`)
  else await save(text)
}

export async function pickFiles() {
  try {
    const { files } = await native.pick()
    if (files.length) { say(`Adding ${count(files.length, 'file')}`); await addOwn(files) }
  } catch (e) { say(/access/i.test((e as Error).message) ? (e as Error).message : 'Those files could not be read.') }
}

export function PasteBar() {
  const [text, setText] = useState('')
  const submit = (value: string) => { if (value.trim()) { void open(value); setText('') } }
  return (
    <form className="paste-bar" onSubmit={(e) => { e.preventDefault(); submit(text) }}>
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste a link" aria-label="Paste a link" inputMode="url" autoCapitalize="off" autoComplete="off" spellCheck={false} />
      {text ? <button className="send" aria-label="Look at this link"><Icon name="arrow" size={20} /></button>
        : <button type="button" className="icon-btn" aria-label="Paste from clipboard" onClick={() => void readClipboard().then(submit, () => say('Ryuu could not read the clipboard. Paste into the box instead.'))}><Icon name="paste" /></button>}
      <button type="button" className="icon-btn main" aria-label="Add files from this device" title="Add files from this device" onClick={() => void pickFiles()}><Icon name="plus" size={20} /></button>
    </form>
  )
}

export function Toast() {
  const { message } = useStore()
  const [gone, setGone] = useState(0)
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setGone(message.at), 5000)
    return () => clearTimeout(timer)
  }, [message])
  return (
    <div className="toast-area" role="status">
      {message && message.at !== gone && <p className="toast">{message.text}{message.item && <a className="link" href={itemHash(message.item)} onClick={() => setGone(message.at)}>Open</a>}</p>}
    </div>
  )
}

/** A question that has to be answered before anything is deleted, or with `calm` moved. */
export function Confirm({ title, text, yes, no = 'Cancel', calm, onYes, onClose }: { title: string; text: string; yes: string; no?: string; calm?: boolean; onYes: () => void; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => { box.current?.showModal() }, [])
  return (
    <dialog ref={box} onClose={onClose} onClick={(e) => { if (e.target === box.current) onClose() }}>
      <div className="dialog"><h2>{title}</h2><p>{text}</p>
        <div className="row end"><button className="pill" onClick={onClose} autoFocus>{no}</button><button className={calm ? 'pill solid' : 'pill danger'} onClick={() => { onYes(); onClose() }}>{yes}</button></div>
      </div>
    </dialog>
  )
}

/** On the laptop: everything that changed on the phone, now. */
function Refresh() {
  const [busy, setBusy] = useState(false)
  return <button className={`icon-btn${busy ? ' turning' : ''}`} aria-label="Refresh" title="Refresh" disabled={busy} onClick={() => { setBusy(true); void refresh().finally(() => setBusy(false)) }}><Icon name="refresh" /></button>
}

export const Top = ({ title, note, back, children }: { title: string; note?: string; back?: boolean; children?: ReactNode }) => (
  <header className="top">{back && <button className="icon-btn" aria-label="Back" onClick={() => (history.length > 1 ? history.back() : go('#/'))}><Icon name="back" /></button>}
    <div className="top-text"><h1 className={title.length > 14 ? 'long' : undefined}>{title}</h1>{note && <p>{note}</p>}</div>{children}{!onPhone && <Refresh />}</header>
)

/** A folder with its newest files looking out over the front. Files without a picture show as paper. */
export function Fold({ items }: { items: Item[] }) {
  const shown = [...items].sort((a, b) => Number(!!b.pictured) - Number(!!a.pictured) || b.added - a.added).slice(0, 2)
  return <span className="fold">{shown.map((i) => <span className="sheet" key={i.id}><Picture item={i} /></span>)}<span className="front" /></span>
}

/** Makes a file a favourite. What is on the phone is starred on the phone. */
export function Star({ item }: { item: Item }) {
  const on = !!item.starred
  return <button className="icon-btn star" aria-pressed={on} aria-label={on ? 'Remove from Favourites' : 'Add to Favourites'} title={on ? 'In Favourites' : 'Add to Favourites'}
    onClick={() => { if (onThePhone(item)) say('This file is on your phone. Star it there.'); else void setStarred(item.id, !on).then(() => say(on ? 'Removed from Favourites' : `Added to Favourites in ${item.folder}`)) }}><Icon name="star" size={20} /></button>
}

type Place = { name: string; items: Item[]; href: string; star?: boolean }
/** One level of the library: sources on the first page, themes inside a source. `star` marks the Favourites folder. */
export const Places = ({ places, word = 'file', children }: { places: Place[]; word?: string; children?: ReactNode }) => (
  <ul className="places">{places.map((p) => <li key={p.href}><a href={p.href}><Fold items={p.items} /><b>{p.star && <Icon name="star" size={17} />}{p.name}</b><small>{p.items.length ? count(p.items.length, word) : 'Empty'}</small></a></li>)}{children}</ul>
)

/** A name typed in place, with whatever is wrong with it said underneath. */
export function NameForm({ first = '', action, label, onSave, onClose }: { first?: string; action: string; label: string; onSave: (name: string) => Promise<string | undefined>; onClose: (saved?: string) => void }) {
  const [name, setName] = useState(first)
  const [problem, setProblem] = useState('')
  return (
    <form className="name-form" onSubmit={(e) => { e.preventDefault(); void onSave(name).then((p) => { if (p) setProblem(p); else onClose(name) }) }}>
      <div className="row"><input className="field" value={name} data-typed={name !== first || undefined} onChange={(e) => setName(e.target.value)} placeholder={label} aria-label={label} maxLength={40} autoFocus />
        <button className="pill solid" disabled={!name.trim()}>{action}</button><button type="button" className="pill" onClick={() => onClose()}>Cancel</button></div>
      {problem && <p className="bad" role="alert">{problem}</p>}
    </form>
  )
}
