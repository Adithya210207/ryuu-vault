import { useEffect, useState } from 'react'
import { explain, type Preview } from '../lib/engine'
import { readLink } from '../lib/sources'
import { getState, lookAt, save } from '../lib/store'
import { count, Empty, go, itemHash, length, Top } from './bits'
import { Icon } from './Icon'

/** What a pasted link holds, before anything is saved. */
export function Add({ url }: { url: string }) {
  const [seen, setSeen] = useState<Preview>()
  const [problem, setProblem] = useState('')
  const [audio, setAudio] = useState(false)
  const [parts, setParts] = useState<number[]>([])
  const link = readLink(url)
  const old = getState().items.find((i) => i.key === link?.key && i.status !== 'failed')
  useEffect(() => {
    if (!link || old) return
    let live = true
    setProblem('')
    lookAt(link).then((p) => { if (live) { setSeen(p); setParts(p.parts.map((x) => x.n)) } }, (e) => { if (live) setProblem(explain(e)) })
    return () => { live = false }
  }, [url])

  if (!link) return <><Top title="Save a link" back /><Empty icon="close" title="That is not a complete link" /></>
  if (old) return <><Top title="Save a link" back /><Empty icon="check" title="You already have this"><a className="pill solid" href={itemHash(old.id)}>Open “{old.title}”</a></Empty></>
  const keep = async (want?: { audioOnly?: boolean; parts?: number[] }) => { await save(url, want); go('#/') }
  if (problem) return (
    <><Top title="Save a link" back /><Empty icon="close" title="This link could not be opened"><p>{problem}</p>
      <button className="pill" onClick={() => void keep()}>Keep the link and try later</button></Empty></>
  )
  if (!seen) return <><Top title="Save a link" back /><div className="look" aria-busy="true"><div className="look-picture wait" /><p className="hint">Looking at the link…</p></div></>
  const several = seen.parts.length > 1
  const hasVideo = seen.parts.some((p) => p.kind === 'video')
  const heading = seen.caption.split('\n')[0] && /^(video|photo|post) by /i.test(seen.title) ? seen.caption.split('\n')[0] : seen.title
  return (
    <>
      <Top title="Save a link" back />
      <div className="look">
        {several ? (
          <ul className="parts">{seen.parts.map((p) => {
            const on = parts.includes(p.n)
            return <li key={p.n}><button aria-pressed={on} aria-label={`${p.kind === 'video' ? 'Video' : 'Photo'} ${p.n}`} onClick={() => setParts(on ? parts.filter((n) => n !== p.n) : [...parts, p.n])}>
              {p.thumb && <img src={p.thumb} alt="" referrerPolicy="no-referrer" />}<span className="tick">{on && <Icon name="check" size={16} />}</span>{p.kind === 'video' && <span className="badge"><Icon name="video" size={14} /></span>}</button></li>
          })}</ul>
        ) : seen.thumb && <img className="look-picture" src={seen.thumb} alt="" referrerPolicy="no-referrer" />}
        <div className="look-text">
          <h2>{heading}</h2>
          <p className="hint">{[link.folder, seen.creator, length(seen.seconds), several && count(seen.parts.length, 'item')].filter(Boolean).join(' · ')}</p>
          {hasVideo && link.folder !== 'Audio' && <div className="segments" role="group" aria-label="What to save"><button aria-pressed={!audio} onClick={() => setAudio(false)}>{seen.parts.every((p) => p.kind === 'video') ? 'Video' : 'Everything'}</button><button aria-pressed={audio} onClick={() => setAudio(true)}>Sound only</button></div>}
          <button className="pill solid big" disabled={!parts.length} onClick={() => void keep({ audioOnly: audio || undefined, parts: parts.length < seen.parts.length ? [...parts].sort((a, b) => a - b) : undefined })}>
            {several && parts.length < seen.parts.length ? `Save ${count(parts.length, 'item')}` : 'Save'}</button>
        </div>
      </div>
    </>
  )
}
