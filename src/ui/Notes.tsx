import { useMemo, useState } from 'react'
import { writeClipboard } from '../lib/native'
import { repoOf, shortNumber, useStars } from '../lib/github'
import { wordsOf } from '../lib/search'
import { moveNote, say, useEverything } from '../lib/store'
import { onThePhone, type AiNote, type Item } from '../lib/types'
import { Empty, itemHash, length, Picture, Top, usePages } from './bits'
import { Icon } from './Icon'

const NAMES: Record<AiNote['kind'], string> = { prompt: 'Prompts', tool: 'Tools', feature: 'Features', skill: 'Skills' }

type Mine = { item: Item; note: AiNote }
/** For a note in the wrong list. On the laptop only for its own files; what is on the phone is changed there. */
function Move({ all }: { all: Mine[] }) {
  const [open, setOpen] = useState(false)
  const mine = all.filter(({ item }) => !onThePhone(item))
  if (!mine.length) return null
  const { kind } = mine[0].note
  const to = async (next?: AiNote['kind']) => { setOpen(false); for (const { item, note } of mine) await moveNote(item.id, note, next); say(next ? `Moved to ${NAMES[next]}` : 'Note removed') }
  return <>
    <button className="icon-btn small" aria-label="Move or remove this note" title="Move or remove" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="edit" size={16} /></button>
    {open && <div className="move" role="group" aria-label="Move to"><small>Move to</small>{(Object.keys(NAMES) as AiNote['kind'][]).filter((k) => k !== kind).map((k) => <button key={k} className="pill" onClick={() => void to(k)}>{NAMES[k]}</button>)}<button className="pill" onClick={() => void to()}><Icon name="trash" size={16} />Remove</button></div>}
  </>
}

/** Name, use, where to find it, and how many people on GitHub liked it. */
function Skill({ note }: { note: AiNote }) {
  const { stars, missing } = useStars(note.link)
  return (
    <div className="skill">
      <div className="skill-name"><b>{note.text}</b>{stars !== undefined && <span className="gh" title={`${stars.toLocaleString()} stars on GitHub`}><Icon name="star" size={15} />{shortNumber(stars)}<span className="sr-only"> stars on GitHub</span></span>}</div>
      {note.use && <p>{note.use}</p>}
      {note.link && !missing ? <a className="link" href={note.link} target="_blank" rel="noreferrer">{note.link.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')}</a>
        : <p className="hint">{missing ? 'GitHub does not know the link in this file.' : 'The file gives no link.'} <a className="link" href={`https://github.com/search?type=repositories&q=${encodeURIComponent(note.text)}`} target="_blank" rel="noreferrer">Search GitHub for it</a></p>}
    </div>
  )
}

const Note = ({ note, item, link }: { note: AiNote; item: Item; link?: boolean }) => (
  <li className={`note ${note.kind}`}>
    {note.kind === 'skill' ? <Skill note={note} /> : <p>{note.text}{note.link && <><br /><a className="link" href={note.link} target="_blank" rel="noreferrer">{note.link.replace(/^https:\/\/(www\.)?/, '')}</a></>}</p>}
    <div className="note-foot">
      {note.unsure && <span className="unsure">Unsure</span>}
      {note.at !== undefined && <span>{length(note.at) || '0:00'}</span>}
      {link && <a className="link" href={itemHash(item.id, note.at)}>{item.title}</a>}
      {(note.kind === 'prompt' || (note.kind === 'skill' && note.link)) && <button className="icon-btn small" aria-label={note.kind === 'prompt' ? 'Copy prompt' : 'Copy link'} onClick={() => void writeClipboard(note.kind === 'prompt' ? note.text : note.link!).then(() => say(note.kind === 'prompt' ? 'Prompt copied' : 'Link copied'))}><Icon name="copy" size={16} /></button>}
      <Move all={[{ item, note }]} />
    </div>
  </li>
)

export const NoteList = ({ item }: { item: Item }) => (Object.keys(NAMES) as AiNote['kind'][]).map((kind) => {
  const notes = item.notes.filter((n) => n.kind === kind)
  return notes.length ? <div key={kind}><h4>{NAMES[kind]}</h4><ul className="notes">{notes.map((n, i) => <Note key={i} note={n} item={item} />)}</ul></div> : null
})

type Source = { item: Item; at?: number; note: AiNote }
/** One skill, however many files talk about it. The same project on GitHub, or else the same name, is the same skill. */
function gather(all: { item: Item; note: AiNote }[]): { note: AiNote; sources: Source[] }[] {
  const skills: { note: AiNote; sources: Source[] }[] = []
  const nameOf = (n: AiNote) => n.text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '')
  for (const { item, note } of all) {
    // One project can hold many skills, so the name has to agree as well.
    const old = skills.find((s) => nameOf(s.note) === nameOf(note) && (!s.note.link || !note.link || (repoOf(s.note.link) ?? s.note.link) === (repoOf(note.link) ?? note.link)))
    if (!old) { skills.push({ note, sources: [{ item, at: note.at, note }] }); continue }
    // What one file leaves out, another may say.
    old.note = { ...old.note, link: old.note.link ?? note.link, use: old.note.use ?? note.use, unsure: old.note.unsure && note.unsure }
    if (!old.sources.some((s) => s.item.id === item.id)) old.sources.push({ item, at: note.at, note })
  }
  return skills.sort((a, b) => b.sources.length - a.sources.length)
}

