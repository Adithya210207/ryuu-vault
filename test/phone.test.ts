import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Item } from '../src/lib/types'

/** A laptop, and a phone that answers with whatever `there` holds. */
const world = vi.hoisted(() => ({ stores: new Map<string, Map<string, unknown>>(), there: [] as unknown[], stamp: 1, near: true, asked: [] as string[], name: 'S25' as string | undefined }))
vi.mock('../src/lib/db', () => {
  const s = (name: string) => { if (!world.stores.has(name)) world.stores.set(name, new Map()); return world.stores.get(name)! }
  return { db: { get: async (n: string, k: string) => s(n).get(k), put: async (n: string, k: string, v: unknown) => s(n).set(k, v), all: async (n: string) => [...s(n).values()], remove: async (n: string, k: string) => s(n).delete(k) } }
})
vi.mock('../src/lib/native', () => ({ onPhone: false, inBackground: false, native: {
  linked: async () => ({ phone: world.name }), unlink: async () => { world.name = undefined }, phoneHello: async () => ({ near: world.near, stamp: world.stamp }),
  phoneAsk: async ({ what, ids }: { what: string; ids?: string[] }) => {
    world.asked.push(what)
    const items = world.there as Item[]
    return { body: JSON.stringify(what === 'index' ? items.map((i) => [i.id, i.changed]) : items.filter((i) => ids!.includes(i.id)).map((item) => ({ item, texts: { id: item.id, caption: '', onScreen: '', transcript: 'lemon pickle' }, thumb: 'data:image/jpeg;base64,x' }))) }
  },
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
  it('hides where files are kept when the phone answers', async () => {
    store.getState().items.push(item('mine', { files: [{ path: 'linked:/storage/emulated/0/DCIM/x.mp4', mime: 'video/mp4', size: 1, hash: 'h' }] }))
    expect(JSON.stringify(await phone.answerTo({ id: '1', what: 'cards', ids: ['mine'] }))).not.toContain('DCIM')
    expect(await phone.answerTo({ id: '1', what: 'file', ids: ['mine'], n: 0 })).toMatchObject({ path: 'linked:/storage/emulated/0/DCIM/x.mp4' })
    expect(await phone.answerTo({ id: '1', what: 'file', ids: ['mine'], n: 4 })).toEqual({})
    store.getState().items.length = 0
  })
})
