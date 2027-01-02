// Desktop shell: one window showing the same app that runs on Android.
const { app, BrowserWindow, ipcMain, Menu, net, protocol, session, shell } = require('electron')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

app.setName('Ryuu Vault')
const { calls, serve, servePhone, onSend } = require('./native.cjs')

const ROOT = path.join(__dirname, '..', 'dist')
const HOME = 'app://ryuu/index.html'

// A real address (not file://) gives the library list a stable home between updates.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

let win

function openOutside(url) {
  if (url.startsWith('https://')) void shell.openExternal(url)
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 840, minWidth: 380, minHeight: 560,
    backgroundColor: '#c6e7fc', show: false, title: 'Ryuu Downloader & Organizer',
    icon: path.join(ROOT, 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  win.once('ready-to-show', () => win.show())
  // A long list may still be read in a window nobody sees. It would keep Ryuu running.
  win.on('closed', () => { for (const w of BrowserWindow.getAllWindows()) if (w !== win && !w.isDestroyed()) w.destroy() })
  // Links open in the normal browser; the app window only ever shows the app.
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' } })
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://ryuu/')) { e.preventDefault(); openOutside(url) } })
  onSend((event, data) => { if (!win.isDestroyed()) win.webContents.send(event, data) })
  void win.loadURL(HOME)
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus() } })
  app.on('window-all-closed', () => app.quit())
  ipcMain.handle('ryuu', async (event, name, options) => {
    if (!event.senderFrame?.url.startsWith('app://ryuu/') || !Object.hasOwn(calls, name)) return { error: 'Not allowed' }
    try { return { value: await calls[name](options ?? {}) } } catch (e) { return { error: e?.message || 'Something went wrong' } }
  })
  void app.whenReady().then(() => {
    protocol.handle('app', async (req) => {
      const { pathname } = new URL(req.url)
      try {
        if (pathname.startsWith('/library/')) return await serve(decodeURIComponent(pathname.slice('/library/'.length)), req.headers.get('range'))
        if (pathname.startsWith('/phone/')) return await servePhone(pathname.slice('/phone/'.length), req.headers.get('range'))
        const file = path.normalize(path.join(ROOT, decodeURIComponent(pathname)))
        if (file.startsWith(ROOT + path.sep)) return await net.fetch(pathToFileURL(file).toString())
      } catch { /* answered below */ }
      return new Response('Not found', { status: 404 })
    })
    const allowed = new Set(['fullscreen', 'clipboard-read', 'clipboard-sanitized-write', 'persistent-storage'])
    session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(allowed.has(permission)))
    Menu.setApplicationMenu(null)
    createWindow()
  })
}
