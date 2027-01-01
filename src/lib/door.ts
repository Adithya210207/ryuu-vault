/**
 * The lock on the whole app: the phone's fingerprint, a password of Ryuu's own, or both, where either one opens it.
 * It keeps people out of the app, not out of the files, which other apps can still reach. Saving, sorting, music and
 * the laptop link go on while it is shut.
 */
import { useSyncExternalStore } from 'react'
import { db } from './db'
import { native, onPhone } from './native'

type Saved = { finger?: boolean; salt?: string; hash?: string; misses?: number; until?: number }
export type Door = { ready: boolean; finger: boolean; password: boolean; shut: boolean; /** After wrong passwords: when the next try counts. */ until: number }

let saved: Saved = {}
let door: Door = { ready: false, finger: false, password: false, shut: false, until: 0 }
const listeners = new Set<() => void>()
function show(more: Partial<Door> = {}) {
  door = { ...door, finger: !!saved.finger, password: !!saved.hash, until: saved.until ?? 0, ...more }
  listeners.forEach((l) => l())
}
const keep = async (next: Saved) => { saved = next; show(); await db.put('misc', 'door', next) }
export const getDoor = () => door
export const useDoor = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, getDoor)
const locked = () => !!saved.finger || !!saved.hash

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((n) => n.toString(16).padStart(2, '0')).join('')
/** Slow on purpose: whoever gets hold of it cannot try out many passwords. The password itself is never kept. */
async function scramble(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits'])
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 300_000 }, key, 256))
}

/** True when it is right. After five wrong ones each further try has to wait, longer every time. */
async function check(password: string): Promise<boolean> {
  if (!saved.hash || !saved.salt || Date.now() < (saved.until ?? 0)) return false
  if (await scramble(password, saved.salt) === saved.hash) {
    if (saved.misses) await keep({ ...saved, misses: 0, until: 0 })
    return true
  }
  const misses = (saved.misses ?? 0) + 1
  await keep({ ...saved, misses, until: misses < 5 ? 0 : Date.now() + Math.min(30 * 60_000, 30_000 * 2 ** (misses - 5)) })
  return false
}

/** Fingerprint or face, with the phone's own PIN, pattern or password behind it. */
const owner = async (title: string) => (await native.unlock({ title }).catch(() => ({ ok: false }))).ok

export async function openWithPassword(password: string) { const ok = await check(password); if (ok) show({ shut: false }); return ok }
/** Also the way in when the password is forgotten: it proves that the phone is in its owner's hands. */
export async function openWithFinger() { const ok = await owner('Open Ryuu Vault'); if (ok) show({ shut: false }); return ok }

export async function setFinger(on: boolean) { if (await owner(on ? 'Lock Ryuu Vault' : 'Stop locking Ryuu Vault')) { await keep({ ...saved, finger: on }); await hidePreview() } }
export async function setPassword(password: string) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)))
  await keep({ ...saved, salt, hash: await scramble(password, salt), misses: 0, until: 0 })
  await hidePreview()
}
/** Needs the password once more, so that nobody can take the lock off an app that was left open. */
export async function removePassword(password: string): Promise<boolean> {
  if (!await check(password)) return false
  await keep({ finger: saved.finger })
  await hidePreview()
  return true
}
export const shutDoor = () => { if (locked()) show({ shut: true }) }
/** The list of recent apps shows no picture of a locked app. */
const hidePreview = async () => { if (onPhone) await native.hidePreview({ on: locked() }).catch(() => undefined) }

export async function startDoor() {
  saved = (await db.get<Saved>('misc', 'door')) ?? {}
  show({ ready: true, shut: locked() })
  void hidePreview()
  let hidden = 0
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hidden = Date.now()
    // A short look at another app does not shut it.
    else if (hidden && Date.now() - hidden > 60_000) shutDoor()
  })
}
