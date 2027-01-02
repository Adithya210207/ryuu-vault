/**
 * The one place where the phone and the desktop differ. Android answers these calls in Java
 * (RyuuPlugin), Windows in Electron (electron/native.cjs). Everything else in the app is shared.
 * Paths are relative to the library folder, with forward slashes, or LINKED plus the full address of a file
 * the user keeps elsewhere. Linked files can be read, opened and shared, but never changed or removed.
 */
import { App } from '@capacitor/app'
import { Clipboard } from '@capacitor/clipboard'
import { Capacitor, registerPlugin } from '@capacitor/core'
import type { PlayState } from './player'

/**
 * A finished download waiting to be placed, or a file of the user's own. `linked` is where an own file already is;
 * only a file that has no place of its own on this device (one from the cloud, say) is fetched into `temp` instead.
 */
export type Loose = { temp: string; linked?: string; name: string; mime: string; size: number; hash: string }
/** A question from the user's laptop, answered with `answer`. */
export type Ask = { id: string; what: 'index' | 'cards' | 'library' | 'file'; ids?: string[]; n?: number }
export type Shared = { text?: string; files?: Loose[]; ask?: Ask }
export type Frame = { at: number; data: string }

export type Native = {
  /** Runs yt-dlp and returns what it printed. */
  ask(o: { args: string[] }): Promise<{ out: string }>
  /** Runs yt-dlp into an empty temporary folder and returns the files it left there. */
  download(o: { job: string; args: string[] }): Promise<{ files: Loose[] }>
  /** Plain download of a direct file link. */
  fetchFile(o: { job: string; url: string; name: string }): Promise<{ files: Loose[] }>
  fetchText(o: { url: string }): Promise<{ text: string }>
  /** Opens a public Spotify list where nobody sees it, and runs `script` in it until that gives a text. */
  readPage(o: { url: string; script: string }): Promise<{ text: string }>
  cancel(o: { job: string }): Promise<void>

  place(o: { temp: string; path: string }): Promise<void>
  /** `from` may be a linked file, when the user asks to have it in the library. */
  move(o: { from: string; to: string }): Promise<void>
  remove(o: { path: string }): Promise<void>
  discard(o: { temp: string }): Promise<void>
  /** Which of these library paths no longer exist. */
  missing(o: { paths: string[] }): Promise<{ paths: string[] }>

  /** Small speech-quality mp3 of one stretch, as base64. Empty when the file has no sound. */
  sound(o: { path: string; from: number; seconds: number }): Promise<{ data: string }>
  /** Still pictures spread over a video, as base64 jpeg. */
  frames(o: { path: string; at: number[]; width: number }): Promise<{ frames: Frame[] }>
  /** A photo or small document as base64, photos scaled down to `width`. */
  read(o: { path: string; width?: number }): Promise<{ data: string }>
  /** Small jpeg preview from a web address, as base64. */
  picture(o: { url: string }): Promise<{ data: string }>
  /** Length in seconds, 0 when it has none. */
  length(o: { path: string }): Promise<{ seconds: number }>

  pick(): Promise<{ files: Loose[] }>
  /** `name` is only needed for a file on the phone, which has to be fetched for another program. */
  open(o: { path: string; name?: string }): Promise<void>
  share(o: { paths: string[] }): Promise<void>
  /** Address the page can use to show or play a library file. */
  address(o: { path: string }): Promise<{ url: string }>
  /** Phone only: a wide video in full screen lies on its side, anything else stands. */
  turn?(o: { wide: boolean }): Promise<void>
  /** Windows only: keeps the screen full when the next file is called with the touchpad. */
  fill?(): Promise<unknown>

  /** The key is kept encrypted on the native side and never handed back to the page. */
  keySaved(): Promise<{ saved: boolean }>
  keySet(o: { value: string }): Promise<void>
  /** Sends one request to Gemini with the saved key. Status 0 means no connection. */
  /** `seconds` is how long to wait for the answer. */
  gemini(o: { body: string; seconds?: number }): Promise<{ status: number; text: string }>

  /** Fetches the newest yt-dlp when there is one. */
  updateEngine(): Promise<{ version: string }>
  installUpdate(o: { url: string; sha256: string; name: string }): Promise<void>
  info(): Promise<{ version: string; portable: boolean; folder: string }>
  /** Windows only: choose where the library lives. */
  chooseFolder(): Promise<{ folder: string }>
  /** Links and files shared from other apps since the last time this was asked. */
  take(): Promise<{ shared: Shared[] }>
  /** Android: the page that works while the app is closed has nothing left to do. */
  finished(): Promise<void>
  /** Android: go on with waiting files at this time, also when the app is closed. 0 forgets it. */
  wakeAt(o: { at: number }): Promise<void>
  /** Android: keep working while another app is in front. */
  busy(o: { text: string }): Promise<void>

  /** Android: whether this phone has a fingerprint, face or screen lock to ask for. */
  lockReady(): Promise<{ ready: boolean }>
  unlock(o: { title: string }): Promise<{ ok: boolean }>
  /** Android: no picture of the app in the list of recent apps. */
  hidePreview(o: { on: boolean }): Promise<void>

  // ---- playing songs, on the phone: Android's own player, which goes on with the screen off
  playSongs(o: { songs: { id: string; path: string; title: string; artist: string }[]; index: number; shuffle: boolean; loop: string }): Promise<unknown>
  playAct(o: { what: string; value?: unknown }): Promise<unknown>
  playState(): Promise<PlayState>
  playMoved(o: { id: string; path: string; title: string; artist: string }): Promise<unknown>
  playDropped(o: { id: string }): Promise<unknown>
  /** The picture for the lock screen, as base64 jpeg. */
  playPicture(o: { id: string; data: string }): Promise<void>

  // ---- the Wi-Fi link, on the phone: lets a connected laptop look at this library
  hostInfo(): Promise<{ on: boolean; address: string; laptops: { id: string; name: string }[] }>
  hostOn(o: { on: boolean }): Promise<void>
  /** The secret from the laptop's QR code: lets that laptop ask to connect, for a few minutes. */
  hostScan(o: { secret: string }): Promise<void>
  hostRemove(o: { id: string }): Promise<void>
  answer(o: { id: string; body: string }): Promise<void>
  /** Tells a connected laptop, when it asks next, that the library is different. */
  changed(): Promise<void>

  // ---- the same link, on the laptop
  /** The connected phone's name. */
  linked(): Promise<{ phone?: string }>
  /** What to show as a QR code. */
  linkOffer(): Promise<{ text: string; until: number }>
  /** Looks once for the phone that scanned it. */
  linkSeek(): Promise<{ phone?: string; over?: boolean }>
  /** The user's answer to that phone. */
  linkAccept(o: { yes: boolean }): Promise<void>
  unlink(): Promise<void>
  phoneHello(): Promise<{ near: boolean; stamp?: number; problem?: string }>
  phoneAsk(o: { what: 'index' | 'cards' | 'library'; ids?: string[] }): Promise<{ body: string }>
  /** Where the phone's backup is kept on this PC, and the free space there. */
  backupInfo(): Promise<{ folder: string; free: number }>
  backupChoose(): Promise<{ folder: string }>
  backupShow(): Promise<void>
  /** Makes sure one file of the phone is in the backup at `to`: renamed from `old` when it is there, fetched otherwise. */
  backupFile(o: { from: string; to: string; old?: string; size: number }): Promise<void>
  /** What Ryuu knows about the files, next to them. */
  backupLibrary(o: { data: string }): Promise<void>

  addListener(event: 'progress', got: (e: { job: string; percent: number }) => void): unknown
  /** Something new can be taken. */
  addListener(event: 'shared', got: () => void): unknown
  addListener(event: 'player', got: (e: PlayState & { problem?: string }) => void): unknown
  /** The time given to wakeAt has come. */
  addListener(event: 'wake', got: () => void): unknown
}

