// Windows' answers to the calls listed in src/lib/native.ts.
const { app, BrowserWindow, dialog, net, safeStorage, session, shell } = require('electron')
const { spawn, execFile } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { createReadStream, createWriteStream, existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, rmSync, statSync } = require('node:fs')
const fs = require('node:fs/promises')
const path = require('node:path')
const { Readable, Transform } = require('node:stream')
const { pipeline } = require('node:stream/promises')

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/interactions'
// The same browser name as on Android: some sites leave the details out of their desktop pages.
const AGENT = 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36'
const GB = 1024 ** 3
const LONGEST_LIST = 10 * 60 * 1000
const TYPES = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', mov: 'video/quicktime', avi: 'video/x-msvideo', '3gp': 'video/3gpp',
  m4a: 'audio/mp4', mp3: 'audio/mpeg', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', heic: 'image/heic', bmp: 'image/bmp',
  pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv',
}
const typeOf = (name) => TYPES[path.extname(name).slice(1).toLowerCase()] ?? 'application/octet-stream'

const home = app.getPath('userData')
const settingsFile = path.join(home, 'settings.json')
const jobs = path.join(app.getPath('temp'), 'ryuu-vault-jobs')
const shipped = app.isPackaged ? path.join(process.resourcesPath, 'bin') : path.join(__dirname, 'bin')
const engine = path.join(home, 'bin', 'yt-dlp.exe')
const ffmpegFile = path.join(shipped, 'ffmpeg.exe')

const settings = () => { try { return JSON.parse(readFileSync(settingsFile, 'utf8')) } catch { return {} } }
const keep = (more) => { mkdirSync(home, { recursive: true }); writeFileSync(settingsFile, JSON.stringify({ ...settings(), ...more })) }
const root = () => settings().folder ?? path.join(app.getPath('downloads'), 'Ryuu')

/** A path from the page, kept strictly inside one folder. */
function inside(folder, relative) {
  const full = path.resolve(folder, String(relative ?? ''))
  if (!relative || !full.startsWith(path.resolve(folder) + path.sep)) throw new Error('Path outside the folder')
  return full
}
const library = (relative) => inside(root(), relative)

// The user's own files stay where they are. Only files chosen in the file window are ever on this list,
// so the page cannot reach anything else on the computer.
const LINKED = 'linked:'
const linkedFile = path.join(home, 'linked.json')
let chosen
const own = () => (chosen ??= new Set((() => { try { return JSON.parse(readFileSync(linkedFile, 'utf8')) } catch { return [] } })()))
function link(file) {
  if (own().has(file)) return
  own().add(file)
  mkdirSync(home, { recursive: true })
  writeFileSync(linkedFile, JSON.stringify([...own()]))
}
/** The connected phone, kept encrypted like the key. */
const phone = require('./phone.cjs')({
  load: () => { try { return JSON.parse(safeStorage.decryptString(Buffer.from(settings().phone, 'base64'))) } catch { return undefined } },
  keep: (known) => keep({ phone: known && safeStorage.encryptString(JSON.stringify(known)).toString('base64') }),
})
const PHONE = /^phone:([\w-]{1,64})\/(\d{1,3})$/

/** A file to read: in the library, or one of the user's own. */
function readable(name) {
  if (!String(name).startsWith(LINKED)) return library(name)
  const file = name.slice(LINKED.length)
  if (!own().has(file)) throw new Error('Path outside the folder')
  return file
}

// Leftovers of work that was cut off. Newer ones may still be needed when Ryuu starts again.
try {
  for (const name of readdirSync(jobs)) if (Date.now() - statSync(path.join(jobs, name)).mtimeMs > 48 * 60 * 60 * 1000) rmSync(path.join(jobs, name), { recursive: true, force: true })
} catch { /* nothing left over */ }

let send = () => {}
const running = new Map()

function run(file, args, { job, onLine, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, env: { ...process.env, ...env } })
    if (job) running.set(job, { child, stopped: false })
    const out = []
    let err = ''
    child.stdout.on('data', (d) => { if (onLine) onLine(d.toString()); else out.push(d) })
    child.stderr.on('data', (d) => { err = (err + d).slice(-8000) })
    child.on('error', reject)
    child.on('close', (code) => {
      const stopped = job && running.get(job)?.stopped
      if (job) running.delete(job)
      if (stopped) reject(new Error('cancelled'))
      else if (code) reject(Object.assign(new Error(err.trim() || `Stopped with code ${code}`), { err }))
      else resolve({ out: Buffer.concat(out).toString('utf8'), err })
    })
  })
}

