import { useEffect, useRef, useState } from 'react'
import { before, current, jump, next, nextLoop, playSongs, previous, seek, setShuffle, setSleep, songName, stop, timeNow, toggle, usePlayer, type Loop } from '../lib/player'
import { useEverything } from '../lib/store'
import { PHONE, type Item } from '../lib/types'
import { clock, Empty, itemHash, length, Picture, Star, Top } from './bits'
import { Icon } from './Icon'
import { useSwipe } from './swipe'

const clockOf = (s: number) => length(Math.floor(s)) || '0:00'
const LOOPS: Record<Loop, string> = { off: 'Loop is off', all: 'Looping all songs', one: 'Looping this song' }

/** Moves along between the moments the player says where it is. */
function useTime() {
  const { playing, at, index } = usePlayer()
  const [time, setTime] = useState(timeNow())
  useEffect(() => {
    setTime(timeNow())
    if (!playing) return
    const timer = setInterval(() => setTime(timeNow()), 500)
    return () => clearInterval(timer)
  }, [playing, at, index])
  return time
}

function Slider() {
  const { length: all } = usePlayer()
  const time = useTime()
  const [drag, setDrag] = useState<number>()
  const at = Math.min(drag ?? time, all || 0)
  const letGo = () => { if (drag !== undefined) { seek(drag); setDrag(undefined) } }
  return (
    <div className="slider"><input type="range" min={0} max={Math.max(1, Math.floor(all))} value={Math.floor(at)} disabled={!all} aria-label="Place in the song" aria-valuetext={clockOf(at)}
      style={{ '--done': `${all ? (100 * at) / all : 0}%` } as React.CSSProperties} onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={letGo} onKeyUp={letGo} onBlur={letGo} />
      <span>{clockOf(at)}</span><span>{clockOf(all)}</span></div>
  )
}

function Buttons() {
  const { playing, shuffle, loop } = usePlayer()
  return (
    <div className="player-buttons">
      <button className="icon-btn" aria-pressed={shuffle} aria-label="Shuffle" title={shuffle ? 'Shuffle is on' : 'Shuffle is off'} onClick={() => setShuffle(!shuffle)}><Icon name="shuffle" size={21} /></button>
      <button className="icon-btn" aria-label="Previous song" onClick={previous}><Icon name="before" size={21} /></button>
      <button className="play-btn" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}><Icon name={playing ? 'pause' : 'play'} size={30} /></button>
      <button className="icon-btn" aria-label="Next song" onClick={next}><Icon name="skip" size={21} /></button>
      <button className="icon-btn" aria-pressed={loop !== 'off'} aria-label={LOOPS[loop]} title={LOOPS[loop]} onClick={nextLoop}><Icon name={loop === 'one' ? 'loopOne' : 'loop'} size={21} /></button>
      <p className="hint" role="status">{[shuffle && 'Shuffle is on', LOOPS[loop]].filter(Boolean).join(' · ')}</p>
    </div>
  )
}

/** For falling asleep: the music stops by itself. */
function Sleep() {
  const { sleep } = usePlayer()
  const on = sleep < 0 || sleep > Date.now()
  return (
    <label className="sleep"><Icon name="moon" /><select value={on ? 'on' : '0'} aria-label="Sleep timer" onChange={(e) => setSleep(Number(e.target.value))}>
      {on && <option value="on" disabled>{sleep < 0 ? 'Stops after this song' : `Stops at ${clock(sleep)}`}</option>}<option value="0">{on ? 'Turn the timer off' : 'Sleep timer'}</option>
      {[15, 30, 45, 60].map((m) => <option key={m} value={m}>In {m} minutes</option>)}<option value="-1">After this song</option></select></label>
  )
}

