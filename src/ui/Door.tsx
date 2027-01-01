import { useEffect, useState } from 'react'
import { getDoor, openWithFinger, openWithPassword, removePassword, setFinger, setPassword, shutDoor, useDoor } from '../lib/door'
import { backFirst, leave, native, onPhone } from '../lib/native'
import { say } from '../lib/store'
import { clock } from './bits'
import { Icon } from './Icon'

const wrong = () => (getDoor().until > Date.now() ? `Too many wrong tries. Try again after ${clock(getDoor().until)}.` : 'That is not the password.')

/** All there is to see while Ryuu is locked. */
export function LockScreen() {
  const { finger, password } = useDoor()
  const [text, setText] = useState('')
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    // Back leaves the app instead of turning pages behind the lock.
    backFirst(leave)
    if (finger) void openWithFinger()
    return () => backFirst()
  }, [])
  const submit = async () => {
    setBusy(true); setSaid('')
    if (!await openWithPassword(text)) { setSaid(wrong()); setText('') }
    setBusy(false)
  }
  return (
    <main className="door">
      <img src="./icon.png" alt="" /><h1>Ryuu Vault</h1><p className="hint">Locked</p>
      {finger && <button className="pill solid big" onClick={() => void openWithFinger()}><Icon name="lock" />Unlock with fingerprint</button>}
      {password && <form onSubmit={(e) => { e.preventDefault(); if (text) void submit() }}>
        <input className="field" type="password" value={text} onChange={(e) => setText(e.target.value)} placeholder="Password" aria-label="Password" autoComplete="current-password" autoFocus={!finger} />
        <button className={finger ? 'pill' : 'pill solid'} disabled={!text || busy}>{busy ? 'Checking…' : 'Open'}</button></form>}
      <p className="bad" role="alert">{said}</p>
      {password && !finger && onPhone && <button className="link" onClick={() => void openWithFinger()}>Forgot it? Use this phone’s own lock</button>}
    </main>
  )
}

/** In Settings: how Ryuu is opened. */
export function DoorSettings() {
  const { finger, password } = useDoor()
  const [ready, setReady] = useState(true)
  const [step, setStep] = useState<'new' | 'off'>()
  const [first, setFirst] = useState('')
  const [second, setSecond] = useState('')
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (onPhone) void native.lockReady().then((r) => setReady(r.ready), () => setReady(false)) }, [])
  const close = () => { setStep(undefined); setFirst(''); setSecond(''); setSaid('') }
  const save = async () => {
    if (step === 'new' && first.length < 4) return setSaid('Use at least 4 letters or numbers.')
    if (step === 'new' && first !== second) return setSaid('The two are not the same.')
    setBusy(true)
    if (step === 'new') { await setPassword(first); say('Ryuu now asks for your password'); close() } else if (await removePassword(first)) { say('The password is off'); close() } else { setSaid(wrong()); setFirst('') }
    setBusy(false)
  }
  return (
    <section className="panel"><h2>App lock</h2>
      <p className="hint">Ryuu asks when it is opened, and again after a minute out of sight.{finger && password && ' Either one opens it.'} Saving and music go on while it is locked.</p>
      {onPhone && <label className="setting"><span><b>Fingerprint</b><small>{ready ? 'Or your face. Your phone’s own PIN, pattern or password also works.' : 'Set up a fingerprint or screen lock in your phone’s settings first.'}</small></span><input type="checkbox" role="switch" disabled={!ready && !finger} checked={finger} onChange={(e) => void setFinger(e.target.checked)} /></label>}
      <label className="setting"><span><b>Password</b><small>A password only for Ryuu, on this device.</small></span><input type="checkbox" role="switch" checked={password} onChange={() => { close(); setStep(password ? 'off' : 'new') }} /></label>
      {step && <form className="row" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <input className="field" type="password" value={first} onChange={(e) => setFirst(e.target.value)} placeholder={step === 'new' ? 'New password' : 'Your password'} aria-label={step === 'new' ? 'New password' : 'Your password'} autoComplete={step === 'new' ? 'new-password' : 'current-password'} autoFocus />
        {step === 'new' && <input className="field" type="password" value={second} onChange={(e) => setSecond(e.target.value)} placeholder="Once more" aria-label="New password once more" autoComplete="new-password" />}
        <button className="pill solid" disabled={busy || !first}>{step === 'new' ? 'Save' : 'Turn off'}</button><button type="button" className="pill" onClick={close}>Cancel</button></form>}
      {step === 'new' && <p className="hint">{onPhone ? 'If you forget it, this phone’s own lock opens Ryuu.' : 'Keep it somewhere safe: on this PC there is no other way in if you forget it. Your files stay in their folder either way.'}</p>}
      {said && <p className="bad" role="alert">{said}</p>}
      {(finger || password) && !step && <div className="row">{password && <button className="pill" onClick={() => setStep('new')}>Change password</button>}<button className="pill" onClick={shutDoor}><Icon name="lock" />Lock now</button></div>}
    </section>
  )
}
