import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Item } from '../src/lib/types'

/** A laptop, and a phone that answers with whatever `there` holds. */
const world = vi.hoisted(() => ({ stores: new Map<string, Map<string, unknown>>(), there: [] as unknown[], stamp: 1, near: true, asked: [] as string[], name: 'S25' as string | undefined, pc: new Map<string, string>(), json: '', free: 1e12, breakAt: -1, free2: 0 }))
// Tests never ask the real GitHub.
vi.stubGlobal('fetch', async () => new Response('{}', { status: 403 }))
vi.mock('../src/lib/db', () => {
  const s = (name: string) => { if (!world.stores.has(name)) world.stores.set(name, new Map()); return world.stores.get(name)! }
  return { db: { get: async (n: string, k: string) => s(n).get(k), put: async (n: string, k: string, v: unknown) => s(n).set(k, v), all: async (n: string) => [...s(n).values()], remove: async (n: string, k: string) => s(n).delete(k) } }
})
vi.mock('../src/lib/native', () => ({ onPhone: false, inBackground: false, native: {
  linked: async () => ({ phone: world.name }), unlink: async () => { world.name = undefined }, phoneHello: async () => ({ near: world.near, stamp: world.stamp }),
  phoneAsk: async ({ what, ids }: { what: string; ids?: string[] }) => {
    world.asked.push(what)
    const items = world.there as Item[]
    if (what === 'library') return { body: JSON.stringify({ themes: ['Food', 'Wishes', 'Other'], songThemes: ['Gym', 'Other'], folders: ['Trips'], albums: [{ id: 'al', name: 'Road', folder: 'Spotify', songs: ['a'], made: 1 }] }) }
    return { body: JSON.stringify(what === 'index' ? items.map((i) => [i.id, i.changed]) : items.filter((i) => ids!.includes(i.id)).map((item) => ({ item, texts: { id: item.id, caption: '', onScreen: '', transcript: 'lemon pickle' }, thumb: 'data:image/jpeg;base64,x' }))) }
  },
  backupInfo: async () => ({ folder: 'B', free: world.free }),
  backupFile: async ({ from, to, old }: { from: string; to: string; old?: string }) => {
    if (world.breakAt-- === 0) throw new Error('The phone did not answer.')
    if (old) { world.pc.set(to, world.pc.get(old)!); world.pc.delete(old) } else world.pc.set(to, from)
  },
  backupLibrary: async ({ data }: { data: string }) => { world.json = data },
  read: async () => { if (!world.json) throw new Error('no'); return { data: btoa(String.fromCharCode(...new TextEncoder().encode(world.json))) } },
  missing: async ({ paths }: { paths: string[] }) => ({ paths: paths.filter((p) => !world.pc.has(p)) }),
  frames: async () => ({ frames: [] }), wakeAt: async () => {}, finished: async () => {}, busy: async () => {}, take: async () => ({ shared: [] }),
} }))
const phone = await import('../src/lib/phone')
const store = await import('../src/lib/store')
const chat = await import('../src/lib/chat')
const item = (id: string, more: Partial<Item> = {}): Item => ({ id, key: id, folder: 'YouTube', theme: 'Food', kind: 'video', title: `Clip ${id}`, summary: '', tags: [], notes: [], files: [{ path: 'linked:C:\\secret.txt', mime: 'video/mp4', size: 1, hash: id }], status: 'ready', added: 1, changed: 1, ...more })

beforeEach(async () => { await phone.unlinkPhone(); Object.assign(world, { there: [], stamp: world.stamp + 1, near: true, name: 'S25' }); world.asked.length = 0 })

describe('the phone on the laptop', () => {
  it('shows its files, finds them, and points only at the phone', async () => {
    world.there = [item('a')]
    await phone.syncPhone()
    expect(store.everything().map((i) => i.files[0].path)).toEqual(['phone:a/0'])
    expect((await chat.quickSearch('lemon pickle')).map((i) => i.id)).toEqual(['a'])
  })
  it('asks only for what is new, and lets go of what was deleted there', async () => {
    world.there = [item('a'), item('b')]
    await phone.syncPhone()
    await phone.syncPhone()
    expect(world.asked).toEqual(['index', 'cards'])
    world.there = [item('b', { title: 'New name', changed: 2 })]; world.stamp++
    await phone.syncPhone()
    expect(store.everything().map((i) => i.title)).toEqual(['New name'])
  })
  it('keeps titles while the phone is away, and never touches them from here', async () => {
    world.there = [item('a')]
    await phone.syncPhone()
    world.near = false; world.stamp++
    await phone.syncPhone()
    expect(store.everything()).toHaveLength(1)
    expect(store.getState().link).toMatchObject({ name: 'S25', near: false })
    expect(store.getState().items).toHaveLength(0)
    expect(store.rename('a', 'Other')).toBeUndefined()
    await store.remove('a')
    expect(store.everything()).toHaveLength(1)
  })
  it('brings over what changed at once with Refresh, and says when the phone is away', async () => {
    world.there = [item('a')]
    await phone.syncPhone()
    // Even when the phone's stamp looks the same, and while a round is already running.
    world.there = [item('a', { title: 'With a skill', changed: 5, notes: [{ kind: 'skill', text: 'Word-Garden' }] })]
    void phone.syncPhone()
    await phone.refresh()
    expect(store.everything()[0]).toMatchObject({ title: 'With a skill', notes: [{ text: 'Word-Garden' }] })
    expect(store.getState().message?.text).toBe('Up to date with S25.')
    world.near = false
    await phone.refresh()
    expect(store.getState().message?.text).toMatch(/S25 was not found.*same Wi-Fi/)
    expect(store.everything()).toHaveLength(1)
  })
  it('hides where files are kept when the phone answers', async () => {
    store.getState().items.push(item('mine', { files: [{ path: 'linked:/storage/emulated/0/DCIM/x.mp4', mime: 'video/mp4', size: 1, hash: 'h' }] }))
    expect(JSON.stringify(await phone.answerTo({ id: '1', what: 'cards', ids: ['mine'] }))).not.toContain('DCIM')
    expect(await phone.answerTo({ id: '1', what: 'file', ids: ['mine'], n: 0 })).toMatchObject({ path: 'linked:/storage/emulated/0/DCIM/x.mp4' })
    expect(await phone.answerTo({ id: '1', what: 'file', ids: ['mine'], n: 4 })).toEqual({})
    store.getState().items.length = 0
  })
})

