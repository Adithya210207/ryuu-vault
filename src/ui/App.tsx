import { useSyncExternalStore } from 'react'
import { useStore } from '../lib/store'
import { Add } from './Add'
import { Toast, useWide } from './bits'
import { Chat } from './Chat'
import { Icon, type IconName } from './Icon'
import { ItemView } from './ItemView'
import { Folder, Home } from './Library'
import { Notes } from './Notes'
import { Settings } from './Settings'

const useHash = () => useSyncExternalStore((l) => { addEventListener('hashchange', l); return () => removeEventListener('hashchange', l) }, () => location.hash)
const TABS: [string, string, IconName][] = [['', 'Library', 'library'], ['chat', 'Chat', 'chat'], ['notes', 'AI Notes', 'spark'], ['settings', 'Settings', 'settings']]

export function App() {
  const [, page = '', ...rest] = useHash().split('/')
  const { ready } = useStore()
  const wide = useWide()
  if (!ready) return null
  const parts = rest.map((p) => { try { return decodeURIComponent(p) } catch { return p } })
  const screen = page === 'f' ? <Folder folder={parts[0]} theme={parts[1]} />
    : page === 'i' ? <ItemView key={parts[0]} id={parts[0]} />
    : page === 'add' ? <Add key={parts[0]} url={parts[0]} />
    : page === 'chat' ? <Chat id={parts[0]} />
    : page === 'notes' ? <Notes />
    : page === 'settings' ? <Settings />
    : <Home />
  const tabs = (
    <nav className="tabs" aria-label="Main">
      {TABS.map(([to, name, icon]) => <a key={to} href={`#/${to}`} aria-label={wide ? undefined : name} aria-current={(to === page || (!to && 'f i add'.split(' ').includes(page))) ? 'page' : undefined}><Icon name={icon} size={22} />{wide && name}</a>)}
    </nav>
  )
  return (
    <div className={wide ? 'app wide' : 'app'}>
      {wide && <aside><p className="brand"><img src="./icon.png" alt="" />Ryuu Vault</p>{tabs}</aside>}
      <main className={page === 'chat' ? 'is-chat' : undefined}>{screen}</main>
      {!wide && tabs}
      <Toast />
    </div>
  )
}
