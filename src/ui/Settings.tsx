import { useState } from 'react'
import { checkKey, CHOICES } from '../lib/gemini'
import { native, onPhone } from '../lib/native'
import { addTheme, removeTheme, renameTheme, saveKey, say, setModel, sortAll, useStore } from '../lib/store'
import { checkForUpdate, installUpdate, readInfo, renewEngine, useUpdates } from '../lib/updates'
import { Confirm, count, Moves, Top } from './bits'
import { Icon } from './Icon'
import { LaptopLink, PhoneLink } from './Link'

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
      <label className="setting stack"><span><b>Model</b><small>{model ? `${CHOICES.find((c) => c.id === model)?.about}. Only this one is used; when its free limit is used up, files wait until it is back.` : 'Uses Gemini Helium, and Gemini 3.5 Flash-Lite when Helium’s free limit is used up.'}</small></span>
        <select value={model} onChange={(e) => { setSaid(''); void setModel(e.target.value) }}><option value="">Auto (recommended)</option>{CHOICES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    </section>
  )
}

function Themes() {
  const { themes, items } = useStore()
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<{ old: string; text: string }>()
  const [removing, setRemoving] = useState<string>()
  const [problem, setProblem] = useState('')
  const total = (theme: string) => items.filter((i) => i.theme === theme).length
  return (
    <section className="panel"><h2>Themes</h2>
      <p className="hint">Gemini sorts files into these. When you create one, files you already saved that fit are moved into it.</p>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void addTheme(name).then((p) => { setProblem(p ?? ''); if (!p) setName('') }) }}>
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="New theme" aria-label="New theme" maxLength={40} /><button className="pill solid" disabled={!name.trim()}>Create</button>
      </form>
      {problem && <p className="bad" role="alert">{problem}</p>}
      <Moves />
      <ul className="theme-list">{themes.map((t) => <li key={t}>
        {editing?.old === t ? <form className="row" onSubmit={(e) => { e.preventDefault(); void renameTheme(t, editing.text).then((p) => { setProblem(p ?? ''); if (!p) setEditing(undefined) }) }}>
          <input className="field" value={editing.text} onChange={(e) => setEditing({ old: t, text: e.target.value })} aria-label={`New name for ${t}`} maxLength={40} autoFocus /><button className="pill solid">Rename</button><button type="button" className="pill" onClick={() => setEditing(undefined)}>Cancel</button></form>
          : <><span>{t}</span><span className="count">{total(t)}</span>{t !== 'Other' && <><button className="icon-btn" aria-label={`Rename ${t}`} onClick={() => setEditing({ old: t, text: t })}><Icon name="edit" size={16} /></button><button className="icon-btn" aria-label={`Remove ${t}`} onClick={() => setRemoving(t)}><Icon name="trash" size={16} /></button></>}</>}
      </li>)}</ul>
      {removing && <Confirm title={`Remove ${removing}?`} text={total(removing) ? `${count(total(removing), 'file')} will move to Other. No file is deleted.` : 'No files are in this theme.'} yes="Remove theme" onYes={() => void removeTheme(removing)} onClose={() => setRemoving(undefined)} />}
    </section>
  )
}

function Updates() {
  const u = useUpdates()
  return (
    <section className="panel"><h2>Updates</h2>
      <div className="setting"><span><b>Ryuu Downloader &amp; Organizer</b><small>Version {u.version}</small></span><button className="pill" disabled={!!u.working} onClick={() => void checkForUpdate()}>Check for updates</button></div>
      {u.checked && <p className="hint" role="status">{u.checked}</p>}
      {u.update && <div className="notice"><div><b>Version {u.update.version} is ready</b>{u.update.news && <p className="news">{u.update.news}</p>}</div>
        <button className="pill solid" disabled={!!u.working} onClick={() => void installUpdate()}>{u.working === 'install' ? `Downloading ${u.percent ?? 0}%` : 'Update'}</button></div>}
      <div className="setting"><span><b>Downloader</b><small>yt-dlp {u.engine || 'included version'}. Renewed by itself once a day; try this if links stop working.</small></span><button className="pill" disabled={!!u.working} onClick={() => void renewEngine()}>{u.working === 'engine' ? 'Updating…' : 'Update now'}</button></div>
    </section>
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
      <section className="panel"><h2>Where files are kept</h2><div className="setting"><span><small>{folder}</small></span>
        {!onPhone && <button className="pill" onClick={() => void native.chooseFolder().then(readInfo, (e: Error) => say(e.message))}>Change folder</button>}</div></section>
      <Updates />
    </div>
  )
}
