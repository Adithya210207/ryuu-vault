import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { quickSearch } from '../lib/chat'
import { addFolder, allFolders, answerSuggestion, removeFolder, renameFolder, useEverything, useStore } from '../lib/store'
import { FILES } from '../lib/sources'
import { UNSORTED, type Item } from '../lib/types'
import { clock, Confirm, count, Empty, folderHash, go, Grid, Moves, PasteBar, Picture, Top } from './bits'
import { Icon } from './Icon'

type Branch = { folder: string; items: Item[]; themes: { theme: string; items: Item[] }[] }

/** Source, then theme: the same two levels as the folders on disk. */
function grow(items: Item[], order: string[]): Branch[] {
  const folders = new Map<string, Map<string, Item[]>>()
  for (const item of items) {
    if (!item.files.length) continue
    const themes = folders.get(item.folder) ?? new Map<string, Item[]>()
    const list = themes.get(item.theme)
    if (list) list.push(item); else themes.set(item.theme, [item])
    folders.set(item.folder, themes)
  }
  const place = (t: string) => (t === UNSORTED ? 999 : order.includes(t) ? order.indexOf(t) : 998)
  return [...folders].map(([folder, themes]) => ({
    folder, items: [...themes.values()].flat(),
    themes: [...themes].map(([theme, items]) => ({ theme, items })).sort((a, b) => place(a.theme) - place(b.theme)),
  }))
}

/** A folder with its newest files looking out over the front. Files without a picture show as paper. */
function Fold({ items }: { items: Item[] }) {
  const shown = [...items].sort((a, b) => Number(!!b.pictured) - Number(!!a.pictured) || b.added - a.added).slice(0, 2)
  return <span className="fold">{shown.map((i) => <span className="sheet" key={i.id}><Picture item={i} /></span>)}<span className="front" /></span>
}

/** One level of the library: sources on the first page, themes inside a source. */
const Places = ({ places, children }: { places: { name: string; items: Item[]; href: string }[]; children?: ReactNode }) => (
  <ul className="places">{places.map((p) => <li key={p.name}><a href={p.href}><Fold items={p.items} /><b>{p.name}</b><small>{p.items.length ? count(p.items.length, 'file') : 'Empty'}</small></a></li>)}{children}</ul>
)

/** A name typed in place, with whatever is wrong with it said underneath. */
function NameForm({ first = '', action, label, onSave, onClose }: { first?: string; action: string; label: string; onSave: (name: string) => Promise<string | undefined>; onClose: (saved?: string) => void }) {
  const [name, setName] = useState(first)
  const [problem, setProblem] = useState('')
  return (
    <form className="name-form" onSubmit={(e) => { e.preventDefault(); void onSave(name).then((p) => { if (p) setProblem(p); else onClose(name) }) }}>
      <div className="row"><input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder={label} aria-label={label} maxLength={40} autoFocus />
        <button className="pill solid" disabled={!name.trim()}>{action}</button><button type="button" className="pill" onClick={() => onClose()}>Cancel</button></div>
      {problem && <p className="bad" role="alert">{problem}</p>}
    </form>
  )
}

function Suggestions() {
  const { items } = useStore()
  const wishes = new Map<string, Item[]>()
  for (const i of items) if (i.suggested) wishes.set(i.suggested.toLowerCase(), [...(wishes.get(i.suggested.toLowerCase()) ?? []), i])
  return [...wishes.values()].slice(0, 3).map(([first, ...more]) => (
    <div className="notice" key={first.id}>
      <p>Make a new theme called <b>{first.suggested}</b>? It fits “{first.title}”{more.length ? ` and ${count(more.length, 'other file')}` : ''}.</p>
      <div className="row"><button className="pill solid" onClick={() => void answerSuggestion(first.id, true)}>Create theme</button><button className="pill" onClick={() => void answerSuggestion(first.id, false)}>Keep in Other</button></div>
    </div>
  ))
}

