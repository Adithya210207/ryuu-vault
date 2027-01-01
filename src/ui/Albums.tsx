import { useEffect, useRef, useState } from 'react'
import { addAlbum, addSong, isSong, removeAlbum, renameAlbum, setSongs, shift, songsIn, useAlbums, type Album } from '../lib/albums'
import { playSongs } from '../lib/player'
import { wordsOf } from '../lib/search'
import { say, useEverything } from '../lib/store'
import type { Item } from '../lib/types'
import { Confirm, count, Empty, folderHash, go, NameForm, Picture, Places, Top } from './bits'
import { Icon } from './Icon'
import { PlayAll, SongList } from './Player'

export const albumHash = (id: string) => `#/album/${id}`

/** The albums of one folder, and a way to make another. */
export function Albums({ folder }: { folder: string }) {
  const albums = useAlbums().filter((a) => a.folder === folder)
  useEverything()
  const [naming, setNaming] = useState(false)
  return (
    <section><h2>Albums</h2>
      {naming && <NameForm label="Album name" action="Create" onClose={() => setNaming(false)}
        onSave={async (name) => { const { id, problem } = await addAlbum(folder, name); if (id) go(albumHash(id)); return problem }} />}
      <Places word="song" places={albums.map((a) => ({ name: a.name, items: songsIn(a), href: albumHash(a.id), star: `album:${a.id}` }))}><li><button onClick={() => setNaming(true)}><span className="fold new"><Icon name="plus" size={28} /></span><b>New album</b></button></li></Places>
    </section>
  )
}

/** Choosing songs from everything that can be heard, here or on the phone. */
function Chooser({ album, onClose }: { album: Album; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  const { items } = useEverything()
  const [chosen, setChosen] = useState(new Set(album.songs))
  const [query, setQuery] = useState('')
  useEffect(() => { box.current?.showModal() }, [])
  const asked = wordsOf(query)
  const all = items.filter(isSong)
  const shown = all.filter((i) => asked.every((w) => `${i.title} ${i.creator ?? ''} ${i.theme}`.toLowerCase().includes(w)))
  const flip = (i: Item) => { const now = new Set(chosen); if (!now.delete(i.id)) now.add(i.id); setChosen(now) }
  return (
    <dialog ref={box} onClose={onClose}><div className="dialog"><h2>Songs in {album.name}</h2>
      {all.length > 6 && <label className="search"><Icon name="search" /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search songs" aria-label="Search songs" /></label>}
      {all.length ? <ul className="choose">{shown.map((i) => <li key={i.id}><label><span className="mini"><Picture item={i} /></span><span className="mini-text"><b>{i.title}</b><small>{i.folder} › {i.theme}</small></span><input type="checkbox" checked={chosen.has(i.id)} onChange={() => flip(i)} /></label></li>)}</ul>
        : <p>You have no songs yet. Save one from a link, or add a sound file with the plus button in the Library.</p>}
      <div className="row end"><button className="pill" onClick={onClose}>Cancel</button><button className="pill solid" disabled={!all.length} onClick={() => { void setSongs(album.id, [...chosen]); onClose() }}>Save</button></div></div></dialog>
  )
}

export function AlbumPage({ id }: { id: string }) {
  const album = useAlbums().find((a) => a.id === id)
  useEverything()
  const [naming, setNaming] = useState(false)
  const [asking, setAsking] = useState(false)
  const [choosing, setChoosing] = useState(false)
  if (!album) return <><Top title="Album" back /><Empty icon="music" title="This album is not there any more" /></>
  const songs = songsIn(album)
  return (
    <>
      <Top title={album.name} note={count(songs.length, 'song')} back>
        <button className="icon-btn" aria-label={naming ? 'Done' : 'Edit album'} onClick={() => setNaming(!naming)}><Icon name={naming ? 'check' : 'edit'} /></button>
        <button className="icon-btn" aria-label="Delete album" onClick={() => setAsking(true)}><Icon name="trash" /></button></Top>
      <p className="crumbs"><a href="#/">Library</a> › <a href={folderHash(album.folder)}>{album.folder}</a> › {album.name}</p>
      {naming && <NameForm first={album.name} label="Album name" action="Rename" onSave={(name) => renameAlbum(id, name)} onClose={() => setNaming(false)} />}
      <div className="row">{songs.length > 0 && <PlayAll items={songs} />}<button className={songs.length ? 'pill' : 'pill solid'} onClick={() => setChoosing(true)}><Icon name="plus" />Add songs</button></div>
      {songs.length ? <SongList items={songs} onPlay={(i) => void playSongs(songs, i)}>{naming ? (i, n) => <>
        <button className="icon-btn small" aria-label={`Move ${i.title} up`} disabled={!n} onClick={() => void shift(id, i.id, -1)}><Icon name="up" size={16} /></button>
        <button className="icon-btn small" aria-label={`Move ${i.title} down`} disabled={n === songs.length - 1} onClick={() => void shift(id, i.id, 1)}><Icon name="down" size={16} /></button>
        <button className="icon-btn small" aria-label={`Take ${i.title} out of the album`} onClick={() => void setSongs(id, album.songs.filter((s) => s !== i.id))}><Icon name="close" size={16} /></button></> : undefined}</SongList>
        : <p className="hint">This album is empty. Add songs from Audio, Spotify and Files; they also stay where they are now.</p>}
      {choosing && <Chooser album={album} onClose={() => setChoosing(false)} />}
      {asking && <Confirm title={`Delete ${album.name}?`} text="Only the album goes. Its songs stay in your library." yes="Delete album" onYes={() => { void removeAlbum(id); go(folderHash(album.folder)) }} onClose={() => setAsking(false)} />}
    </>
  )
}

/** On a song's page: which albums it is in, and the others to choose from. */
export function InAlbums({ item, folder }: { item: Item; folder: string }) {
  const albums = useAlbums()
  const [naming, setNaming] = useState(false)
  const inside = albums.filter((a) => a.songs.includes(item.id))
  const others = albums.filter((a) => !a.songs.includes(item.id))
  const add = (a: Album) => void addSong(a.id, item.id).then(() => say(`Added to ${a.name}`))
  return (
    <section className="in-albums"><h3>Albums</h3>
      {inside.length > 0 && <div className="tags">{inside.map((a) => <a key={a.id} className="tag" href={albumHash(a.id)}>{a.name}</a>)}</div>}
      <div className="row">{others.length > 0 && <select value="" aria-label="Add to an album" onChange={(e) => { const a = others.find((o) => o.id === e.target.value); if (a) add(a) }}><option value="" disabled>Add to album</option>{others.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        {!naming && <button className="pill" onClick={() => setNaming(true)}><Icon name="plus" />New album</button>}</div>
      {naming && <NameForm label="Album name" action="Create" onSave={async (name) => { const { problem } = await addAlbum(folder, name, [item.id]); if (!problem) say(`Added to ${name}`); return problem }} onClose={() => setNaming(false)} />}
    </section>
  )
}
