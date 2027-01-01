import { useEffect, useRef, useState } from 'react'
import { native } from '../lib/native'
import { acceptPhone, moveBackup, setBackup, syncPhone, unlinkPhone } from '../lib/phone'
import { say, useStore } from '../lib/store'
import { Confirm, count } from './bits'
import { Icon } from './Icon'

const CODE = /^ryuu-vault:([\w-]{32,64})$/

/** The camera, only until a Ryuu Vault code is seen. Pictures never leave this screen. */
function Scanner({ onCode, onClose }: { onCode: (secret: string) => void; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    box.current?.showModal()
    let live = true
    let stream: MediaStream | undefined
    void (async () => {
      try {
        const [{ default: read }, camera] = await Promise.all([import('jsqr'), navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } })])
        stream = camera
        if (!live) return stream.getTracks().forEach((t) => t.stop())
        video.current!.srcObject = stream
        await video.current!.play()
        const canvas = document.createElement('canvas')
        const pen = canvas.getContext('2d', { willReadFrequently: true })!
        while (live) {
          const { videoWidth: w, videoHeight: h } = video.current!
          if (w) {
            const scale = Math.min(1, 800 / Math.max(w, h))
            canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale)
            pen.drawImage(video.current!, 0, 0, canvas.width, canvas.height)
            const found = read(pen.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })
            const secret = found && CODE.exec(found.data)?.[1]
            if (secret) { onCode(secret); return }
            if (found) setProblem('That is another code. Scan the one in Ryuu Vault on your laptop.')
          }
          await new Promise((r) => setTimeout(r, 120))
        }
      } catch { if (live) setProblem('Ryuu cannot use the camera. Allow it in your phone’s settings for Ryuu Vault, then try again.') }
    })()
    return () => { live = false; stream?.getTracks().forEach((t) => t.stop()) }
  }, [])
  return (
    <dialog ref={box} onClose={onClose}><div className="dialog"><h2>Scan the code on your laptop</h2>
      <video ref={video} className="scanner" playsInline muted />
      {problem && <p role="alert">{problem}</p>}
      <div className="row end"><button className="pill" onClick={onClose}>Cancel</button></div></div></dialog>
  )
}

/** On the phone: let a laptop look at this library. */
export function LaptopLink() {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof native.hostInfo>>>()
  const [step, setStep] = useState<'scan' | 'wait'>()
  const [problem, setProblem] = useState('')
  const [removing, setRemoving] = useState<{ id: string; name: string }>()
  const read = () => native.hostInfo().then(setInfo)
  useEffect(() => { void read() }, [])
  useEffect(() => {
    if (step !== 'wait') return
    // One more name in the list means that the laptop has accepted.
    const before = info?.laptops.length ?? 0
    const until = Date.now() + 2 * 60_000
    const timer = setInterval(() => void native.hostInfo().then((now) => {
      setInfo(now)
      if (now.laptops.length > before) { setStep(undefined); say(`${now.laptops.at(-1)!.name} is connected`) }
      else if (Date.now() > until) { setStep(undefined); setProblem('The laptop did not accept. Check that both are on the same Wi-Fi, then scan a new code.') }
    }), 1500)
    return () => clearInterval(timer)
  }, [step])
  if (!info) return null
  const turn = async (on: boolean) => {
    setProblem(''); setStep(undefined)
    try { await native.hostOn({ on }); return true } catch (e) { setProblem((e as Error).message); return false } finally { void read() }
  }
  return (
    <section className="panel"><h2>Laptop link</h2>
      <label className="setting"><span><b>Show this library on my laptop</b><small>Over your own Wi-Fi. Files stay on this phone and play on the laptop when you open them there. Nothing from the laptop comes here.</small></span><input type="checkbox" role="switch" checked={info.on} onChange={(e) => void turn(e.target.checked)} /></label>
      {info.laptops.length > 0 && <ul className="theme-list">{info.laptops.map((l) => <li key={l.id}><span>{l.name}</span><button className="pill" onClick={() => setRemoving(l)}>Remove</button></li>)}</ul>}
      {problem && <p className="bad" role="alert">{problem}</p>}
      {step === 'wait' ? <div className="code" role="status"><b>Now accept on your laptop</b><p>It shows this phone’s name in a moment.</p></div>
        : <button className="pill solid" onClick={() => void (info.on ? Promise.resolve(true) : turn(true)).then((on) => { if (on) { setProblem(''); setStep('scan') } })}>Connect a laptop</button>}
      {step === 'scan' && <Scanner onClose={() => setStep((s) => (s === 'scan' ? undefined : s))} onCode={(secret) => void native.hostScan({ secret }).then(() => setStep('wait'), (e: Error) => { setStep(undefined); setProblem(e.message) })} />}
      {removing && <Confirm title={`Remove ${removing.name}?`} text="It can no longer open files from this phone. You can connect it again by scanning a new code." yes="Remove" onYes={() => void native.hostRemove({ id: removing.id }).then(read)} onClose={() => setRemoving(undefined)} />}
    </section>
  )
}