/** Always within reach while a song is on, whatever else is being looked at. */
export function PlayerBar() {
  const { songs, playing } = usePlayer()
  useEverything()
  const item = current()
  if (!songs.length || !item) return null
  return (
    <div className="player-bar" role="region" aria-label="Music player">
      <a href="#/playing"><span className="mini"><Picture item={item} /></span><span className="mini-text"><b>{songName(item)}</b><small>{item.creator ?? item.folder}</small></span></a>
      <button className="icon-btn" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}><Icon name={playing ? 'pause' : 'play'} size={22} /></button>
      <button className="icon-btn" aria-label="Next song" onClick={next}><Icon name="skip" size={20} /></button>
      {!playing && <button className="icon-btn" aria-label="Close the player" onClick={stop}><Icon name="close" size={18} /></button>}
    </div>
  )
}

/** Songs one below the other. The one that is on is marked. */
export function SongList({ items, onPlay, children }: { items: Item[]; onPlay: (i: Item, n: number) => void; children?: (i: Item, n: number) => React.ReactNode }) {
  const { songs, index, playing } = usePlayer()
  return (
    <ol className="songs">{items.map((i, n) => {
      const on = songs[index] === i.id
      return <li key={i.id} aria-current={on || undefined}><button onClick={() => (on ? toggle() : onPlay(i, n))} aria-label={`${on && playing ? 'Pause' : 'Play'} ${i.title}`}>
        <span className="mini"><Picture item={i} /><span className="mini-play"><Icon name={on && playing ? 'pause' : 'play'} size={18} /></span></span>
        <span className="mini-text"><b>{songName(i)}</b><small>{[i.creator, i.files[0].path.startsWith(PHONE) && 'on your phone'].filter(Boolean).join(' · ') || i.theme}</small></span><small className="count">{length(i.seconds)}</small></button>{children?.(i, n)}</li>
    })}</ol>
  )
}

export function Playing() {
  const { songs, index, loop, shuffle } = usePlayer()
  const { items } = useEverything()
  const item = current()
  const song = useRef<HTMLDivElement>(null)
  const page = useSwipe({ shown: item?.id ?? '', mouse: '.cover', moving: () => song.current, can: (by) => songs.length > 1 && (loop !== 'off' || shuffle || !!songs[index + by]), go: (by) => (by > 0 ? next() : before()) })
  if (!item) return <><Top title="Now playing" back /><Empty icon="music" title="Nothing is playing"><p>Open Audio or Spotify and tap a song.</p></Empty></>
  const all = new Map(items.map((i) => [i.id, i]))
  const list = songs.flatMap((id) => all.get(id) ?? [])
  return (
    <>
      <Top title="Now playing" back />
      <div className="playing">
        <div className="playing-now" ref={page}>
          <div className="playing-song" ref={song}><span className="cover"><Picture item={item} /></span>
          <div className="playing-name"><h2><a href={itemHash(item.id)}>{songName(item)}</a></h2><p>{item.creator ?? `${item.folder} › ${item.theme}`}</p></div></div>
          <Star item={item} />
          <Slider /><Buttons /><Sleep />
        </div>
        {list.length > 1 && <section><h3>{list.length} songs</h3><SongList items={list} onPlay={(_, n) => jump(n)} /></section>}
      </div>
    </>
  )
}

/** Play and Shuffle for a whole list. */
export const PlayAll = ({ items }: { items: Item[] }) => (
  <div className="row"><button className="pill solid" disabled={!items.length} onClick={() => void playSongs(items, items[0], false)}><Icon name="play" />Play all</button>
    <button className="pill" disabled={!items.length} onClick={() => void playSongs(items, undefined, true)}><Icon name="shuffle" />Shuffle</button></div>
)

/** A song on its own page. The songs next to it follow. */
export function SongPlayer({ item, around }: { item: Item; around: Item[] }) {
  const { songs, index } = usePlayer()
  const on = songs[index] === item.id
  return (
    <div className="song"><span className="cover"><Picture item={item} /></span>
      {on ? <><Slider /><Buttons /></> : <button className="pill solid big" onClick={() => void playSongs(around.some((i) => i.id === item.id) ? around : [item], item)}><Icon name="play" size={20} />Play</button>}</div>
  )
}
