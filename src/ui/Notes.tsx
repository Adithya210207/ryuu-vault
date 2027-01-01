import { useMemo, useState } from 'react'
import { writeClipboard } from '../lib/native'
import { wordsOf } from '../lib/search'
import { say, useEverything } from '../lib/store'
import type { AiNote, Item } from '../lib/types'
import { Empty, itemHash, length, Top, usePages } from './bits'
import { Icon } from './Icon'

const NAMES: Record<AiNote['kind'], string> = { prompt: 'Prompts', tool: 'Tools', feature: 'Features' }

const Note = ({ note, item, link }: { note: AiNote; item: Item; link?: boolean }) => (
  <li className={`note ${note.kind}`}>
    <p>{note.text}</p>
    <div className="note-foot">
      {note.unsure && <span className="unsure">Unsure</span>}
      {note.at !== undefined && <span>{length(note.at) || '0:00'}</span>}
      {link && <a className="link" href={itemHash(item.id)}>{item.title}</a>}
      {note.kind === 'prompt' && <button className="icon-btn small" aria-label="Copy prompt" onClick={() => void writeClipboard(note.text).then(() => say('Prompt copied'))}><Icon name="copy" size={16} /></button>}
    </div>
  </li>
)

export const NoteList = ({ item }: { item: Item }) => (Object.keys(NAMES) as AiNote['kind'][]).map((kind) => {
  const notes = item.notes.filter((n) => n.kind === kind)
  return notes.length ? <div key={kind}><h4>{NAMES[kind]}</h4><ul className="notes">{notes.map((n, i) => <Note key={i} note={n} item={item} />)}</ul></div> : null
})

/** Everything about AI from the whole library, in one place. */
export function Notes() {
  const { items } = useEverything()
  const [kind, setKind] = useState<AiNote['kind']>('prompt')
  const [query, setQuery] = useState('')
  const all = useMemo(() => items.flatMap((item) => item.notes.map((note) => ({ item, note }))), [items])
  const asked = wordsOf(query)
  const shown = all.filter(({ item, note }) => note.kind === kind && asked.every((w) => `${note.text} ${item.title}`.toLowerCase().includes(w)))
  const [page, more] = usePages(shown)
  if (!all.length) return <><Top title="AI Notes" /><Empty icon="spark" title="No AI notes yet"><p>When a saved file talks about AI, its prompts, tools and features are collected here.</p></Empty></>
  return (
    <>
      <Top title="AI Notes" />
      <div className="segments" role="group" aria-label="Kind of note">{(Object.keys(NAMES) as AiNote['kind'][]).map((k) => <button key={k} aria-pressed={k === kind} onClick={() => setKind(k)}>{NAMES[k]} {all.filter((n) => n.note.kind === k).length}</button>)}</div>
      <label className="search"><Icon name="search" /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search AI notes" aria-label="Search AI notes" /></label>
      {shown.length ? <><ul className="notes">{page.map(({ item, note }, i) => <Note key={`${item.id}${i}`} note={note} item={item} link />)}</ul>{more}</> : <p className="hint">Nothing here matches.</p>}
    </>
  )
}
