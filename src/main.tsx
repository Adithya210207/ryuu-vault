import '@fontsource/outfit/latin-400.css'
import '@fontsource/outfit/latin-500.css'
import '@fontsource/outfit/latin-600.css'
import './style.css'
import { createRoot } from 'react-dom/client'
import { App } from './ui/App'
import { startChat } from './lib/chat'
import { inBackground, onBackButton } from './lib/native'
import { startAlbums } from './lib/albums'
import { startDoor } from './lib/door'
import { startPlayer } from './lib/player'
import { startPhone } from './lib/phone'
import { start } from './lib/store'
import { startUpdates } from './lib/updates'

void start()
if (!inBackground) {
  onBackButton()
  void startChat()
  void startUpdates()
  void startPhone()
  void startAlbums()
  void startDoor()
  void startPlayer()
  createRoot(document.getElementById('root')!).render(<App />)
}
