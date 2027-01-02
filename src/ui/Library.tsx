import { useEffect, useMemo, useState } from 'react'
import { isSong } from '../lib/albums'
import { quickSearch } from '../lib/chat'
import { childrenOf, isIn, atOf, sameAt } from '../lib/inside'
import { addFolder, addInside, allFolders, answerSuggestion, insideAll, removeFolder, removeInside, renameFolder, renameInside, toReadAgain, useEverything, useStore } from '../lib/store'
import { safeName } from '../lib/names'
import { FILES, SONGS } from '../lib/sources'
import { FAVOURITES, onThePhone, UNSORTED, type Item } from '../lib/types'
import { Albums } from './Albums'
import { clock, Confirm, count, Crumbs, Empty, folderHash, go, Grid, Moves, NameForm, PasteBar, Places, Top } from './bits'
import { Files } from './Files'
import { Icon } from './Icon'
import { PlayAll } from './Player'

type Branch = { folder: string; items: Item[]; themes: { theme: string; items: Item[] }[] }

/** Source, then theme. What lies deeper counts for its theme. */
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
  const { items, themes, songThemes, folders, keySaved, refresh } = useEverything()
  const [naming, setNaming] = useState(false)
  const branches = useMemo(() => grow(items, [...themes, ...songThemes]), [items, themes, songThemes])
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Item[]>()
  useEffect(() => {
    if (!query.trim()) { setFound(undefined); return }
    let live = true
    const timer = setTimeout(() => void quickSearch(query).then((r) => { if (live) setFound(r) }), 150)
    return () => { live = false; clearTimeout(timer) }
  }, [query, items])
  const waiting = items.filter((i) => i.status === 'unsorted' && !i.private).length
  const again = toReadAgain(items)
  const active = items.filter((i) => ['waiting', 'downloading', 'choose', 'failed'].includes(i.status))
  const places = allFolders({ items, folders }).map((name) => ({ name, items: branches.find((b) => b.folder === name)?.items ?? [], href: folderHash(name) }))
  const files = places.reduce((n, p) => n + p.items.length, 0)
  return (
    <>
      <Top title="Library" note={files ? `${count(files, 'file')} in ${count(places.filter((p) => p.items.length).length, 'folder')}` : undefined} />
      <PasteBar />
      {!keySaved && items.some((i) => i.status === 'unsorted' && !i.private) && <div className="notice"><p>Files are waiting in Unsorted. Add your Google AI Studio key and Ryuu will sort and summarise them.</p><a className="pill solid" href="#/settings">Add key</a></div>}
      {keySaved && refresh && waiting > 0 && <div className="notice" role="status"><p>{count(waiting, 'file')} {waiting === 1 ? 'is' : 'are'} in line. Your Gemini limit is used up, so Ryuu carries on by itself after {clock(refresh)}.</p></div>}
      {keySaved && again > 0 && <div className="notice" role="status"><p>{count(again, 'saved file')} still to be read again for better sorting and notes. {refresh ? <>Your Gemini limit is used up, so Ryuu carries on by itself after {clock(refresh)}.</> : 'Ryuu does this by itself, one after the other.'}</p></div>}
      <Moves />
      <Suggestions />
      {active.length > 0 && <section><h2>In progress</h2><Grid items={active} /></section>}
      {files > 0 ? <label className="search"><Icon name="search" /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your files" aria-label="Search your files" /></label>
        : !active.length && <p className="hint">Paste a link above, or use Share in any app and choose Ryuu Vault. The plus button adds files from this device.{!keySaved && <> Files are sorted and summarised once you <a className="link" href="#/settings">add your Google AI Studio key</a>.</>}</p>}
      {found && files > 0 ? <section><h2>{found.length ? count(found.length, 'result') : 'No file matches those words'}</h2>
        {found.length ? <Files items={found} where tools={false} /> : <p className="hint">Try other words, or describe the file in <a className="link" href="#/chat">Chat</a>.</p>}</section>
        : <>{naming && <NameForm label="Folder name" action="Create" onSave={addFolder} onClose={() => setNaming(false)} />}
          <Places places={places}><li><button onClick={() => setNaming(true)}><span className="fold new"><Icon name="plus" size={28} /></span><b>New folder</b></button></li></Places></>}
    </>
  )
}

