import { useSyncExternalStore } from 'react'
import { useDoor } from '../lib/door'
import { usePlayer } from '../lib/player'
import { useStore } from '../lib/store'
import { Add } from './Add'
import { AlbumPage } from './Albums'
import { Toast, useWide } from './bits'
import { Chat } from './Chat'
import { LockScreen } from './Door'
import { Icon, type IconName } from './Icon'
import { ItemView } from './ItemView'
import { Folder, Home } from './Library'
import { Notes } from './Notes'
import { PlayerBar, Playing } from './Player'
import { Safe } from './Safe'
import { Settings } from './Settings'

const useHash = () => useSyncExternalStore((l) => { addEventListener('hashchange', l); return () => removeEventListener('hashchange', l) }, () => location.hash)
const TABS: [string, string, IconName][] = [['', 'Library', 'library'], ['chat', 'Chat', 'chat'], ['notes', 'AI Notes', 'spark'], ['settings', 'Settings', 'settings']]

export function App() {
  const [, page = '', ...rest] = useHash().split('/')
  const { ready } = useStore()
  const wide = useWide()
  const { songs } = usePlayer()
  const door = useDoor()
  if (!ready || !door.ready) return null
  if (door.shut) return <LockScreen />
  const parts = rest.map((p) => { try { return decodeURIComponent(p) } catch { return p } })
  const screen = page === 'f' ? <Folder key={parts.join('/')} folder={parts[0]} theme={parts[1]} sub={parts.slice(2, 4)} />
    : page === 'i' ? <ItemView id={parts[0]} at={Number(parts[1]) || undefined} />
    : page === 'add' ? <Add key={parts[0]} url={parts[0]} />
    : page === 'album' ? <AlbumPage key={parts[0]} id={parts[0]} />
    : page === 'playing' ? <Playing />
    : page === 'chat' ? <Chat id={parts[0]} />
    : page === 'notes' ? <Notes />
    : page === 'settings' ? <Settings />
    : <Home />
  const tabs = (
    <nav className="tabs" aria-label="Main">
      {TABS.map(([to, name, icon]) => <a key={to} href={`#/${to}`} aria-label={wide ? undefined : name} aria-current={(to === page || (!to && 'f i add album playing'.split(' ').includes(page))) ? 'page' : undefined}><Icon name={icon} size={22} />{wide && name}</a>)}
    </nav>
  )
  // Its own page has all the buttons, and the chat needs the room to type.
  const bar = songs.length > 0 && page !== 'playing' && (wide || page !== 'chat')
  return (
    <div className={`app${wide ? ' wide' : ''}${bar ? ' has-player' : ''}`}>
      {wide && <aside><p className="brand"><img src="./icon.png" alt="" />Ryuu Vault</p>{tabs}</aside>}
      <main className={page === 'chat' ? 'is-chat' : undefined}><Safe at={[page, ...parts].join('/')}>{screen}</Safe></main>
      {bar && <PlayerBar />}
      {!wide && tabs}
      <Toast />
    </div>
  )
}