declare global {
  interface Window {
    ryuuDesktop?: Native
    ryuuHeadless?: { call(id: string, name: string, options: string): void }
    ryuuAnswer?: (id: string, good: boolean, value: unknown) => void
    ryuuEvent?: (name: string, data: unknown) => void
  }
}

/** Android's closed-app page has no Capacitor around it, so it talks to the same Java code directly. */
function backgroundNative(): Native {
  const waiting = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  const events = new Map<string, (data: unknown) => void>()
  let next = 0
  window.ryuuAnswer = (id, good, value) => {
    const one = waiting.get(id)
    waiting.delete(id)
    if (good) one?.resolve(value); else one?.reject(new Error(String(value)))
  }
  window.ryuuEvent = (name, data) => events.get(name)?.(data)
  const call = (name: string) => (options: object = {}) => new Promise((resolve, reject) => {
    const id = String(next++)
    waiting.set(id, { resolve, reject })
    window.ryuuHeadless!.call(id, name, JSON.stringify(options))
  })
  return new Proxy({} as Native, { get: (_t, name) => (name === 'addListener' ? (event: string, got: (data: unknown) => void) => { events.set(event, got) } : call(String(name))) })
}

export const onPhone = Capacitor.isNativePlatform()
/** True in the page that saves shared files while the app itself is closed. */
export const inBackground = !!globalThis.window?.ryuuHeadless
export const native: Native = inBackground ? backgroundNative() : globalThis.window?.ryuuDesktop ?? registerPlugin<Native>('Ryuu')

export async function readClipboard(): Promise<string> {
  return onPhone ? (await Clipboard.read()).value : navigator.clipboard.readText()
}
export async function writeClipboard(text: string) {
  if (onPhone) await Clipboard.write({ string: text })
  else await navigator.clipboard.writeText(text)
}

export const leave = () => { if (onPhone) void App.minimizeApp() }
/** Something that the back button ends first, such as choosing files. */
let before: (() => void) | undefined
export const backFirst = (work?: () => void) => { before = work }
/** Android back button: leave full screen, go back a screen, or leave the app from the first one. */
export function onBackButton() {
  if (onPhone) void App.addListener('backButton', () => { if (document.fullscreenElement) void document.exitFullscreen(); else if (before) before(); else if (location.hash.length > 2) history.back(); else void App.minimizeApp() })
}
