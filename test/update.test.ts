import { expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ s: new Map<string, Map<string, any>>(), sent: 0, left: Infinity }))
vi.mock('../src/lib/db', () => { const s = (n: string) => { if (!m.s.has(n)) m.s.set(n, new Map()); return m.s.get(n)! }; return { db: { get: async (n: string, k: string) => s(n).get(k), put: async (n: string, k: string, v: any) => s(n).set(k, structuredClone(v)), all: async (n: string) => [...s(n).values()], remove: async (n: string, k: string) => s(n).delete(k) } } })
vi.mock('../src/lib/native', () => ({ onPhone: false, inBackground: false, native: new Proxy({}, { get: (_, k) => async () => k === 'gemini' ? (m.sent++, m.left-- > 0 ? { status: 200, text: JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ ...better, transcript: 'Words for a forest.' }) }] }] }) } : { status: 429, text: '{"error":{"message":"Rate limit exceeded for model x (limit: 500 requests per day on Free Tier). Please retry in 19h36m46s"}}' })
    : ({ saved: true, paths: [], shared: [], files: [], seconds: 30, data: 'x', frames: [{ at: 1, data: 'x' }] }) }) }))
vi.stubGlobal('addEventListener', () => {}); vi.stubGlobal('setInterval', () => 0); vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }))
const item = (id: string, more: object = {}) => [id, { id, key: id, folder: 'Instagram Reels', theme: 'AI & Tech', kind: 'video', title: `Reel ${id}`, summary: 's', tags: [], files: [{ path: id, mime: 'video/mp4', size: 1, hash: id }], status: 'ready', added: 1, seconds: 30, read: 5, noted: 3, notes: [{ kind: 'prompt', text: 'Make it scary.' }], ...more }] as const
const start = async () => { vi.resetModules(); m.sent = 0; const store = await import('../src/lib/store'); await store.start(); await new Promise((r) => setTimeout(r, 700)); return store }
const better = { title: 'Words for a forest', summary: 'Better words.', theme: 'AI & Tech', tags: [], making: true, shown: [], prompts: [], keywords: ['Fog', 'Bloom', 'Decals'].map((word) => ({ word, to: 'make the forest better' })), steps: '', tools: [], skills: [] }
it('reads every file again with this update, once, and never again after that', async () => {
  const byHand = { kind: 'tool', text: 'Word Garden', was: { kind: 'skill', text: 'Word Garden' } }
  m.s.set('items', new Map([item('a'), item('b', { notes: [], theme: 'Anime', title: 'My own name', named: true, placed: true }), item('hand', { notes: [byHand] }), item('secret', { private: true }), item('song', { key: 'spotify:x', folder: 'Spotify', theme: 'Love Songs', kind: 'audio' })]))
  // The limit runs out after the first file: the others wait as they are.
  m.left = 1
  let store = await start()
  const of = (id: string) => store.getState().items.find((i) => i.id === id)!
  const waiting = store.getState().items.filter((i) => i.again !== undefined).map((i) => i.id)
  expect(waiting).toHaveLength(2)
  for (const id of waiting) expect(of(id).status).toBe('ready')
  // The next day.
  m.left = Infinity; m.s.get('misc')!.delete('resting')
  store = await start()
  expect(m.sent).toBeGreaterThan(0)
  for (const id of ['a', 'b', 'hand']) { expect(of(id).again).toBeUndefined(); expect(of(id).notes.some((n) => n.text === 'Use the word \u201cFog\u201d to make the forest better.')).toBe(true) }
  expect(of('a').notes.some((n) => n.text === 'Make it scary.')).toBe(false)
  expect([of('b').title, of('b').theme]).toEqual(['My own name', 'Anime'])
  expect(of('hand').notes).toContainEqual(byHand)
  expect([of('secret').notes, of('song').notes].map((n) => n[0].text)).toEqual(['Make it scary.', 'Make it scary.'])
  // Every later start, and every later update that does not ask for it.
  for (let n = 0; n < 3; n++) { store = await start(); expect(m.sent).toBe(0) }
  await store.restoreNotes()
  expect([of('a').notes[0].text, of('a').title]).toEqual(['Make it scary.', 'Reel a'])
})
it('a new phone with an empty library does not read its first files twice', async () => {
  m.s.clear(); await start()
  m.s.get('items')?.clear(); m.s.set('items', new Map([item('new')]))
  await start()
  expect(m.sent).toBe(0)
})
it('files that come back from a backup keep their notes and are not read again, also from a backup made before that was written down', async () => {
  const store = await import('../src/lib/store')
  const notes = [{ kind: 'prompt' as const, text: 'A forest at dawn.' }]
  const old = { id: 'c', key: 'c', folder: 'Instagram Reels', theme: 'AI & Tech', kind: 'video' as const, title: 'From the backup', summary: 's', tags: [], files: [{ path: 'c', mime: 'video/mp4', size: 1, hash: 'c' }], status: 'ready' as const, added: 1, seconds: 30, notes }
  m.sent = 0
  expect(await store.takeBack([old], [], {})).toBe(1)
  await store.sortAll(true)
  expect([m.sent, store.getState().items.find((i) => i.id === 'c')!.notes]).toEqual([0, notes])
})
