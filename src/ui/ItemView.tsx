import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isSong } from '../lib/albums'
import { db } from '../lib/db'
import { atOf, below } from '../lib/inside'
import { native, onPhone, writeClipboard } from '../lib/native'
import { beside, opened, sameFolder } from '../lib/order'
import { getPlayer, goTo } from '../lib/player'
import { SONGS } from '../lib/sources'
import { addTag, allFolders, checked, chooseSong, dropTag, insideAll, moveIn, readAgain, remove, rename, retry, say, setFolder, setInside, setPrivate, setTheme, sortAll, stop, themesFor, unlock, useEverything } from '../lib/store'
import { isLinked, LINKED, onThePhone, PHONE, type Item, type SavedFile, type Texts } from '../lib/types'
import { InAlbums } from './Albums'
import { Confirm, Crumbs, Empty, go, itemHash, length, size, Star, status, Top, usePicture } from './bits'
import { Icon } from './Icon'
import { canReadAgain, NoteList } from './Notes'
import { SongPlayer } from './Player'
import { useSwipe } from './swipe'

function Media({ file, poster, at }: { file: SavedFile; poster?: string; at?: number }) {
  const [url, setUrl] = useState('')
  const [gone, setGone] = useState(false)
  const [tries, setTries] = useState(0)
  const video = useRef<HTMLVideoElement>(null)
  /** Where a video was when its file got another name or folder while it was being watched. */
  const spot = useRef<{ time: number; on: boolean }>(undefined)
  useEffect(() => {
    let live = true
    void native.address({ path: file.path }).then((r) => {
      if (!live) return
      const v = video.current
      if (v && v.currentTime > 0) spot.current = { time: v.currentTime, on: !v.paused && !v.ended }
      setGone(false); setUrl(tries ? `${r.url}?${tries}` : r.url)
    })
    return () => { live = false }
  }, [file.path, tries])
  if (gone && file.path.startsWith(PHONE)) return <div className="notice"><p>This file is on your phone, which did not answer. Keep both on the same Wi-Fi, with the laptop link turned on in Ryuu Vault on the phone.</p><button className="pill solid" onClick={() => { setUrl(''); setGone(false); setTries(tries + 1) }}>Try again</button></div>
  if (gone) return poster && import.meta.env.DEV ? <img src={poster} alt="" /> : <p className="notice">{isLinked(file) ? 'This file was moved or deleted outside Ryuu. Add it again to find it.' : 'This file is no longer in its folder.'}</p>
  if (!url) return null
  if (file.mime.startsWith('video/')) return <video ref={video} src={url} poster={poster} controls playsInline preload="metadata" onLoadedMetadata={(e) => {
    const v = e.currentTarget, was = spot.current, time = was?.time ?? at
    spot.current = undefined
    if (time) v.currentTime = Math.min(time, v.duration || time)
    if (was?.on) void v.play().catch(() => undefined)
  }} onError={() => setGone(true)} />
  if (file.mime.startsWith('image/')) return <img src={url} alt="" onError={() => setGone(true)} />
  return <div className="document"><Icon name="file" size={48} /></div>
}

