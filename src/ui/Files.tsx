import { useEffect, useState } from 'react'
import { addSong, isSong, useAlbums } from '../lib/albums'
import { atOf, below, sameAt } from '../lib/inside'
import { backFirst, native, onPhone } from '../lib/native'
import { allFolders, insideAll, remove, say, setFolder, setInside, setPrivate, setStarred, setTheme, themesFor, useEverything, useStore } from '../lib/store'
import { inOrder, SORTS, sortNow } from '../lib/order'
import { isLinked, onThePhone, type Item, type Kind } from '../lib/types'
import { Card, Confirm, count, openedFrom, usePages } from './bits'
import { Icon } from './Icon'

const KINDS: Record<Kind, string> = { video: 'Videos', photo: 'Photos', audio: 'Sound', document: 'Documents' }
/** Only this device's own files can be changed here, and locked ones have to be opened first. */
const changeable = (i: Item) => !i.masked && !onThePhone(i) && i.files.length > 0 && ['ready', 'unsorted'].includes(i.status)

/** A list of files that can be sorted, narrowed down, and changed many at a time. */
export function Files({ items, where, tools = true }: { items: Item[]; where?: boolean; tools?: boolean }) {
  const [sort, setSort] = useState(sortNow)
  const [kind, setKind] = useState<Kind | ''>('')
  const [picked, setPicked] = useState<Set<string>>()
  const kinds = (Object.keys(KINDS) as Kind[]).filter((k) => items.some((i) => i.kind === k))
  const list = tools ? inOrder(items.filter((i) => !kind || i.kind === kind), sort) : items
  const [shown, more] = usePages(list)
  const can = list.filter(changeable)
  const picking = !!picked
  useEffect(() => {
    if (!picking) return
    backFirst(() => setPicked(undefined))
    return () => backFirst()
  }, [picking])
  const flip = (id: string) => setPicked((old) => { const now = new Set(old); if (!now.delete(id)) now.add(id); return now })
  return (
    <>
      {items.length > 1 && <div className="row file-tools">
        {tools && <select value={sort} aria-label="Order" onChange={(e) => { setSort(e.target.value); localStorage.setItem('ryuu-sort', e.target.value) }}>{Object.entries(SORTS).map(([key, [name]]) => <option key={key} value={key}>{name}</option>)}</select>}
        {tools && kinds.length > 1 && <select value={kind} aria-label="Kind of file" onChange={(e) => setKind(e.target.value as Kind | '')}><option value="">All kinds</option>{kinds.map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}</select>}
        {can.length > 0 && !picked && <button className="pill" onClick={() => setPicked(new Set())}><Icon name="check" />Select</button>}
      </div>}
      <ul className="grid" onClick={openedFrom(list)}>{shown.map((i) => <li key={i.id} onContextMenu={(e) => { if (!changeable(i)) return; e.preventDefault(); if (!picked) setPicked(new Set([i.id])) }}>
        <Card item={i} where={where} picked={picked && changeable(i) ? picked.has(i.id) : undefined} onPick={picked ? () => { if (changeable(i)) flip(i.id); else say(onThePhone(i) ? 'This file is on your phone. Change it there.' : 'Open this file first.') } : undefined} /></li>)}</ul>{more}
      {picked && <Chosen items={can.filter((i) => picked.has(i.id))} all={can} onAll={() => setPicked(picked.size >= can.length ? new Set() : new Set(can.map((i) => i.id)))} onDone={() => setPicked(undefined)} />}
    </>
  )
}

