/** New versions of Ryuu come from its GitHub releases; yt-dlp is renewed separately. */
import { useSyncExternalStore } from 'react'
import { db } from './db'
import { replaceEngine } from './engine'
import { native, onPhone } from './native'

const RELEASES = 'https://api.github.com/repos/Adithya210207/ryuu-vault/releases/latest'
/** The same facts about the newest version, kept in the project itself. GitHub answers only 60 questions an hour per connection, but this file always. */
const COPY = 'https://raw.githubusercontent.com/Adithya210207/ryuu-vault/main/latest.json'
const DAY = 24 * 60 * 60 * 1000

type Asset = { name: string; browser_download_url: string; digest?: string | null }
export type Update = { version: string; news: string; url: string; sha256: string; name: string }
type State = { version: string; portable: boolean; folder: string; engine: string; update?: Update; checked?: string; working?: 'check' | 'install' | 'engine'; percent?: number }

let state: State = { version: '', portable: false, folder: '', engine: '' }
const listeners = new Set<() => void>()
const set = (more: Partial<State>) => { state = { ...state, ...more }; listeners.forEach((l) => l()) }
export const useUpdates = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => state)

export function newer(a: string, b: string) {
  const [x, y] = [a, b].map((v) => v.replace(/^v/, '').split(/[.-]/).map((n) => Number(n) || 0))
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

/** Picks the file for this device. GitHub publishes a SHA-256 for every file, which is checked before installing. */
export function readRelease(release: { tag_name: string; body?: string | null; assets: Asset[] }, current: string, kind: 'apk' | 'setup' | 'portable'): Update | undefined {
  if (!newer(release.tag_name, current)) return undefined
  const asset = release.assets.find((a) => (kind === 'apk' ? /\.apk$/i : kind === 'setup' ? /setup.*\.exe$/i : /portable.*\.exe$/i).test(a.name))
  const sha256 = /^sha256:([\da-f]{64})$/i.exec(asset?.digest ?? '')?.[1]
  return asset && sha256 ? { version: release.tag_name.replace(/^v/, ''), news: release.body ?? '', url: asset.browser_download_url, sha256, name: asset.name } : undefined
}

export async function checkForUpdate() {
  set({ working: 'check', checked: undefined })
  try {
    let res = await fetch(RELEASES, { headers: { Accept: 'application/vnd.github+json' } })
    if (res.status === 404) { set({ checked: 'No versions have been published yet.' }); return }
    if (!res.ok) {
      const back = Number(res.headers.get('x-ratelimit-reset')) * 1000
      res = await fetch(COPY, { cache: 'no-store' }).catch(() => res)
      if (!res.ok) { set({ checked: back > Date.now() ? `GitHub allows only a few checks an hour on one connection. Try again after ${new Date(back).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, or use mobile data.` : 'GitHub is not answering right now. Try again later.' }); return }
    }
    const update = readRelease(await res.json(), state.version, onPhone ? 'apk' : state.portable ? 'portable' : 'setup')
    set({ update, checked: update ? undefined : 'You have the newest version.' })
  } catch { set({ checked: 'No connection to GitHub. Check your internet and try again.' }) } finally { set({ working: undefined }) }
}

export async function installUpdate() {
  if (!state.update) return
  set({ working: 'install', percent: 0, checked: undefined })
  const { url, sha256, name } = state.update
  try { await native.installUpdate({ url, sha256, name }) } catch (e) { set({ checked: (e as Error).message }) } finally { set({ working: undefined, percent: undefined }) }
}

export async function renewEngine() {
  set({ working: 'engine' })
  try {
    const version = await replaceEngine()
    const short = version.replace(/^yt-dlp\s*/, '')
    set({ engine: short })
    await db.put('misc', 'engine', { version: short, at: Date.now() })
  } catch { /* the version it already has keeps working */ } finally { set({ working: undefined }) }
}

export const readInfo = async () => set(await native.info())

export async function startUpdates() {
  await readInfo()
  native.addListener('progress', ({ job, percent }) => { if (job === 'update') set({ percent }) })
  const last = await db.get<{ version: string; at: number }>('misc', 'engine')
  set({ engine: last?.version ?? '' })
  if (!last || Date.now() - last.at > DAY) await renewEngine()
  await checkForUpdate()
  set({ checked: undefined })
}