describe('the backup on the PC', () => {
  const saved = () => until(() => store.getState().backup?.left === 0 && world.json.includes('"items"'))
  const until = (test: () => boolean) => vi.waitFor(() => { if (!test()) throw new Error('not yet') }, { timeout: 3000, interval: 5 })
  const clip = (id: string, more: Partial<Item> = {}) => item(id, { title: `Clip ${id}`, files: [{ path: 'x', mime: 'video/mp4', size: 5, hash: id, ending: 'mov' }], ...more })
  beforeEach(async () => { world.pc.clear(); Object.assign(world, { json: '', free: 1e12, breakAt: -1 }); await phone.setBackup(false); await new Promise((r) => setTimeout(r, 5)) })

  it('copies every file once, follows new names, and keeps what is deleted on the phone', async () => {
    world.there = [clip('a'), clip('b')]
    await phone.syncPhone()
    expect(world.pc.size).toBe(0)
    await phone.setBackup(true)
    await until(() => world.pc.size === 2); await saved()
    expect([...world.pc.keys()].sort()).toEqual(['YouTube/Food/Clip a.mov', 'YouTube/Food/Clip b.mov'])
    world.there = [clip('a', { title: 'Better name', theme: 'Travel', changed: 2 })]; world.stamp++
    await phone.syncPhone()
    await until(() => world.pc.has('YouTube/Travel/Better name.mov')); await until(() => /Better name/.test(world.json))
    expect([...world.pc.keys()].sort()).toEqual(['YouTube/Food/Clip b.mov', 'YouTube/Travel/Better name.mov'])
    expect((JSON.parse(world.json) as { items: Item[] }).items.map((i) => i.id).sort()).toEqual(['a', 'b'])
  })
  it('goes on where it stopped when the phone went away, and says when there is no room', async () => {
    world.there = [clip('c'), clip('d'), clip('e')]; world.breakAt = 1
    await phone.syncPhone()
    await phone.setBackup(true)
    await until(() => /stopped answering/.test(store.getState().backup?.problem ?? ''))
    expect(world.pc.size).toBe(1)
    await phone.syncPhone(); await until(() => world.pc.size === 3)
    await phone.setBackup(false); world.free = 10; world.there = [clip('f')]; world.stamp++
    await phone.setBackup(true)
    await until(() => /not enough/.test(store.getState().backup?.problem ?? ''))
    expect(world.pc.size).toBe(3)
  })
  it('brings everything back into an empty library', async () => {
    world.there = [clip('g', { starred: true, theme: 'Wishes', summary: 'A greeting.' }), clip('h')]
    await phone.syncPhone(); await phone.setBackup(true); await until(() => world.pc.size === 2); await saved()
    world.pc.delete('YouTube/Food/Clip h.mov')
    await phone.unlinkPhone()
    expect(store.everything()).toHaveLength(0)
    expect(await phone.restore()).toBe(1)
    expect(store.getState().items[0]).toMatchObject({ title: 'Clip g', theme: 'Wishes', summary: 'A greeting.', files: [{ path: 'YouTube/Wishes/Clip g.mov' }] })
    expect(store.getState().themes).toEqual(expect.arrayContaining(['Wishes', 'Music', 'Other']))
    expect(store.getState().items[0].starred).toBe(true)
    expect(await phone.restore()).toBe(0)
    store.getState().items.length = 0
  })
})

describe('locked private files', () => {
  it('show nothing of themselves, here or to a laptop, until they are unlocked', async () => {
    const state = store.getState()
    state.items.push(item('p', { title: 'Passport', summary: 'Scan of it', private: true, tags: ['id'] }), item('q', { title: 'Cake' }))
    Object.assign(state, { lock: true, unlocked: false })
    const seen = JSON.stringify(store.everything())
    expect(seen).not.toMatch(/Passport|Scan|"id"\]/)
    expect(seen).toContain('Cake')
    expect(await chat.quickSearch('passport')).toEqual([])
    expect(JSON.stringify(await phone.answerTo({ id: '1', what: 'index' }))).not.toContain('"p"')
    expect(await phone.answerTo({ id: '1', what: 'file', ids: ['p'], n: 0 })).toEqual({})
    Object.assign(state, { unlocked: true })
    expect(JSON.stringify(store.everything())).toContain('Passport')
    Object.assign(state, { lock: false, unlocked: false }); state.items.length = 0
  })
})
