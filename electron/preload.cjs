// The only bridge between the page and Windows: the calls listed in src/lib/native.ts, nothing else.
const { contextBridge, ipcRenderer, webFrame } = require('electron')

const CALLS = ['ask', 'download', 'fetchFile', 'fetchText', 'readPage', 'cancel', 'place', 'move', 'remove', 'discard', 'missing', 'sound', 'frames', 'read', 'picture', 'length',
  'pick', 'open', 'share', 'address', 'keySaved', 'keySet', 'gemini', 'updateEngine', 'installUpdate', 'info', 'chooseFolder', 'take', 'finished', 'busy', 'wakeAt',
  'linked', 'linkOffer', 'linkSeek', 'linkAccept', 'unlink', 'phoneHello', 'phoneAsk', 'backupInfo', 'backupChoose', 'backupShow', 'backupFile', 'backupLibrary']

const desktop = Object.fromEntries(CALLS.map((name) => [name, async (options) => {
  const { value, error } = await ipcRenderer.invoke('ryuu', name, options)
  if (error !== undefined) throw new Error(error)
  return value
}]))
desktop.addListener = (event, got) => { if (event === 'progress') ipcRenderer.on('progress', (_e, data) => got(data)) }
// A page may fill the screen only right after a click or a key. Going on with the touchpad while the screen is full already is neither.
desktop.fill = () => webFrame.executeJavaScript("document.fullscreenElement && document.querySelector('.item .media')?.requestFullscreen()", true)
contextBridge.exposeInMainWorld('ryuuDesktop', desktop)
