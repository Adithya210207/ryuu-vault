import { useEffect, useState } from 'react'
import { checkKey, CHOICES, standing, watchUsage, type Standing } from '../lib/gemini'
import { native, onPhone } from '../lib/native'
import { SONGS } from '../lib/sources'
import { restore } from '../lib/phone'
import { addTheme, costOfAll, sortEverything, stopEverything, lockNow, setLock, removeTheme, renameTheme, saveKey, say, setModel, sortAll, useStore } from '../lib/store'
import { checkForUpdate, installUpdate, readInfo, renewEngine, useUpdates } from '../lib/updates'
import { clock, Confirm, count, Moves, Top } from './bits'
import { DoorSettings } from './Door'
import { Icon } from './Icon'
import { LaptopLink, PhoneLink } from './Link'

/** What is left today. Google only names the limit when it is reached; before that, it is an estimate and says so. */
function Left() {
  const { model, refresh } = useStore()
  const [all, setAll] = useState<Standing[]>([])
  useEffect(() => {
    const read = () => void standing().then(setAll)
    read()
    const timer = setInterval(read, 60_000)
    const stop = watchUsage(read)
    return () => { clearInterval(timer); stop() }
  }, [model, refresh])
  /** Large: the share that is left. Below it: the count it comes from. */
  const big = (s: Standing) => (s.left === undefined ? (s.used ? `${s.used} used` : 'Not used yet') : `${s.about ? 'About ' : ''}${s.left && s.limit ? Math.max(1, Math.floor((100 * s.left) / s.limit)) : 0}% left`)
  const below = (s: Standing) => (s.left === undefined ? 'You have more than the usual limit' : `${s.limit === undefined ? 'Used up' : `${s.left} of ${s.limit}`}${s.back ? `, back after ${clock(s.back)}` : ''}`)
  return (
    <div className="left"><b>Limit today</b>
      <dl>{all.map((s) => <div key={s.id}><dt>{s.name}</dt><dd><b>{big(s)}</b><small>{below(s)}</small></dd></div>)}</dl>
      <small>{all.some((s) => s.about) && 'This is an estimate: Google does not tell apps your limit, so Ryuu goes by the usual one for a free account. It becomes exact the first time your limit runs out. '}A file usually takes one, and a video or recording one more for what is said. Your phone and laptop share the limit, but each counts only its own. <a className="link" href="https://aistudio.google.com/rate-limit" target="_blank" rel="noreferrer">See the exact number at Google</a></small>
    </div>
  )
}

