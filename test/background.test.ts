import { expect, it, vi } from 'vitest'
import type { Item } from '../src/lib/types'

/** The page without a screen: Android closes it as soon as it says that it has finished. */
const calls = vi.hoisted(() => [] as string[])
const item = (id: string): Item => ({ id, key: id, folder: 'Files', theme: 'Travel', kind: 'photo', title: `Photo ${id}`, summary: 'About', tags: [], notes: [], files: [{ path: `${id}.jpg`, mime: 'image/jpeg', size: 1, hash: id }], status: 'ready', added: 1, again: '' })
// Tests never ask the real GitHub.
vi.stubGlobal('fetch', async () => new Response('{}', { status: 403 }))
vi.mock('../src/lib/db', () => {
  const stores: Record<string, Map<string, unknown>> = { items: new Map([item('a'), item('b'), { ...item('left'), read: 5 }].map((i) => [i.id, i])), texts: new Map(), // Reading everything once more was done before.
    misc: new Map([['readAll', '1.3.9']]), thumbs: new Map() }
  const slow = () => new Promise((r) => setTimeout(r, 2))
  return { db: { get: async (n: string, k: string) => { await slow(); return stores[n].get(k) }, put: async (n: string, k: string, v: unknown) => { stores[n].set(k, v) }, all: async (n: string) => [...stores[n].values()], remove: async () => {} } }
})
vi.mock('../src/lib/native', () => ({ onPhone: false, inBackground: true, native: {
  keySaved: async () => ({ saved: true }), take: async () => ({ shared: [] }), addListener: () => {}, busy: async () => {}, wakeAt: async () => { calls.push('wakeAt') }, finished: async () => { calls.push('finished') },
  read: async () => ({ data: 'x' }), move: async () => {},
  gemini: async () => { calls.push('gemini'); return { status: 200, text: JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ title: 'T', summary: 'New.', theme: 'Travel', tags: [], onScreen: '' }) }] }] }) } },
} }))

it('finishes what was left when the app was swiped away before it says that it is done', async () => {
  const store = await import('../src/lib/store')
  await store.start()
  await vi.waitFor(() => expect(calls).toContain('finished'))
  expect(calls.filter((c) => c === 'gemini')).toHaveLength(3)
  expect(calls.indexOf('finished')).toBeGreaterThan(calls.lastIndexOf('gemini'))
  expect(['a', 'b'].map((id) => store.itemOf(id)?.summary)).toEqual(['New.', 'New.'])
  // What an older version had put in line for sorting everything again is left as it is.
  expect(store.itemOf('left')?.summary).toBe('New.')
  expect(store.getState().items.every((i) => i.again === undefined)).toBe(true)
})
