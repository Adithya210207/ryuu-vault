import { useEffect, useRef, useState } from 'react'
import { decide, dropThread, send, useChat } from '../lib/chat'
import { useStore } from '../lib/store'
import type { Message, Proposal } from '../lib/types'
import { Card, Confirm, go, openedFrom, Top, useWide } from './bits'
import { Icon } from './Icon'

const EXAMPLES = ['Find the reel about lighting prompts', 'Which recipes have I saved?', 'What was the last thing I saved about AI?']

function Wish({ wish, onAnswer }: { wish: Proposal; onAnswer: (yes: boolean) => void }) {
  const { items } = useStore()
  const title = items.find((i) => i.id === wish.itemId)?.title
  if (!title) return null
  const text = wish.type === 'theme' ? <>Move “{title}” to <b>{wish.value}</b></> : wish.type === 'rename' ? <>Rename “{title}” to <b>{wish.value}</b></> : <>Tag “{title}” with <b>{wish.value}</b></>
  return <div className="notice"><p>{text}</p>{wish.state === 'asked' ? <div className="row"><button className="pill solid" onClick={() => onAnswer(true)}>Yes</button><button className="pill" onClick={() => onAnswer(false)}>No</button></div> : <span className="hint">{wish.state === 'done' ? 'Done' : 'Left as it was'}</span>}</div>
}

function Bubble({ message, thread }: { message: Message; thread: string }) {
  const { items } = useStore()
  const found = message.items?.flatMap((id) => items.find((i) => i.id === id) ?? []) ?? []
  return (
    <li className={`bubble ${message.role}`}>
      <p>{message.text}</p>
      {found.length > 0 && <ul className="found" onClick={openedFrom(found)}>{found.map((i) => <li key={i.id}><Card item={i} where /></li>)}</ul>}
      {message.proposals?.map((p, i) => <Wish key={i} wish={p} onAnswer={(yes) => void decide(thread, message.at, i, yes)} />)}
    </li>
  )
}

export function Chat({ id }: { id?: string }) {
  const { threads, busy } = useChat()
  const wide = useWide()
  const [text, setText] = useState('')
  const [asking, setAsking] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const thread = threads.find((t) => t.id === id)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [thread?.messages.length, busy])
  const ask = async (question: string) => {
    if (!question.trim() || busy) return
    setText('')
    const to = await send(question.trim(), thread?.id)
    if (to !== id) go(`#/chat/${to}`)
  }
  const list = <ul className="threads">{threads.map((t) => <li key={t.id}><a href={`#/chat/${t.id}`} aria-current={t.id === id ? 'page' : undefined}><b>{t.title}</b><small>{new Date(t.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</small></a></li>)}</ul>
  return (
    <div className="chat">
      {wide && <section className="thread-pane" aria-label="Threads"><a className="pill" href="#/chat"><Icon name="plus" />New thread</a>{list}</section>}
      <section className="talk">
        <Top title={thread?.title ?? 'Chat'} back={!!thread && !wide}>{thread && <button className="icon-btn" aria-label="Delete thread" onClick={() => setAsking(true)}><Icon name="trash" /></button>}</Top>
        <div className="talk-body">
          {thread ? <ol>{thread.messages.map((m) => <Bubble key={`${m.at}${m.role}`} message={m} thread={thread.id} />)}{busy === thread.id && <li className="bubble ryuu"><p className="hint">Looking through your files…</p></li>}</ol>
            : <><p className="hint">Describe a file the way you remember it. Ryuu looks through names, summaries, speech and on-screen text, in English, Hindi and Tamil.</p>
              <ul className="examples">{EXAMPLES.map((e) => <li key={e}><button className="pill" onClick={() => void ask(e)}>{e}</button></li>)}</ul>
              {!wide && threads.length > 0 && <><h2>Threads</h2>{list}</>}</>}
          <div ref={end} />
        </div>
        <form className="paste-bar" onSubmit={(e) => { e.preventDefault(); void ask(text) }}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="What are you looking for?" aria-label="What are you looking for?" enterKeyHint="send" />
          <button className="send" aria-label="Ask" disabled={!text.trim() || !!busy}><Icon name="up" size={20} /></button>
        </form>
      </section>
      {asking && thread && <Confirm title="Delete this thread?" text="Your files stay in the library." yes="Delete" onYes={() => { void dropThread(thread.id); go('#/chat') }} onClose={() => setAsking(false)} />}
    </div>
  )
}