function Key() {
  const { keySaved, model } = useStore()
  const [value, setValue] = useState('')
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState(false)
  const [changing, setChanging] = useState(false)
  const test = async () => {
    setBusy(true); setSaid('Checking the key…')
    try { await checkKey(); setSaid('The key works.'); void sortAll(true) } catch (e) { setSaid((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <section className="panel"><h2>Google AI Studio key</h2>
      <p className="hint">Ryuu uses it to sort, summarise and search your files with Gemini. It is stored encrypted on this device. On Google’s free tier, Google may use what you send to improve its products; files marked private are never sent.</p>
      {keySaved && !changing ? <>
        <p className="saved"><Icon name="check" size={18} />Your key is saved</p>
        <div className="row"><button className="pill" disabled={busy} onClick={() => void test()}>Check key</button><button className="pill" onClick={() => { setSaid(''); setChanging(true) }}>Change key</button><button className="pill" onClick={() => void saveKey('').then(() => setSaid('Key removed.'))}>Remove key</button></div>
      </> : <form className="row" onSubmit={(e) => { e.preventDefault(); if (value.trim()) void saveKey(value.trim()).then(() => { setValue(''); setChanging(false); return test() }) }}>
        <input className="field" type="password" value={value} onChange={(e) => setValue(e.target.value)} placeholder={keySaved ? 'Paste the new key' : 'Paste your key'} aria-label="Google AI Studio key" autoComplete="off" spellCheck={false} autoFocus={changing} />
        <button className="pill solid" disabled={!value.trim() || busy}>Save</button>{changing && <button type="button" className="pill" onClick={() => { setValue(''); setChanging(false) }}>Cancel</button>}
      </form>}
      {said && <p className="hint" role="status">{said}</p>}
      <label className="setting stack"><span><b>Model</b><small>{model ? `${CHOICES.find((c) => c.id === model)?.about}. Only this one is used; when its free limit is used up, files wait until it is back.` : 'Gemini 3.5 Flash-Lite writes down what is said, which it does in seconds. Gemini Helium does the rest, and Flash-Lite takes over when Helium’s free limit is used up.'}</small></span>
        <select value={model} onChange={(e) => { setSaid(''); void setModel(e.target.value) }}><option value="">Auto (recommended)</option>{CHOICES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      {keySaved && <Left />}
    </section>
  )
}

/** The same list twice: once for all files, once for songs, whose themes no other file uses. */
function Themes({ songs = false }: { songs?: boolean }) {
  const store = useStore()
  const themes = songs ? store.songThemes : store.themes
  const items = store.items.filter((i) => (i.folder === SONGS) === songs)
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<{ old: string; text: string }>()
  const [removing, setRemoving] = useState<string>()
  const [problem, setProblem] = useState('')
  const total = (theme: string) => items.filter((i) => i.theme === theme).length
  return (
    <section className="panel"><h2>{songs ? 'Song themes' : 'Themes'}</h2>
      <p className="hint">{songs ? 'Songs in Spotify are sorted into these, and no other file is.' : 'Gemini sorts files into these. When you create one, files you already saved that fit are moved into it.'}</p>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void addTheme(name, songs).then((p) => { setProblem(p ?? ''); if (!p) setName('') }) }}>
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder={songs ? 'New song theme' : 'New theme'} aria-label={songs ? 'New song theme' : 'New theme'} maxLength={40} /><button className="pill solid" disabled={!name.trim()}>Create</button>
      </form>
      {problem && <p className="bad" role="alert">{problem}</p>}
      {!songs && <Moves />}
      <ul className="theme-list">{themes.map((t) => <li key={t}>
        {editing?.old === t ? <form className="row" onSubmit={(e) => { e.preventDefault(); void renameTheme(t, editing.text, songs).then((p) => { setProblem(p ?? ''); if (!p) setEditing(undefined) }) }}>
          <input className="field" value={editing.text} onChange={(e) => setEditing({ old: t, text: e.target.value })} aria-label={`New name for ${t}`} maxLength={40} autoFocus /><button className="pill solid">Rename</button><button type="button" className="pill" onClick={() => setEditing(undefined)}>Cancel</button></form>
          : <><span>{t}</span><span className="count">{total(t)}</span>{t !== 'Other' && <><button className="icon-btn" aria-label={`Rename ${t}`} onClick={() => setEditing({ old: t, text: t })}><Icon name="edit" size={16} /></button><button className="icon-btn" aria-label={`Remove ${t}`} onClick={() => setRemoving(t)}><Icon name="trash" size={16} /></button></>}</>}
      </li>)}</ul>
      {removing && <Confirm title={`Remove ${removing}?`} text={total(removing) ? `${count(total(removing), 'file')} will move to Other. No file is deleted.` : 'No files are in this theme.'} yes="Remove theme" onYes={() => void removeTheme(removing, songs)} onClose={() => setRemoving(undefined)} />}
    </section>
  )
}

/** Every file goes to Gemini once more, for a library that was sorted by an older version or with other themes. */
function Redo() {
  const { items, phone, keySaved, refresh } = useStore()
  const [asking, setAsking] = useState(false)
  const left = items.filter((i) => i.again !== undefined && !i.private).length
  const { files, requests } = costOfAll()
  return (
    <section className="panel"><h2>Sort everything again</h2>
      <p className="hint">{!onPhone && phone.length > 0 ? 'Only for files saved on this laptop. For the files on your phone, open Ryuu there and do this in its Settings.' : 'Sends all your files to Gemini once more, for better themes, summaries, prompts and skills.'}</p>
      {left > 0 ? <div className="setting"><span role="status"><b>{count(left, 'file')} left</b><small>{refresh ? `Your Gemini limit is used up. Ryuu carries on by itself after ${clock(refresh)}.` : 'You can keep using Ryuu meanwhile.'}</small></span><button className="pill" onClick={() => void stopEverything()}>Stop</button></div>
        : <button className="pill solid" disabled={!keySaved || !files} onClick={() => setAsking(true)}><Icon name="refresh" />Sort all files again</button>}
      {!keySaved && <p className="hint">Add your Google AI Studio key first.</p>}
      {asking && <Confirm calm title={`Sort ${count(files, 'file')} again?`} text={`This takes about ${count(requests, 'request')} of your Gemini limit. If that runs out, Ryuu carries on by itself when it is back. Files can move to another theme, but themes and names you chose yourself stay. Private files are never sent.`} yes="Sort again" onYes={() => void sortEverything()} onClose={() => setAsking(false)} />}
    </section>
  )
}

function Updates() {
  const u = useUpdates()
  return (
    <section className="panel"><h2>Updates</h2>
      <div className="setting"><span><b>Ryuu Vault</b><small>Version {u.version}</small></span><button className="pill" disabled={!!u.working} onClick={() => void checkForUpdate()}>Check for updates</button></div>
      {u.checked && <p className="hint" role="status">{u.checked}</p>}
      {u.update && <div className="notice"><div><b>Version {u.update.version} is ready</b>{u.update.news && <p className="news">{u.update.news}</p>}</div>
        <button className="pill solid" disabled={!!u.working} onClick={() => void installUpdate()}>{u.working === 'install' ? `Downloading ${u.percent ?? 0}%` : 'Update'}</button></div>}
      <div className="setting"><span><b>Downloader</b><small>yt-dlp {u.engine || 'included version'}. Renewed by itself once a day; try this if links stop working.</small></span><button className="pill" disabled={!!u.working} onClick={() => void renewEngine()}>{u.working === 'engine' ? 'Updating…' : 'Update now'}</button></div>
    </section>
  )
}

/** Private files behind the phone's own fingerprint, face or screen lock. */
function Lock() {
  const { lock, unlocked } = useStore()
  const [ready, setReady] = useState(true)
  useEffect(() => { void native.lockReady().then((r) => setReady(r.ready), () => setReady(false)) }, [])
  return (
    <section className="panel"><h2>Private files</h2>
      <label className="setting"><span><b>Ask for my fingerprint</b><small>{ready ? 'Files marked private show without name and picture until you unlock them. They lock again once Ryuu has been out of sight for a minute, and are not shown or backed up on your laptop.' : 'Set up a fingerprint or screen lock in your phone’s settings first.'}</small></span><input type="checkbox" role="switch" disabled={!ready && !lock} checked={lock} onChange={(e) => void setLock(e.target.checked).catch((x: Error) => say(x.message))} /></label>
      {lock && unlocked && <button className="pill" onClick={lockNow}><Icon name="lock" />Lock now</button>}
      <p className="hint">This works inside Ryuu. Your gallery and file manager can still show these files.</p>
    </section>
  )
}

/** Files that were copied back from the PC get their names, themes and summaries again. */
function Restore() {
  const [said, setSaid] = useState('')
  return (
    <div className="setting"><span><b>Bring back a backup</b><small>{said || 'Copy everything from the Ryuu Backup folder on your PC into the folder above, then tap Restore.'}</small></span>
      <button className="pill" onClick={() => { setSaid('Looking for the backup…'); void restore().then((n) => setSaid(n ? `${count(n, 'file')} came back.` : 'Everything in the backup is already here.'), (e: Error) => setSaid(e.message)) }}>Restore</button></div>
  )
}

export function Settings() {
  const { folder } = useUpdates()
  return (
    <div className="settings">
      <Top title="Settings" />
      <Key />
      {onPhone ? <LaptopLink /> : <PhoneLink />}
      <Themes />
      <Themes songs />
      <Redo />
      <DoorSettings />
      {onPhone && <Lock />}
      <section className="panel"><h2>Where files are kept</h2><div className="setting"><span><small>{folder}</small></span>
        {!onPhone && <button className="pill" onClick={() => void native.chooseFolder().then(readInfo, (e: Error) => say(e.message))}>Change folder</button>}</div><Restore /></section>
      <Updates />
    </div>
  )
}