/** yt-dlp lives beside the settings, because it renews itself and the program folder may be read-only. */
function ytdlp(args, more) {
  if (!existsSync(engine)) { mkdirSync(path.dirname(engine), { recursive: true }); copyFileSync(path.join(shipped, 'yt-dlp.exe'), engine) }
  // YouTube needs a JavaScript engine; Ryuu's own program doubles as one.
  return run(engine, ['--ffmpeg-location', shipped, '--js-runtimes', `node:${process.execPath}`, '--encoding', 'utf-8', ...args], { ...more, env: { ELECTRON_RUN_AS_NODE: '1' } })
}
const ffmpeg = (args) => run(ffmpegFile, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args])

const hash = async (file) => { const sha = createHash('sha256'); await pipeline(createReadStream(file), sha); return sha.digest('hex') }
async function jobFolder() { const folder = path.join(jobs, randomUUID()); await fs.mkdir(folder, { recursive: true }); return folder }
async function describe(folder) {
  const names = (await fs.readdir(folder)).filter((n) => !/\.(part|ytdl)$/.test(n)).sort()
  if (!names.length) throw new Error('no media')
  return Promise.all(names.map(async (name) => {
    const file = path.join(folder, name)
    return { temp: `${path.basename(folder)}/${name}`, name, mime: typeOf(name), size: (await fs.stat(file)).size, hash: await hash(file) }
  }))
}