/** All photos and videos of one post in one card, to swipe through. */
function Slides({ files, poster, at }: { files: SavedFile[]; poster?: string; at?: number }) {
  const track = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState(0)
  const to = (n: number) => track.current?.scrollTo({ left: n * track.current.clientWidth, behavior: 'smooth' })
  /** A finger swipes by itself; a mouse has to be helped. */
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || e.button || (e.target as Element).closest('video, button')) return
    const box = e.currentTarget
    const from = { x: e.clientX, left: box.scrollLeft, n: now }
    box.style.scrollSnapType = 'none'
    const move = (m: PointerEvent) => { box.scrollLeft = from.left - (m.clientX - from.x) }
    const up = (u: PointerEvent) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up)
      const by = u.clientX - from.x
      to(Math.max(0, Math.min(files.length - 1, from.n + (by < -40 ? 1 : by > 40 ? -1 : 0))))
      setTimeout(() => { box.style.scrollSnapType = '' }, 500)
    }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  }
  useEffect(() => {
    // A video that was swiped away does not go on playing unseen.
    track.current?.querySelectorAll('figure').forEach((f, n) => { if (n !== now) f.querySelector('video')?.pause() })
  }, [now])
  return (
    <div className="slides" role="group" aria-roledescription="carousel" aria-label={`${files.length} photos and videos`}>
      <div className="track" ref={track} tabIndex={0} onPointerDown={drag} onDragStart={(e) => e.preventDefault()} onKeyDown={(e) => { const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (by && e.target === e.currentTarget) { e.preventDefault(); to(now + by) } }}
        onScroll={(e) => setNow(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
        {files.map((f, n) => <figure key={n} aria-label={`${n + 1} of ${files.length}`}><Media file={f} poster={n || at ? undefined : poster} at={at} /></figure>)}</div>
      <div className="dots">{files.map((f, n) => <button key={f.path} aria-label={`Show ${n + 1} of ${files.length}`} aria-current={n === now || undefined} onClick={() => to(n)} />)}<small className="where">{now + 1} / {files.length}</small></div>
    </div>
  )
}

/** The folder of an own file, the way a file manager shows it. */
const placeOf = (path: string) => path.slice(LINKED.length).replace(/^\/storage\/emulated\/\d+\//, '').replace(/[\\/][^\\/]*$/, '') || 'its folder'

/** Files on the phone come without a file name. */
const ENDINGS: Record<string, string> = { 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv', 'text/plain': 'txt', 'image/jpeg': 'jpg' }

const act = (work: Promise<unknown>) => void work.catch((e: Error) => say(e.message))

function Title({ item }: { item: Item }) {
  const [text, setText] = useState<string>()
  if (text === undefined) return <div className="title-line"><h2>{item.title}</h2><button className="icon-btn" aria-label="Rename" onClick={() => setText(item.title)}><Icon name="edit" /></button></div>
  return (
    <form className="title-line" onSubmit={(e) => { e.preventDefault(); act(Promise.resolve(rename(item.id, text))); setText(undefined) }}>
      <input className="field" value={text} data-typed={text !== item.title || undefined} onChange={(e) => setText(e.target.value)} aria-label="New name" autoFocus /><button className="pill solid">Rename</button><button type="button" className="pill" onClick={() => setText(undefined)}>Cancel</button>
    </form>
  )
}

/** What is said in the file and written in its pictures, in the language it is in. Closed until asked for. */
function Words({ item }: { item: Item }) {
  const [texts, setTexts] = useState<Texts>()
  useEffect(() => { void db.get<Texts>('texts', item.id).then(setTexts) }, [item.id, item.status, item.changed])
  // Songs are not listened to, and a file that is still in line has not been.
  const heard = item.status === 'ready' && item.summary && /^(video|audio)$/.test(item.kind) && !item.key.startsWith('spotify:')
  const part = (name: string, text: string) => (
    <details className="words"><summary>{name}</summary><p>{text}</p><button className="pill" onClick={() => void writeClipboard(text).then(() => say(`${name} copied`))}><Icon name="copy" />Copy</button></details>
  )
  const said = texts?.transcript?.trim()
  const shown = texts?.onScreen?.trim()
  return <>{said ? part('Transcript', said) : texts && heard && <p className="hint">No transcript: Gemini heard nobody speaking in this file.</p>}{shown && part('Text in the picture', shown)}</>
}

/** For a description that is wrong. The reason is optional, but tells Gemini where to look. */
function Again({ item }: { item: Item }) {
  const [wrong, setWrong] = useState<string>()
  if (wrong === undefined) return <button className="pill" onClick={() => setWrong('')}><Icon name="refresh" />Wrong? Read it again</button>
  return (
    <form className="again" onSubmit={(e) => { e.preventDefault(); act(readAgain(item.id, wrong)); setWrong(undefined) }}>
      <input className="field" value={wrong} data-typed={!!wrong.trim() || undefined} onChange={(e) => setWrong(e.target.value)} maxLength={500} placeholder="What is wrong? (optional)" aria-label="What is wrong?" autoFocus />
      <div className="row"><button className="pill solid">Read again</button><button type="button" className="pill" onClick={() => setWrong(undefined)}>Cancel</button></div>
    </form>
  )
}

/**
 * A video fills the screen with its own button. When a finger goes on to the next file, the box around it takes over, so that the screen stays full.
 * The button of that next video then leaves full screen.
 */
function useFullScreen(shown: string) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let was = document.fullscreenElement
    /** A wide video lies on its side on the phone, everything else stands. */
    const turn = () => { const v = document.fullscreenElement?.querySelector('video'); if (document.fullscreenElement === box.current) void native.turn?.({ wide: !!v && v.videoWidth > v.videoHeight }).catch(() => undefined) }
    const change = () => {
      const now = document.fullscreenElement
      if (now instanceof HTMLVideoElement && was && was === box.current) void document.exitFullscreen().then(() => document.fullscreenElement && document.exitFullscreen()).catch(() => undefined)
      was = now
      turn()
    }
    const at = box.current
    document.addEventListener('fullscreenchange', change); at?.addEventListener('loadedmetadata', turn, true); at?.addEventListener('load', turn, true)
    return () => { document.removeEventListener('fullscreenchange', change); at?.removeEventListener('loadedmetadata', turn, true); at?.removeEventListener('load', turn, true) }
  }, [shown])
  return box
}