/** What can be done with everything that is chosen. */
function Chosen({ items, all, onAll, onDone }: { items: Item[]; all: Item[]; onAll: () => void; onDone: () => void }) {
  const { folders } = useStore()
  const everything = useEverything().items
  const albums = useAlbums()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const none = !items.length || busy
  /** One after the other, so that one file that cannot be changed does not stop the rest. */
  const each = async (work: (i: Item) => unknown, done: string) => {
    setBusy(true)
    let failed = 0
    for (const i of items) try { await work(i) } catch { failed++ }
    setBusy(false)
    say(failed ? `${done} ${count(failed, 'file')} could not be changed.` : done)
    onDone()
  }
  const n = count(items.length, 'file')
  // Songs have themes of their own, so a mixed choice has none in common.
  const themes = new Set(items.map((i) => themesFor(i.folder))).size === 1 ? themesFor(items[0].folder) : []
  const own = items.filter((i) => i.files.some(isLinked)).length
  // Folders inside a theme are only there for files of that theme in that one folder.
  const at = items.length && items.every((i) => i.folder === items[0].folder && i.theme === items[0].theme) ? [items[0].folder, items[0].theme] : undefined
  const deeper = at ? below(insideAll(), at).map((p) => p.slice(2)) : []
  const pick = (label: string, options: [string, string][], act: (value: string) => void) => (
    <select value="" aria-label={label} disabled={none || !options.length} onChange={(e) => act(e.target.value)}><option value="" disabled>{label}</option>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
  )
  return (
    <div className="chosen" role="region" aria-label="Chosen files">
      <div className="chosen-top"><b role="status">{busy ? 'Working…' : items.length ? `${items.length} chosen` : 'Tap the files you want'}</b><button className="pill" disabled={busy} onClick={onAll}>{items.length >= all.length ? 'None' : 'All'}</button><button className="icon-btn" aria-label="Stop choosing" onClick={onDone}><Icon name="close" /></button></div>
      <div className="chosen-acts">
        {pick('Theme', themes.map((t) => [t, t]), (t) => void each((i) => setTheme(i.id, t), `${n} moved to ${t}.`))}
        {at && deeper.length > 0 && pick(`Folder in ${at[1]}`, [...(items.some((i) => i.sub?.length) ? [['/', `None, only ${at[1]}`] as [string, string]] : []), ...deeper.filter((p) => !items.every((i) => sameAt(atOf(i), [...at, ...p]))).map((p): [string, string] => [p.join('/'), p.join(' › ')])], (to) => { const sub = to.split('/').filter(Boolean); void each((i) => setInside(i.id, sub), `${n} moved to ${sub.at(-1) ?? at[1]}.`) })}
        {pick('Folder', allFolders({ items: everything, folders }).map((f) => [f, f]), (f) => void each((i) => setFolder(i.id, f), `${n} moved to ${f}.`))}
        {items.length > 0 && items.every(isSong) && albums.length > 0 && pick('Album', albums.map((a) => [a.id, a.name]), (id) => void each((i) => addSong(id, i.id), `${count(items.length, 'song')} added to ${albums.find((a) => a.id === id)?.name}.`))}
        <button className="pill" disabled={none} onClick={() => { const on = !items.every((i) => i.starred); void each((i) => setStarred(i.id, on), on ? `${n} added to Favourites.` : `${n} removed from Favourites.`) }}><Icon name="star" />{items.length && items.every((i) => i.starred) ? 'Unstar' : 'Favourite'}</button>
        {onPhone && <button className="pill" disabled={none} onClick={() => void native.share({ paths: items.flatMap((i) => i.files.map((f) => f.path)) }).catch((e: Error) => say(e.message))}><Icon name="share" />Share</button>}
        <button className="pill" disabled={none} onClick={() => { const on = !items.every((i) => i.private); void each((i) => setPrivate(i.id, on), on ? `${n} marked private.` : `${n} no longer private.`) }}><Icon name="lock" />{items.length && items.every((i) => i.private) ? 'Not private' : 'Private'}</button>
        <button className="pill" disabled={none} onClick={() => setAsking(true)}><Icon name="trash" />Delete</button>
      </div>
      {asking && <Confirm title={`Delete ${n}?`} yes="Delete" onYes={() => void each((i) => remove(i.id), `${n} deleted.`)} onClose={() => setAsking(false)}
        text={own === items.length ? 'They only leave your Ryuu library. The files themselves stay where they are on this device.' : `${own ? `${count(items.length - own, 'file')} will be deleted from this device. The other ${own} only leave your library and stay where they are.` : 'They will be deleted from this device.'} This cannot be undone.`} />}
    </div>
  )
}