async function web(url) {
  if (!/^https?:\/\//i.test(url)) throw new Error('Unsupported URL')
  const res = await net.fetch(url, { headers: { 'User-Agent': AGENT } })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res
}
async function fetchTo(url, file, job, limit = 4 * GB) {
  const res = await web(url)
  const total = Number(res.headers.get('content-length'))
  const state = { stopped: false }
  if (job) running.set(job, state)
  let done = 0
  try {
    await pipeline(Readable.fromWeb(res.body), new Transform({ transform(chunk, _enc, next) {
      done += chunk.length
      if (job && total) progress(job, 100 * done / total)
      next(state.stopped ? new Error('cancelled') : done > limit ? new Error('File is too large') : null, chunk)
    } }), createWriteStream(file))
  } finally { if (job) running.delete(job) }
}

let last = 0
function progress(job, percent) {
  if (Date.now() - last < 250 && percent < 100) return
  last = Date.now()
  send('progress', { job, percent: Math.round(percent) })
}

/** Removes folders that became empty, but never the library itself. */
async function sweep(folder) {
  const top = path.resolve(root())
  while (folder.startsWith(top + path.sep)) {
    try { await fs.rmdir(folder) } catch { return }
    folder = path.dirname(folder)
  }
}
async function put(from, to) {
  await fs.mkdir(path.dirname(to), { recursive: true })
  if (existsSync(to)) throw new Error('A file with this name already exists')
  try { await fs.rename(from, to) } catch (e) {
    if (e.code !== 'EXDEV') throw e
    // Another drive: copied under a temporary name first, so a half-written file never looks finished.
    await fs.copyFile(from, `${to}.part`)
    await fs.rename(`${to}.part`, to)
    await fs.rm(from)
  }
}

async function withWork(ending, make) {
  const folder = await jobFolder()
  try { const file = path.join(folder, `out${ending}`); await make(file, folder); return existsSync(file) ? (await fs.readFile(file)).toString('base64') : '' } finally { await fs.rm(folder, { recursive: true, force: true }) }
}
/** What ffmpeg says about a file; it always ends with an error because no output is asked for. */
const about = async (file) => { try { await run(ffmpegFile, ['-hide_banner', '-i', file]); return '' } catch (e) { return e.err ?? '' } }
const scale = (width) => `scale='min(${Number(width)},iw)':-2`

const LIST = /^https:\/\/open\.spotify\.com\/(playlist|album)\/[A-Za-z\d]{10,40}$/
/** A public Spotify list in a window nobody sees, with nothing of Ryuu's in it. It is gone again once it was read. */
async function readPage({ url, script }) {
  if (!LIST.test(url)) throw new Error('Not allowed')
  const apart = session.fromPartition('list')
  apart.setPermissionRequestHandler((_wc, _permission, done) => done(false))
  apart.webRequest.onBeforeRequest((about, done) => done({ cancel: ['image', 'media', 'font'].includes(about.resourceType) }))
  const page = new BrowserWindow({ width: 1280, height: 2400, show: false, webPreferences: { session: apart, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  const { webContents: web } = page
  web.setAudioMuted(true)
  web.setUserAgent(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split('.')[0]}.0.0.0 Safari/537.36`)
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  web.on('will-navigate', (e) => e.preventDefault())
  let late
  const limit = new Promise((_, no) => {
    late = setTimeout(() => no(new Error('This list took too long.')), LONGEST_LIST)
    web.once('render-process-gone', () => no(new Error('The page stopped.')))
  })
  const look = async () => {
    await page.loadURL(url)
    while (!page.isDestroyed()) {
      const text = await web.executeJavaScript(script)
      if (typeof text === 'string') return { text }
      await new Promise((r) => setTimeout(r, 250))
    }
    throw new Error('This list was closed.')
  }
  const reading = look()
  reading.catch(() => undefined)
  try { return await Promise.race([reading, limit]) } finally { clearTimeout(late); if (!page.isDestroyed()) page.destroy() }
}

const calls = {
  ask: async ({ args }) => ({ out: (await ytdlp(args.map(String))).out }),
  async download({ job, args }) {
    const folder = await jobFolder()
    try {
      await ytdlp(['--paths', folder, '--newline', ...args.map(String)], { job, onLine: (line) => { const p = /\[download\]\s+([\d.]+)%/.exec(line); if (p) progress(job, Number(p[1])) } })
      return { files: await describe(folder) }
    } catch (e) { await fs.rm(folder, { recursive: true, force: true }); throw e }
  },
  async fetchFile({ job, url, name }) {
    const folder = await jobFolder()
    try { await fetchTo(url, inside(folder, name), job); return { files: await describe(folder) } } catch (e) { await fs.rm(folder, { recursive: true, force: true }); throw e }
  },
  fetchText: async ({ url }) => ({ text: await (await web(url)).text() }),
  readPage,
  async cancel({ job }) {
    const one = running.get(job)
    if (!one) return
    one.stopped = true
    // yt-dlp starts helpers of its own, which have to stop too.
    if (one.child) execFile('taskkill', ['/pid', String(one.child.pid), '/T', '/F'], () => {})
  },

  async place({ temp, path: to }) { const from = inside(jobs, temp); await put(from, library(to)); await fs.rm(path.dirname(from), { recursive: true, force: true }) },
  async move({ from, to }) { const old = readable(from); await put(old, library(to)); await sweep(path.dirname(old)) },
  async remove({ path: file }) { const full = library(file); await fs.rm(full, { force: true }); await sweep(path.dirname(full)) },
  discard: ({ temp }) => fs.rm(path.dirname(inside(jobs, temp)), { recursive: true, force: true }),
  missing: async ({ paths }) => ({ paths: paths.filter((p) => !existsSync(readable(p))) }),

  async sound({ path: file, from, seconds }) {
    const full = readable(file)
    if (!/Stream #.*Audio:/.test(await about(full))) return { data: '' }
    return { data: await withWork('.mp3', (out) => ffmpeg(['-ss', String(Number(from)), '-t', String(Number(seconds)), '-i', full, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', out])) }
  },
  async frames({ path: file, at, width }) {
    const full = readable(file)
    const frames = []
    for (const second of at) {
      const data = await withWork('.jpg', (out) => ffmpeg(['-ss', String(Number(second)), '-i', full, '-frames:v', '1', '-vf', scale(width), '-q:v', '4', out]))
      if (data) frames.push({ at: second, data })
    }
    return { frames }
  },
  async read({ path: file, width }) {
    const full = readable(file)
    if (width) return { data: await withWork('.jpg', (out) => ffmpeg(['-i', full, '-frames:v', '1', '-vf', scale(width), '-q:v', '4', out])) }
    if ((await fs.stat(full)).size > 40 * 1024 * 1024) throw new Error('File is too large')
    return { data: (await fs.readFile(full)).toString('base64') }
  },
  picture: async ({ url }) => ({ data: await withWork('.jpg', async (out, folder) => {
    const file = path.join(folder, 'in')
    await fetchTo(url, file, undefined, 30 * 1024 * 1024)
    await ffmpeg(['-i', file, '-frames:v', '1', '-vf', scale(480), '-q:v', '4', out])
  }) }),
  async length({ path: file }) {
    const time = /Duration: (\d+):(\d+):(\d+)/.exec(await about(readable(file)))
    return { seconds: time ? time[1] * 3600 + time[2] * 60 + Number(time[3]) : 0 }
  },

  async pick() {
    const { filePaths } = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'], filters: [{ name: 'All files', extensions: ['*'] }, { name: 'Photos, videos, songs and documents', extensions: Object.keys(TYPES) }] })
    const files = []
    for (const file of filePaths) {
      link(file)
      files.push({ temp: '', linked: LINKED + file, name: path.basename(file), mime: typeOf(file), size: (await fs.stat(file)).size, hash: await hash(file) })
    }
    return { files }
  },
  async open({ path: file, name }) {
    const away = PHONE.exec(file)
    let full = away ? undefined : readable(file)
    if (away) {
      // Another program needs a real file: a passing one, cleared away later, never part of the library.
      const res = await phone.ask('GET', `/file/${away[1]}/${away[2]}`)
      if (res.statusCode !== 200) { res.destroy(); throw new Error('This file is no longer on the phone.') }
      full = inside(await jobFolder(), path.basename(String(name ?? 'file')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'))
      await pipeline(res, createWriteStream(full))
    }
    // Only known media and documents are opened; anything else is shown in its folder, so a saved program is never started.
    if (typeOf(full) === 'application/octet-stream') return shell.showItemInFolder(full)
    const problem = await shell.openPath(full)
    if (problem) throw new Error('The file could not be opened.')
  },
  share: async ({ paths }) => shell.showItemInFolder(readable(paths[0])),
  address: async ({ path: file }) => { const away = PHONE.exec(file); if (away) return { url: `app://ryuu/phone/${away[1]}/${away[2]}` }; readable(file); return { url: `app://ryuu/library/${file.split('/').map(encodeURIComponent).join('/')}` } },

  keySaved: async () => ({ saved: !!settings().key }),
  async keySet({ value }) {
    if (value && !safeStorage.isEncryptionAvailable()) throw new Error('Windows cannot encrypt the key right now.')
    keep({ key: value ? safeStorage.encryptString(value.trim()).toString('base64') : undefined })
  },
  async gemini({ body, seconds = 150 }) {
    try {
      const key = safeStorage.decryptString(Buffer.from(settings().key ?? '', 'base64'))
      const res = await net.fetch(GEMINI, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20', 'x-goog-api-key': key }, body, signal: AbortSignal.timeout(Number(seconds) * 1000) })
      return { status: res.status, text: await res.text() }
    } catch (e) { return { status: e.name === 'TimeoutError' ? 504 : /decrypt/i.test(e.message) ? 401 : 0, text: '' } }
  },

  async updateEngine() {
    await ytdlp(['--version'])
    await run(engine, ['-U'])
    return { version: (await run(engine, ['--version'])).out.trim() }
  },
  async installUpdate({ url, sha256, name }) {
    if (!url.startsWith('https://github.com/') || !/^[\da-f]{64}$/i.test(sha256) || !/^[\w.-]+\.exe$/.test(name)) throw new Error('This update cannot be checked, so it was not installed.')
    const portable = !!process.env.PORTABLE_EXECUTABLE_FILE
    const folder = portable ? app.getPath('downloads') : await jobFolder()
    const file = path.join(folder, name)
    await fetchTo(url, file, 'update', GB)
    if ((await hash(file)) !== sha256.toLowerCase()) { await fs.rm(file, { force: true }); throw new Error('The update did not arrive intact, so it was not installed.') }
    if (portable) { shell.showItemInFolder(file); return }
    spawn(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref()
    app.quit()
  },
  info: async () => ({ version: app.getVersion(), portable: !!process.env.PORTABLE_EXECUTABLE_FILE, folder: root() }),
  async chooseFolder() {
    const { filePaths: [chosen] } = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title: 'Where should Ryuu keep your files?' })
    if (!chosen) return { folder: root() }
    const old = path.resolve(root())
    const next = path.basename(chosen).toLowerCase() === 'ryuu' ? path.resolve(chosen) : path.join(chosen, 'Ryuu')
    if (next === old) return { folder: old }
    if (next.startsWith(old + path.sep)) throw new Error('Choose a folder outside the current one.')
    if (existsSync(next) && (await fs.readdir(next)).length) throw new Error('That folder already has a Ryuu folder with files in it. Choose another one.')
    if (existsSync(old)) {
      // Everything is copied before anything is removed, so a full drive cannot lose files.
      await fs.cp(old, next, { recursive: true, errorOnExist: true, force: false })
      keep({ folder: next })
      await fs.rm(old, { recursive: true })
    } else { await fs.mkdir(next, { recursive: true }); keep({ folder: next }) }
    return { folder: next }
  },
  take: async () => ({ shared: [] }),
  finished: async () => {},
  busy: async () => {},
  ...phone.calls,
  // Ryuu looks at the time itself while it is open, and when it is opened.
  wakeAt: async () => {},
}

/** Library files for the page, in pieces when asked, so long videos can be skipped through. */
async function serve(relative, range) {
  const file = readable(relative)
  const { size } = await fs.stat(file)
  const headers = { 'Content-Type': typeOf(file), 'Accept-Ranges': 'bytes' }
  const asked = /^bytes=(\d*)-(\d*)$/.exec(range ?? '')
  if (!asked || (!asked[1] && !asked[2])) return new Response(Readable.toWeb(createReadStream(file)), { headers: { ...headers, 'Content-Length': String(size) } })
  const start = asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2]))
  const end = asked[1] && asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  return new Response(Readable.toWeb(createReadStream(file, { start, end })), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } })
}