export function Folder({ folder, theme, sub }: { folder: string; theme?: string; sub: string[] }) {
  const { items, themes, songThemes, folders, keySaved } = useEverything()
  const [naming, setNaming] = useState(false)
  const [adding, setAdding] = useState(false)
  const [asking, setAsking] = useState(false)
  const at = theme ? [folder, theme, ...sub] : [folder]
  const deep = sub.length > 0
  const music = folder === SONGS || folder === 'Audio'
  const held = items.filter((i) => i.files.length && (theme === FAVOURITES ? i.folder === folder && i.starred : isIn(at, atOf(i))))
  const all = insideAll()
  // Folders can be made in a theme and in a folder of a theme, but Favourites and Unsorted are not themes.
  const holds = !!theme && theme !== FAVOURITES && theme !== UNSORTED && sub.length < 2
  const inner = holds ? childrenOf(all, at).map((p) => ({ name: p.at(-1)!, items: items.filter((i) => i.files.length && isIn(p, atOf(i))), href: folderHash(...p) })) : []
  // What lies in a folder in here is shown in that folder only.
  const direct = theme && theme !== FAVOURITES ? held.filter((i) => atOf(i).length === at.length) : held
  const branch = grow(items, folder === SONGS ? songThemes : themes).find((b) => b.folder === folder)
  const shown = branch?.themes ?? []
  // A theme that holds only empty folders is there as well.
  const themed = [...shown, ...[...new Set(all.filter((p) => p[0] === folder).map((p) => p[1]))].filter((t) => !shown.some((s) => s.theme === t)).map((t) => ({ theme: t, items: [] as Item[] }))]
  const mine = held.filter((i) => !onThePhone(i))
  // A folder that is only there because of files on the phone is changed on the phone.
  const own = deep ? mine.length > 0 || !held.length : !theme && folders.includes(folder)
  const newFolder = adding && <NameForm label="Folder name" action="Create" onSave={(name) => addInside(at, name)} onClose={() => setAdding(false)} />
  return (
    <>
      <Top title={at.at(-1)!} back>
        {own && <><button className="icon-btn" aria-label="Rename folder" onClick={() => setNaming(true)}><Icon name="edit" /></button>
          {(deep || !held.length) && <button className="icon-btn" aria-label="Remove folder" onClick={() => setAsking(true)}><Icon name="trash" /></button>}</>}
      </Top>
      {naming && <NameForm first={at.at(-1)} label="Folder name" action="Rename" onSave={(name) => (deep ? renameInside(at, name) : renameFolder(folder, name))}
        onClose={(name) => { setNaming(false); if (!name) return; if (!deep) go('#/'); else { const now = insideAll().find((p) => sameAt(p, [...at.slice(0, -1), safeName(name, 40)])); location.replace(folderHash(...(now ?? at.slice(0, -1)))) } }} />}
      {asking && (deep
        ? <Confirm title={`Remove ${at.at(-1)}?`} text={held.length ? `${count(held.length, 'file')} will move to ${at.at(-2)}${inner.length ? `, and the ${inner.length === 1 ? 'folder' : 'folders'} in it will go too` : ''}. No file is deleted.` : 'No files are in this folder.'} yes="Remove folder" onYes={() => { void removeInside(at); location.replace(folderHash(...at.slice(0, -1))) }} onClose={() => setAsking(false)} />
        : <Confirm title={`Remove ${folder}?`} text="The folder is empty, so no file is affected." yes="Remove folder" onYes={() => { void removeFolder(folder); go('#/') }} onClose={() => setAsking(false)} />)}
      {theme && <Crumbs at={at} />}
      {theme && <Moves />}
      {music && held.some(isSong) && <PlayAll items={held.filter(isSong)} />}
      {music && !theme && <Albums folder={folder} />}
      {music && !theme && held.length > 0 && <h2>Themes</h2>}
      {holds && (inner.length > 0
        ? <>{newFolder}<Places places={inner}><li><button onClick={() => setAdding(true)}><span className="fold new"><Icon name="plus" size={28} /></span><b>New folder</b></button></li></Places>{direct.length > 0 && <h2>Not in a folder</h2>}</>
        : newFolder || <div className="row"><button className="pill" onClick={() => setAdding(true)}><Icon name="plus" />New folder</button></div>)}
      {theme ? direct.length > 0 ? <Files key={at.join('/')} items={direct} /> : !inner.length && <Empty icon={theme === FAVOURITES ? 'star' : 'folder'} title="Nothing here yet">
        <p>{theme === FAVOURITES ? `Open any file in ${folder} and tap the star. It shows here too, and stays where it is.` : deep ? `${keySaved ? `New files in ${theme} that fit come in here by themselves. ` : ''}To put one here yourself, open it and choose “${sub.join(' › ')}” under “Folder in ${theme}”.` : 'Links you save from here go in by themselves.'}</p></Empty>
        : held.length || themed.length ? <Places places={[{ name: FAVOURITES, items: held.filter((i) => i.starred), href: folderHash(folder, FAVOURITES), star: true }, ...themed.map((t) => ({ name: t.theme, items: t.items, href: folderHash(folder, t.theme) }))]} />
        : <Empty icon="folder" title="Nothing here yet"><p>{own ? `Open any file and choose “${folder}” under Folder to move it here.` : folder === FILES ? 'Files you add from this device go here by themselves.' : 'Links you save from here go in by themselves.'}</p></Empty>}
    </>
  )
}