/** The code as one drawn shape: dark on white, which every camera reads. */
function Qr({ text }: { text: string }) {
  const [shape, setShape] = useState<{ size: number; path: string }>()
  useEffect(() => void import('qrcode-generator').then(({ default: make }) => {
    const qr = make(0, 'M')
    qr.addData(text)
    qr.make()
    const size = qr.getModuleCount()
    let path = ''
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (qr.isDark(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`
    setShape({ size: size + 8, path })
  }), [text])
  return shape ? <svg className="qr" viewBox={`0 0 ${shape.size} ${shape.size}`} role="img" aria-label="QR code for your phone" shapeRendering="crispEdges"><rect width="100%" height="100%" fill="#fff" /><path d={shape.path} fill="#000" /></svg> : <div className="qr" />
}

/** On the laptop: a real copy of everything on the phone. Off until the user wants it, because it takes the same room again. */
function BackupSwitch() {
  const { backup } = useStore()
  const [folder, setFolder] = useState('')
  const read = () => void native.backupInfo().then((i) => setFolder(i.folder))
  useEffect(() => { if (backup) read() }, [!!backup])
  return (
    <>
      <label className="setting"><span><b>Back up my phone on this PC</b><small>Copies every file in your phone’s Ryuu to this PC whenever both are connected, with its theme, summary and albums. Files you delete on the phone stay in the backup.</small></span><input type="checkbox" role="switch" checked={!!backup} onChange={(e) => void setBackup(e.target.checked)} /></label>
      {backup && <div className="notice"><p role="status">{backup.problem ?? (backup.left ? `${count(backup.left, 'file')} still to copy` : 'Everything is backed up')}<br /><small className="count">{folder}</small></p>
        <div className="row"><button className="pill" onClick={() => void native.backupShow()}><Icon name="folder" />Open</button><button className="pill" onClick={() => void moveBackup().then(read, (e: Error) => say(e.message))}>Change folder</button></div></div>}
    </>
  )
}

/** On the laptop: the phone whose files are shown here. */
export function PhoneLink() {
  const { link, phone } = useStore()
  const [offer, setOffer] = useState<string>()
  const [found, setFound] = useState<string>()
  const answered = useRef(false)
  const [problem, setProblem] = useState('')
  const [asking, setAsking] = useState(false)
  useEffect(() => {
    if (!offer || found) return
    let live = true
    void (async () => {
      while (live) {
        const got = await native.linkSeek().catch(() => ({}) as { phone?: string; over?: boolean })
        if (!live) return
        if (got.phone) return setFound(got.phone)
        if (got.over) { setOffer(undefined); setProblem('The code is too old. Show a new one.'); return }
        await new Promise((r) => setTimeout(r, 700))
      }
    })()
    return () => { live = false }
  }, [offer, found])
  const show = () => { answered.current = false; setProblem(''); setFound(undefined); void native.linkOffer().then((o) => setOffer(o.text), (e: Error) => setProblem(e.message)) }
  const answer = (yes: boolean) => { answered.current = true; setFound(undefined); setOffer(undefined); void acceptPhone(yes).catch((e: Error) => setProblem(e.message)) }
  return (
    <section className="panel"><h2>Your phone</h2>
      {link ? <>
        <div className="setting"><span><b>{link.name}</b><small>{link.near ? 'Connected' : 'Not reachable right now'} · {count(phone.length, 'file')}</small></span><button className="pill" onClick={() => void syncPhone()}>Check now</button><button className="pill" onClick={() => setAsking(true)}>Disconnect</button></div>
        {!link.near && link.problem && <p className="hint">{link.problem}</p>}
        <BackupSwitch />
      </> : offer ? <div className="code"><Qr text={offer} /><div><b>Scan this with your phone</b>
        <p>In Ryuu Vault on the phone, open Settings and tap Connect a laptop. Both have to be on the same Wi-Fi.</p><button className="pill" onClick={() => answer(false)}>Cancel</button></div></div>
        : <><p className="hint">See your phone’s files here. Only their titles and pictures are kept on this laptop; a file comes over when you open it, and nothing from here goes to the phone.</p><button className="pill solid" onClick={show}>Show QR code</button></>}
      {problem && <p className="bad" role="alert">{problem}</p>}
      {found && <Confirm calm title={`Connect ${found}?`} text="This phone scanned your code. Its files will show in this library." no="Decline" yes="Accept" onYes={() => answer(true)} onClose={() => { if (!answered.current) answer(false) }} />}
      {asking && link && <Confirm title={`Disconnect ${link.name}?`} text="Its files leave this laptop’s library. Nothing on the phone changes." yes="Disconnect" onYes={() => void unlinkPhone()} onClose={() => setAsking(false)} />}
    </section>
  )
}