/** The phone's backup is a folder of its own, never part of this PC's library. */
const backup = () => settings().backup ?? path.join(app.getPath('downloads'), 'Ryuu Backup')
Object.assign(calls, {
  async backupInfo() {
    await fs.mkdir(backup(), { recursive: true })
    const { bavail, bsize } = await fs.statfs(backup())
    return { folder: backup(), free: bavail * bsize }
  },
  async backupChoose() {
    const { filePaths: [chosen] } = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title: 'Where should the backup of your phone be kept?' })
    if (!chosen) return { folder: backup() }
    const next = path.basename(chosen).toLowerCase() === 'ryuu backup' ? path.resolve(chosen) : path.join(chosen, 'Ryuu Backup')
    if (`${next}${path.sep}`.startsWith(path.resolve(root()) + path.sep)) throw new Error('Choose a folder outside your Ryuu library.')
    // What is in the old place stays there; the new one is filled from the phone.
    keep({ backup: next })
    return { folder: next }
  },
  backupShow: async () => { await fs.mkdir(backup(), { recursive: true }); await shell.openPath(backup()) },
  async backupFile({ from, to, old, size }) {
    const away = PHONE.exec(from)
    if (!away) throw new Error('Not a file on the phone')
    const target = inside(backup(), to)
    const same = async (file) => { try { return (await fs.stat(file)).size === size } catch { return false } }
    if (await same(target)) return
    await fs.mkdir(path.dirname(target), { recursive: true })
    if (old) {
      const was = inside(backup(), old)
      if (!existsSync(target) && await same(was)) { await fs.rename(was, target); await fs.rmdir(path.dirname(was)).catch(() => {}); return }
    }
    const res = await phone.ask('GET', `/file/${away[1]}/${away[2]}`, { 'X-Original': '1' })
    if (res.statusCode !== 200) { res.destroy(); throw new Error(res.statusCode === 404 ? 'gone' : 'The phone did not answer.') }
    const part = `${target}.part`
    try {
      await pipeline(res, createWriteStream(part))
      if (!(await same(part))) throw new Error('A file did not arrive whole.')
      await fs.rename(part, target)
    } finally { await fs.rm(part, { force: true }) }
  },
  async backupLibrary({ data }) {
    const file = path.join(backup(), 'ryuu-library.json')
    await fs.mkdir(backup(), { recursive: true })
    await fs.writeFile(`${file}.part`, data)
    await fs.rename(`${file}.part`, file)
  },
})

/** A phone file, passed on piece by piece as it is watched. Nothing of it is kept here. */
async function servePhone(place, range) {
  const away = /^([\w-]{1,64})\/(\d{1,3})$/.exec(place)
  if (!away) return new Response('Not found', { status: 404 })
  const res = await phone.ask('GET', `/file/${away[1]}/${away[2]}`, range ? { Range: range } : {})
  const headers = Object.fromEntries(['content-type', 'content-length', 'content-range', 'accept-ranges'].flatMap((h) => (res.headers[h] ? [[h, res.headers[h]]] : [])))
  return new Response(Readable.toWeb(res), { status: res.statusCode, headers })
}

module.exports = { calls, serve, servePhone, onSend: (to) => { send = to } }
