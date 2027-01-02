import { useMemo, useState, type ReactNode } from 'react'
import { writeClipboard } from '../lib/native'
import { isSong } from '../lib/albums'
import { shortNumber, useStars } from '../lib/github'
import { cardsOf, filesOf, type Card, type Mine, type Shown } from '../lib/repeats'
import { wordsOf } from '../lib/search'
import { moveNote, say, useEverything } from '../lib/store'
import { onThePhone, type AiNote, type Item } from '../lib/types'
import { Empty, itemHash, length, Picture, Top, usePages } from './bits'
import { Icon } from './Icon'

const NAMES: Record<Shown, string> = { prompt: 'Prompts', tool: 'Tools', skill: 'Skills' }
const KINDS = Object.keys(NAMES) as Shown[]

/** For a note in the wrong list. On the laptop only for its own files; what is on the phone is changed there. What a tool does goes with the tool. */
function Move({ all, kind }: { all: Mine[]; kind: Shown }) {
  const [open, setOpen] = useState(false)
  const mine = all.filter(({ item }) => !onThePhone(item))
  if (!mine.length) return null
  const to = async (next?: Shown) => {
    setOpen(false)
    // A card can hold notes that are where they belong already, from files that had it right.
    const right = (note: AiNote) => note.kind === next || (next === 'tool' && note.kind === 'feature')
    const extra = ({ item, note }: Mine) => note.kind === 'feature' && mine.some((m) => m.item.id === item.id && m.note.kind === 'tool')
    for (const m of [...mine.filter((m) => !extra(m)), ...mine.filter(extra)]) if (!next || !right(m.note)) await moveNote(m.item.id, m.note, extra(m) ? undefined : next)
    say(next ? `Moved to ${NAMES[next]}` : 'Note removed')
  }
  return <>
    <button className="icon-btn small" aria-label="Move or remove this note" title="Move or remove" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="edit" size={16} /></button>
    {open && <div className="move" role="group" aria-label="Move to"><small>Move to</small>{KINDS.filter((k) => k !== kind).map((k) => <button key={k} className="pill" onClick={() => void to(k)}>{NAMES[k]}</button>)}<button className="pill" onClick={() => void to()}><Icon name="trash" size={16} />Remove</button></div>}
  </>
}

/** The first few, and the rest when asked for. */
function Few({ children }: { children: ReactNode[] }) {
  const [open, setOpen] = useState(false)
  return <>{open || children.length < 5 ? children : children.slice(0, 3)}{!open && children.length > 4 && <button className="pill all" onClick={() => setOpen(true)}>Show all {children.length}</button>}</>
}