export function Home() {
  const { items, themes, folders, keySaved, refresh } = useEverything()
  const [naming, setNaming] = useState(false)
  const branches = useMemo(() => grow(items, themes), [items, themes])
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Item[]>()
  useEffect(() => {
    if (!query.trim()) { setFound(undefined); return }
    let live = true
    const timer = setTimeout(() => void quickSearch(query).then((r) => { if (live) setFound(r) }), 150)
    return () => { live = false; clearTimeout(timer) }
  }, [query, items])
  const waiting = items.filter((i) => i.status === 'unsorted' && !i.private).length
  const active = items.filter((i) => ['waiting', 'downloading', 'choose', 'failed'].includes(i.status))
  const places = allFolders({ items, folders }).map((name) => ({ name, items: branches.find((b) => b.folder === name)?.items ?? [], href: folderHash(name) }))
  const files = places.reduce((n, p) => n + p.items.length, 0)
  return (
    <>
      <Top title="Library" note={files ? `${count(files, 'file')} in ${count(places.filter((p) => p.items.length).length, 'folder')}` : undefined} />
      <PasteBar />
      {!keySaved && items.some((i) => i.status === 'unsorted' && !i.private) && <div className="notice"><p>Files are waiting in Unsorted. Add your Google AI Studio key and Ryuu will sort and summarise them.</p><a className="pill solid" href="#/settings">Add key</a></div>}
      {keySaved && refresh && waiting > 0 && <div className="notice" role="status"><p>{count(waiting, 'file')} {waiting === 1 ? 'is' : 'are'} in line. Your Gemini limit is used up, so Ryuu carries on by itself after {clock(refresh)}.</p></div>}
      <Moves />
      <Suggestions />
      {active.length > 0 && <section><h2>In progress</h2><Grid items={active} /></section>}
      {files > 0 ? <label className="search"><Icon name="search" /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your files" aria-label="Search your files" /></label>
        : !active.length && <p className="hint">Paste a link above, or use Share in any app and choose Ryuu Vault. The plus button adds files from this device.{!keySaved && <> Files are sorted and summarised once you <a className="link" href="#/settings">add your Google AI Studio key</a>.</>}</p>}
      {found && files > 0 ? <section><h2>{found.length ? count(found.length, 'result') : 'No file matches those words'}</h2>
        {found.length ? <Grid items={found} where /> : <p className="hint">Try other words, or describe the file in <a className="link" href="#/chat">Chat</a>.</p>}</section>
        : <>{naming && <NameForm label="Folder name" action="Create" onSave={addFolder} onClose={() => setNaming(false)} />}
          <Places places={places}><li><button onClick={() => setNaming(true)}><span className="fold new"><Icon name="plus" size={28} /></span><b>New folder</b></button></li></Places></>}
    </>
  )
}

export function Folder({ folder, theme }: { folder: string; theme?: string }) {
  const { items, themes, folders } = useEverything()
  const [naming, setNaming] = useState(false)
  const [asking, setAsking] = useState(false)
  const own = !theme && folders.includes(folder)
  const inside = items.filter((i) => i.folder === folder && i.files.length && (!theme || i.theme === theme))
  const branch = grow(items, themes).find((b) => b.folder === folder)
  return (
    <>
      <Top title={theme ?? folder} back>
        {own && <><button className="icon-btn" aria-label="Rename folder" onClick={() => setNaming(true)}><Icon name="edit" /></button>
          {!inside.length && <button className="icon-btn" aria-label="Remove folder" onClick={() => setAsking(true)}><Icon name="trash" /></button>}</>}
      </Top>
      {naming && <NameForm first={folder} label="Folder name" action="Rename" onSave={(name) => renameFolder(folder, name)} onClose={(name) => { setNaming(false); if (name) go('#/') }} />}
      {asking && <Confirm title={`Remove ${folder}?`} text="The folder is empty, so no file is affected." yes="Remove folder" onYes={() => { void removeFolder(folder); go('#/') }} onClose={() => setAsking(false)} />}
      {theme && <p className="crumbs"><a href="#/">Library</a> › <a href={folderHash(folder)}>{folder}</a> › {theme}</p>}
      {!inside.length ? <Empty icon="folder" title="Nothing here yet"><p>{own ? `Open any file and choose “${folder}” under Folder to move it here.` : folder === FILES ? 'Files you add from this device go here by themselves.' : 'Links you save from here go in by themselves.'}</p></Empty>
        : theme ? <Grid items={inside} />
        : <Places places={branch!.themes.map((t) => ({ name: t.theme, items: t.items, href: folderHash(folder, t.theme) }))} />}
    </>
  )
}