export function ItemView({ id, at }: { id: string; at?: number }) {
  const { items, folders, progress, link } = useEverything()
  const [asking, setAsking] = useState(false)
  const [moving, setMoving] = useState(false)
  const [tag, setTag] = useState('')
  const item = items.find((i) => i.id === id)
  const picture = usePicture(item)
  const list = useMemo(() => (item ? beside(items, item) : undefined), [items, item])
  const around = useMemo(() => (item && isSong(item) ? sameFolder(items, item).filter(isSong) : []), [items, item])
  const body = useRef<HTMLDivElement>(null)
  const screen = useFullScreen(item?.masked ? '' : id)
  const page = useSwipe({
    shown: item && !item.masked ? id : '', mouse: '.media', moving: () => (document.fullscreenElement ? screen.current?.firstElementChild as HTMLElement | null : body.current),
    // What was typed and not saved yet would be lost.
    can: (by) => !body.current?.querySelector('[data-typed]') && !!(by > 0 ? list?.after : list?.before),
    first: () => {
      const full = document.fullscreenElement
      if (!full || full === screen.current) return undefined
      // A touchpad counts as no touch of the page, which full screen asks for. On the laptop Ryuu can vouch for it.
      return !onPhone && native.fill && !navigator.userActivation.isActive ? native.fill() : screen.current?.requestFullscreen()
    },
    go: (by) => {
      const to = by > 0 ? list?.after : list?.before
      if (!to || !list) return
      const { playing, songs, index } = getPlayer()
      // The music goes along when it is this song that is playing.
      if (playing && songs[index] === id && isSong(to)) goTo(to, sameFolder(items, to))
      opened(list.ids, to.id)
      // In place of this one, so that going back leads to the folder.
      location.replace(itemHash(to.id))
    },
  })
  useLayoutEffect(() => { setAsking(false); setMoving(false); setTag(''); scrollTo(0, 0) }, [id])
  if (!item) return <><Top title="File" back /><Empty icon="file" title="This file is not in your library" /></>
  if (item.masked) return <><Top title="Private file" back /><Empty icon="lock" title="This file is locked"><p>Use your fingerprint or screen lock to open your private files.</p><button className="pill solid" onClick={() => void unlock()}>Unlock</button></Empty></>
  const now = status(item, progress[id])
  const has = item.files.length > 0
  const own = item.files.find(isLinked)
  const away = onThePhone(item)
  const deeper = below(insideAll(), [item.folder, item.theme]).map((p) => p.slice(2))
  return (
    <div className="item" ref={page}>
      <Top title={item.folder} note={list && list.of > 1 ? `${list.at} of ${list.of}` : undefined} back>
        {has && <Star item={item} />}
        {has && !away && <button className="icon-btn" aria-label="Share" onClick={() => act(native.share({ paths: item.files.map((f) => f.path) }))}><Icon name="share" /></button>}
        {!away && <button className="icon-btn" aria-label="Delete" onClick={() => setAsking(true)}><Icon name="trash" /></button>}
      </Top>
      <div className="item-body" ref={body}>
        {has && <div className="media" ref={screen}>
          {isSong(item) ? <SongPlayer key={id} item={item} around={around} /> : item.files.length > 1 ? <Slides key={`${id}/${at}`} files={item.files} poster={picture} at={at} /> : <figure key={`${id}/${at}`}><Media file={item.files[0]} poster={at ? undefined : picture} at={at} /></figure>}
          <button className="icon-btn leave" aria-label="Leave full screen" onClick={() => void document.exitFullscreen()}><Icon name="close" /></button>
        </div>}
        <div className="about" key={id}>
          {away ? <div className="title-line"><h2>{item.title}</h2></div> : <Title item={item} />}
          <Crumbs at={atOf(item)} linked />
          {now && <div className="notice"><p>{now}</p>
            {item.status === 'failed' && <button className="pill solid" onClick={() => void retry(id)}>Try again</button>}
            {item.status === 'downloading' && <button className="pill" onClick={() => act(stop(id))}>Stop</button>}
            {item.status === 'unsorted' && !item.private && <button className="pill" onClick={() => void sortAll(true)}>Sort now</button>}
          </div>}
          {item.status === 'choose' && <ul className="choices">{item.choices?.map((c) => <li key={c.url}><button onClick={() => void chooseSong(id, c)}><b>{c.title}</b><small>{c.channel} · {length(c.seconds)}</small></button></li>)}</ul>}
          {item.summary && <p className="summary">{item.summary}</p>}
          {canReadAgain(item) && <Again item={item} />}
          {away && item.tags.length > 0 && <div className="tags">{item.tags.map((t) => <span key={t} className="tag">{t}</span>)}</div>}
          {has && !away && <>
            <label className="setting"><span>Folder</span><select value={item.folder} onChange={(e) => act(Promise.resolve(setFolder(id, e.target.value)))}>{allFolders({ items, folders }).map((f) => <option key={f}>{f}</option>)}</select></label>
            <label className="setting"><span>Theme</span><select value={item.theme} onChange={(e) => act(Promise.resolve(setTheme(id, e.target.value)))}>{!themesFor(item.folder).includes(item.theme) && <option>{item.theme}</option>}{themesFor(item.folder).map((t) => <option key={t}>{t}</option>)}</select></label>
            {deeper.length > 0 && <label className="setting"><span>Folder in {item.theme}</span><select value={(item.sub ?? []).join('/')} onChange={(e) => act(Promise.resolve(setInside(id, e.target.value ? e.target.value.split('/') : [])))}><option value="">None</option>{deeper.map((p) => <option key={p.join('/')} value={p.join('/')}>{p.join(' › ')}</option>)}</select></label>}
            <div className="tags" aria-label="Tags">{item.tags.map((t) => <button key={t} className="tag" aria-label={`Remove tag ${t}`} title="Remove tag" onClick={() => void dropTag(id, t)}>{t}<Icon name="close" size={12} /></button>)}
              <form onSubmit={(e) => { e.preventDefault(); void addTag(id, tag); setTag('') }}><input value={tag} data-typed={!!tag.trim() || undefined} onChange={(e) => setTag(e.target.value)} placeholder="Add tag" aria-label="Add tag" /></form></div>
          </>}
          {has && isSong(item) && <InAlbums item={item} folder={item.folder === SONGS ? SONGS : 'Audio'} />}
          {has && <Words item={item} />}
          {(item.notes.length > 0 || item.check) && <section><h3>AI Notes</h3>{item.check && <div className="notice check"><p>{item.check}{canReadAgain(item) && ' Tap “Wrong? Read it again” to have Gemini look once more.'}</p>{!away && <button className="icon-btn small" aria-label="Hide this message" title="Hide" onClick={() => void checked(id)}><Icon name="close" size={16} /></button>}</div>}<NoteList item={item} /></section>}
          {has && !away && <label className="setting"><span><b>Private</b><small>Never sent to Gemini. You can still search its name and caption.</small></span><input type="checkbox" role="switch" checked={!!item.private} onChange={(e) => void setPrivate(id, e.target.checked)} /></label>}
          <dl>
            {item.creator && <><dt>From</dt><dd>{item.creator}</dd></>}
            {item.seconds && <><dt>Length</dt><dd>{length(item.seconds)}</dd></>}
            {has && <><dt>Size</dt><dd>{size(item.files.reduce((n, f) => n + f.size, 0))}</dd></>}
            {away && <><dt>Kept on</dt><dd>{link?.name ?? 'Your phone'}</dd></>}
            {own && <><dt>Kept in</dt><dd>{placeOf(own.path)}</dd></>}
            <dt>Saved</dt><dd>{new Date(item.added).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</dd>
          </dl>
          <div className="row">
            {own && <button className="pill" onClick={() => setMoving(true)}><Icon name="folder" />Move to Ryuu folder</button>}
            {has && <button className="pill" onClick={() => act(native.open({ path: item.files[0].path, name: `${item.title}.${ENDINGS[item.files[0].mime] ?? item.files[0].mime.split('/')[1]}` }))}><Icon name="external" />Open in another app</button>}
            {item.url && <button className="pill" onClick={() => void writeClipboard(item.url!).then(() => say('Link copied'))}><Icon name="copy" />Copy link</button>}
          </div>
        </div>
      </div>
      {asking && <Confirm title={own ? 'Remove from Ryuu?' : has ? 'Delete this file?' : 'Remove this link?'} text={own ? `“${item.title}” will leave your Ryuu library. The file itself stays in ${placeOf(own.path)}.` : has ? `“${item.title}” will be deleted from this device. This cannot be undone.` : 'The link will be removed from your library.'} yes={has && !own ? 'Delete' : 'Remove'}
        onYes={() => { act(remove(id)); go('#/') }} onClose={() => setAsking(false)} />}
      {moving && own && <Confirm calm title="Move this file?" text={`It will move from ${placeOf(own.path)} to the Ryuu folder, under ${atOf(item).join(' / ')}. Apps that look for it in its old place, such as a chat it came from, will not find it any more.`} yes="Move"
        onYes={() => act(Promise.resolve(moveIn(id)).then(() => say('Moved to the Ryuu folder')))} onClose={() => setMoving(false)} />}
    </div>
  )
}
