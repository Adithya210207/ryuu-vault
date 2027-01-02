import { beforeEach, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ s: new Map<string, Map<string, any>>(), sent: [] as string[], answer: (_: string) => ({} as any), gone: '' }))
vi.mock('../src/lib/db', () => { const s = (n: string) => { if (!m.s.has(n)) m.s.set(n, new Map()); return m.s.get(n)! }; return { db: { get: async (n: string, k: string) => structuredClone(s(n).get(k)), put: async (n: string, k: string, v: any) => s(n).set(k, structuredClone(v)), all: async (n: string) => [...s(n).values()], remove: async (n: string, k: string) => s(n).delete(k) } } })
vi.mock('../src/lib/native', () => ({ onPhone: false, inBackground: false, native: new Proxy({}, { get: (_, k) => async (a: any) => {
  if (k === 'gemini') { m.sent.push(a.body); const r = m.answer(a.body); return 'status' in r ? r : { status: 200, text: JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(r) }] }] }) } }
  if (k === 'move' && m.gone && a.from.includes(m.gone)) throw new Error('ENOENT')
  return { saved: true, paths: [], shared: [], files: [], seconds: 30, data: 'x', frames: [{ at: 1, data: 'x' }] } } }) }))
vi.stubGlobal('addEventListener', () => {}); vi.stubGlobal('setInterval', () => 0); vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }))
const real = setTimeout
vi.stubGlobal('setTimeout', (f: any, ms: number) => real(f, Math.min(ms, 5)))
const item = (id: string, more: object = {}): [string, any] => [id, { id, key: id, folder: 'Instagram Reels', theme: 'Travel', kind: 'video', title: `Reel ${id}`, summary: 's', tags: [], files: [{ path: `${id}.mp4`, mime: 'video/mp4', size: 1, hash: id }], status: 'ready', added: 1, seconds: 30, read: 5, noted: 3, notes: [], ...more }]
const answer = { title: 'T', summary: 'New.', theme: 'Travel', tags: [], making: false, shown: [], prompts: [], keywords: [], steps: '', tools: [], skills: [] }
const isSound = (b: string) => b.includes('Write down everything that is said')
const begin = async (items: [string, any][], misc: object = {}) => { m.s.clear(); m.s.set('items', new Map(items)); m.s.set('misc', new Map(Object.entries(misc))); vi.resetModules(); const store = await import('../src/lib/store'); await store.start(); await new Promise((r) => real(r, 400)); return store }
beforeEach(() => { m.sent = []; m.gone = ''; m.answer = () => answer })
it('a good transcript is not made again, but is after "Wrong?"', async () => {
  const store = await begin([item('a')])
  expect(m.sent.filter(isSound)).toHaveLength(0)
  m.sent = []; await store.readAgain('a'); await new Promise((r) => real(r, 200))
  expect(m.sent.filter(isSound)).toHaveLength(1)
})
it('one file that times out does not hold up the others, and is given up', async () => {
  m.answer = (b) => (b.includes('Reel bad') ? { status: 504, text: '' } : answer)
  let t = Date.now(); const c = vi.spyOn(Date, 'now').mockImplementation(() => t)
  const store = await begin([item('bad', { added: 9 }), item('ok1'), item('ok2')])
  for (let i = 0; i < 14; i++) { t += 20 * 60_000; await store.sortAll(); await new Promise((r) => real(r, 30)) }
  const n = m.sent.filter((b) => b.includes('Reel bad')).length
  for (let i = 0; i < 3; i++) { t += 20 * 60_000; await store.sortAll(); await new Promise((r) => real(r, 30)) }
  c.mockRestore()
  expect(['ok1', 'ok2'].map((i) => store.itemOf(i)!.summary)).toEqual(['New.', 'New.'])
  expect(m.sent.filter((b) => b.includes('Reel bad')).length).toBe(n)
})
it('a new file that times out does not hold up everything', async () => {
  m.answer = (b) => (b.includes('Reel bad') ? { status: 504, text: '' } : answer)
  let t = Date.now(); const c = vi.spyOn(Date, 'now').mockImplementation(() => t)
  const store = await begin([item('bad', { status: 'unsorted', read: undefined }), item('new2', { status: 'unsorted', read: undefined, added: 0 }), item('ok1')])
  for (let i = 0; i < 14; i++) { t += 20 * 60_000; await store.sortAll(); await new Promise((r) => real(r, 30)) }
  c.mockRestore()
  expect([store.itemOf('new2')!.summary, store.itemOf('ok1')!.summary]).toEqual(['New.', 'New.'])
})
it('a file the owner put in a folder inside a theme stays there', async () => {
  const store = await begin([item('a')], { readAll: '1.3.9', inside: [['Instagram Reels', 'Travel', 'Goa']] })
  await store.setInside('a', ['Goa'])
  m.answer = () => ({ ...answer, theme: 'Food' })
  await store.readAgain('a'); await new Promise((r) => real(r, 200))
  expect(store.itemOf('a')).toMatchObject({ theme: 'Travel', sub: ['Goa'] })
})
it('rename goes past a missing file', async () => {
  const store = await begin([item('a', { sub: ['Goa'], kept: true }), item('b', { sub: ['Goa'], kept: true })], { readAll: '1.3.9', inside: [['Instagram Reels', 'Travel', 'Goa']] })
  m.gone = 'a.mp4'
  await store.renameInside(['Instagram Reels', 'Travel', 'Goa'], 'Beach').catch(() => undefined)
  expect(['a', 'b'].map((i) => store.itemOf(i)!.sub)).toEqual([['Beach'], ['Beach']])
  expect(['a', 'b'].map((i) => store.itemOf(i)!.kept)).toEqual([true, true])
  await store.removeTheme('Travel').catch(() => undefined)
  expect(['a', 'b'].map((i) => [store.itemOf(i)!.theme, store.itemOf(i)!.sub])).toEqual([['Other', undefined], ['Other', undefined]])
})
it('a linked skill that is left out stays; one now called a tool, or without proof, does not', async () => {
  const notes = [{ kind: 'skill', text: 'Word Garden', link: 'https://github.com/x/word-garden' }, { kind: 'skill', text: 'Plant Care', link: 'https://github.com/x/plant-care' }, { kind: 'skill', text: 'Sketchpad' }, { kind: 'skill', text: 'Cutter', link: 'https://github.com/x/cutter' }, { kind: 'skill', text: 'Absent', link: 'https://github.com/x/absent' }]
  const said = 'Three Claude Code skills: Word Garden, Plant Care and Rain Maker. Made in Sketchpad and Cutter.'
  m.answer = (b) => (isSound(b) ? { transcript: said } : { ...answer, theme: 'AI & Tech', shown: [{ text: said }], skills: [{ text: 'Plant Care' }], tools: [{ text: 'Cutter' }] })
  const store = await begin([item('a', { theme: 'AI & Tech', notes })])
  expect(store.itemOf('a')!.notes.map((n: any) => `${n.kind} ${n.text}`).sort()).toEqual(['skill Plant Care', 'skill Word Garden', 'tool Cutter'])
})
it('the copy brings everything back', async () => {
  const before = item('a', { theme: 'Food', summary: 'Old.', tags: ['old'] })
  const store = await begin([before])
  expect(store.itemOf('a')).toMatchObject({ theme: 'Travel', summary: 'New.' })
  await store.restoreNotes()
  expect(store.itemOf('a')).toMatchObject({ theme: 'Food', summary: 'Old.', tags: ['old'], notes: [], folder: 'Instagram Reels' })
})
it('leaves a theme the owner made alone', async () => {
  const store = await begin([item('a', { theme: 'Wishes' })], { themes: ['Travel', 'Wishes', 'AI & Tech', 'Other'] })
  expect(store.itemOf('a')!.theme).toBe('Wishes')
})
for (const [kind, more] of [['an old', {}], ['a new', { status: 'unsorted', read: undefined }]] as const) it(`${kind} file for which the line always breaks does not hold up the others, and is given up`, async () => {
  // Google answers the empty question, so the internet is there.
  m.answer = (b) => (b === '{}' ? { status: 400, text: '' } : b.includes('Reel bad') ? { status: 0, text: '' } : answer)
  let t = Date.now(); const c = vi.spyOn(Date, 'now').mockImplementation(() => t)
  const store = await begin([item('bad', { added: 9, ...more }), item('ok1'), item('ok2')])
  for (let i = 0; i < 14; i++) { t += 40 * 60_000; await store.sortAll(); await new Promise((r) => real(r, 30)) }
  const n = m.sent.filter((b) => b.includes('Reel bad')).length
  for (let i = 0; i < 3; i++) { t += 40 * 60_000; await store.sortAll(); await new Promise((r) => real(r, 30)) }
  c.mockRestore()
  expect(['ok1', 'ok2'].map((i) => store.itemOf(i)!.summary)).toEqual(['New.', 'New.'])
  expect(m.sent.filter((b) => b.includes('Reel bad')).length).toBe(n)
  expect(store.toReadAgain(['bad', 'ok1', 'ok2'].map((i) => store.itemOf(i)!))).toBe(0)
})
it('without internet nothing is given up, and all is read once it is back', async () => {
  m.answer = () => ({ status: 0, text: '' })
  let t = Date.now(); const c = vi.spyOn(Date, 'now').mockImplementation(() => t)
  const store = await begin([item('a'), item('b')])
  for (let i = 0; i < 14; i++) { t += 40 * 60_000; await store.sortAll(); await new Promise((r) => real(r, 30)) }
  expect(store.toReadAgain(['a', 'b'].map((i) => store.itemOf(i)!))).toBe(2)
  m.answer = () => answer; t += 40 * 60_000; await store.sortAll(); await new Promise((r) => real(r, 100))
  c.mockRestore()
  expect(['a', 'b'].map((i) => store.itemOf(i)!.summary)).toEqual(['New.', 'New.'])
})