/** The video, photo or other file that talks about it; a video opens at that moment. */
const From = ({ item, at }: Omit<Source, 'note'>) => (
  <a className="from" href={itemHash(item.id, at)}><span className="mini"><Picture item={item} /></span><span className="mini-text"><b>{item.title}</b><small>{[item.folder, at !== undefined && `at ${length(at) || '0:00'}`].filter(Boolean).join(' · ')}</small></span></a>
)

const SkillCard = ({ note, sources }: { note: AiNote; sources: Source[] }) => (
  <li className="note skill-card"><Skill note={note} />{note.unsure && <span className="unsure">Unsure</span>}
    <div className="froms"><small>{sources.length > 1 ? `Talked about in ${sources.length} files` : 'Talked about in'}</small>{sources.map((s) => <From key={s.item.id} item={s.item} at={s.at} />)}</div><div className="note-foot"><Move all={sources} /></div></li>
)

/** Everything about AI from the whole library, in one place. */
export function Notes() {
  const { items } = useEverything()
  const [chosen, setKind] = useState<AiNote['kind']>()
  const [query, setQuery] = useState('')
  const all = useMemo(() => items.flatMap((item) => item.notes.map((note) => ({ item, note }))), [items])
  // Opens where there is something to see.
  const kind = chosen ?? (Object.keys(NAMES) as AiNote['kind'][]).find((k) => all.some((n) => n.note.kind === k)) ?? 'prompt'
  const asked = wordsOf(query)
  const shown = all.filter(({ item, note }) => note.kind === kind && asked.every((w) => `${note.text} ${note.use ?? ''} ${item.title}`.toLowerCase().includes(w)))
  const [page, more] = usePages(shown)
  const skills = kind === 'skill' ? gather(shown) : []
  if (!all.length) return <><Top title="AI Notes" /><Empty icon="spark" title="No AI notes yet"><p>When a saved file talks about AI, its prompts, tools and features are collected here.</p></Empty></>
  return (
    <>
      <Top title="AI Notes" />
      <div className="segments kinds" role="group" aria-label="Kind of note">{(Object.keys(NAMES) as AiNote['kind'][]).map((k) => <button key={k} aria-pressed={k === kind} onClick={() => setKind(k)}>{NAMES[k]} <small>{k === 'skill' ? gather(all.filter((n) => n.note.kind === k)).length : all.filter((n) => n.note.kind === k).length}</small></button>)}</div>
      <label className="search"><Icon name="search" /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search AI notes" aria-label="Search AI notes" /></label>
      {skills.length ? <ul className="notes">{skills.map((s, i) => <SkillCard key={i} {...s} />)}</ul> : shown.length ? <><ul className="notes">{page.map(({ item, note }, i) => <Note key={`${item.id}${i}`} note={note} item={item} link />)}</ul>{more}</> : <p className="hint">{query.trim() ? 'Nothing here matches.' : `No ${NAMES[kind].toLowerCase()} yet. They are collected here from files that talk about AI.`}</p>}
    </>
  )
}