/** Name, what it does, where to find it, and for a skill how many people on GitHub liked it. */
function Thing({ note, lines }: Card) {
  const { stars, missing } = useStars(note.kind === 'skill' ? note.link : undefined)
  return (
    <div className="skill">
      <div className="skill-name"><b>{note.text}</b>{stars !== undefined && <span className="gh" title={`${stars.toLocaleString()} stars on GitHub`}><Icon name="star" size={15} />{shortNumber(stars)}<span className="sr-only"> stars on GitHub</span></span>}</div>
      <Few>{lines.map((l) => <p key={l}>{l}</p>)}</Few>
      {note.link && !missing && <a className="link" href={note.link} target="_blank" rel="noreferrer">{note.link.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')}</a>}
      {note.found && note.link && !missing && <small className="hint">Found on GitHub by its name</small>}
    </div>
  )
}

/** The video, photo or other file that talks about it; a video opens at that moment. */
const From = ({ item, note }: Mine) => (
  <a className="from" href={itemHash(item.id, note.at)}><span className="mini"><Picture item={item} /></span><span className="mini-text"><b>{item.title}</b><small>{[item.folder, note.at !== undefined && `at ${length(note.at) || '0:00'}`].filter(Boolean).join(' · ')}</small></span></a>
)

/** One thing, however many files talk about it. On the page of a file the file itself is not named. */
function Note({ card, kind, files }: { card: Card; kind: Shown; files?: boolean }) {
  const { note, lines, all } = card
  const from = files ? filesOf(card) : []
  const copy = kind === 'prompt' ? note.text : kind === 'skill' ? note.link : undefined
  const at = all.find((m) => m.note.at !== undefined)?.note.at
  return (
    <li className={`note ${kind}`}>
      {kind === 'prompt' ? <><p>{note.text}</p>{lines.map((l) => <p key={l} className="hint">Also {l}</p>)}</> : <Thing {...card} />}
      {from.length > 0 && (from.length > 1 || kind === 'skill') && <div className="froms"><small>{from.length > 1 ? `Talked about in ${from.length} files` : 'Talked about in'}</small><Few>{from.map((m) => <From key={m.item.id} {...m} />)}</Few></div>}
      <div className="note-foot">
        {note.unsure && <span className="unsure">Unsure</span>}
        {from.length < 2 && kind !== 'skill' && at !== undefined && <span>{length(at) || '0:00'}</span>}
        {from.length === 1 && kind !== 'skill' && <a className="link" href={itemHash(from[0].item.id, at)}>{from[0].item.title}</a>}
        {copy && <button className="icon-btn small" aria-label={kind === 'prompt' ? 'Copy prompt' : 'Copy link'} onClick={() => void writeClipboard(copy).then(() => say(kind === 'prompt' ? 'Prompt copied' : 'Link copied'))}><Icon name="copy" size={16} /></button>}
        <Move all={all} kind={kind} />
      </div>
    </li>
  )
}

export function NoteList({ item }: { item: Item }) {
  const cards = useMemo(() => cardsOf(item.notes.map((note) => ({ item, note }))), [item])
  return KINDS.map((kind) => cards[kind].length ? <div key={kind}><h4>{NAMES[kind]}</h4><ul className="notes">{cards[kind].map((c, i) => <Note key={i} card={c} kind={kind} />)}</ul></div> : null)
}

/** Everything about AI from the whole library, in one place. */
/** Whether “Wrong? Read it again” is there for a file. */
export const canReadAgain = (i: Item) => i.files.length > 0 && !onThePhone(i) && !i.private && !isSong(i) && i.status === 'ready' && i.again === undefined

export function Notes() {
  const { items } = useEverything()
  const [chosen, setKind] = useState<Shown>()
  const [query, setQuery] = useState('')
  const cards = useMemo(() => cardsOf(items.flatMap((item) => item.notes.map((note) => ({ item, note })))), [items])
  // Opens where there is something to see.
  const kind = chosen ?? KINDS.find((k) => cards[k].length) ?? 'prompt'
  const asked = wordsOf(query)
  const shown = cards[kind].filter(({ note, lines, all }) => { const text = [note.text, ...lines, ...all.flatMap((m) => [m.note.text, m.item.title])].join(' ').toLowerCase(); return asked.every((w) => text.includes(w)) })
  const [page, more] = usePages(shown)
  const open = items.filter((i) => i.check)
  const missing = open.map((i) => <div className="notice check" key={i.id}><p><a className="link" href={itemHash(i.id)}>{i.title}</a><br />{i.check}{canReadAgain(i) && ' Open it and tap “Wrong? Read it again”.'}</p></div>)
  if (!KINDS.some((k) => cards[k].length) && !open.length) return <><Top title="AI Notes" /><Empty icon="spark" title="No AI notes yet"><p>When a saved file talks about AI, its prompts, tools and skills are collected here.</p></Empty></>
  return (
    <>
      <Top title="AI Notes" />
      {missing.length > 0 && <div className="checks"><Few>{missing}</Few></div>}
      <div className="segments kinds" role="group" aria-label="Kind of note">{KINDS.map((k) => <button key={k} aria-pressed={k === kind} onClick={() => setKind(k)}>{NAMES[k]} <small>{cards[k].length}</small></button>)}</div>
      <label className="search"><Icon name="search" /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search AI notes" aria-label="Search AI notes" /></label>
      {shown.length ? <><ul className="notes">{page.map((c) => <Note key={`${kind}${c.all[0].item.id}${c.note.text}`} card={c} kind={kind} files />)}</ul>{more}</> : <p className="hint">{query.trim() ? 'Nothing here matches.' : `No ${NAMES[kind].toLowerCase()} yet. They are collected here from files that talk about AI.`}</p>}
    </>
  )
}
