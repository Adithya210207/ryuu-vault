import { expect, it, vi, beforeEach } from 'vitest'
// Two pages in turn over one saved list: closed app, then open app.
const h = vi.hoisted(() => ({ stores: {} as Record<string, Map<string, unknown>>, calls: [] as string[], bg: true, shared: [] as unknown[], list: undefined as undefined | (() => Promise<unknown>), n: 0, fail: new Set<string>(), gem: [] as number[], wake: [] as number[] }))
vi.stubGlobal('fetch', async () => new Response('{}', { status: 403 }))
vi.mock('../src/lib/db', () => ({ db: { get: async (n: string, k: string) => h.stores[n].get(k), put: async (n: string, k: string, v: unknown) => { h.stores[n].set(k, structuredClone(v)) }, all: async (n: string) => [...h.stores[n].values()], remove: async (n: string, k: string) => { h.stores[n].delete(k) } } }))
vi.mock('../src/lib/engine', () => ({ explain: String, fetchList: () => h.list!(), findSong: async (url: string) => { const id = url.split('/').pop()!; await new Promise((r) => setTimeout(r, 1)); if (h.fail.has(id)) throw new Error('x'); return { song: { title: id, artist: 'A', seconds: 1 }, sure: { url: 'u', title: '', channel: '', seconds: 1 }, top: [] } },
  fetchSong: async (job: string) => [{ temp: job, name: 'a.m4a', mime: 'audio/mp4', size: 1, hash: job }] }))
vi.mock('../src/lib/native', () => ({ onPhone: false, get inBackground() { return h.bg }, native: new Proxy({}, { get: (_t, name: string) => async (o: never) => {
  if (name === 'keySaved') return { saved: true }
  if (name === 'take') { const shared = h.shared; h.shared = []; return { shared } }
  if (name === 'finished') { h.calls.push('finished'); return }
  if (name === 'wakeAt') { h.wake.push((o as { at: number }).at); return }
  if (name === 'picture') return { data: '' }
  if (name === 'frames') return { frames: [] }
  if (name === 'gemini') { await new Promise((r) => setTimeout(r, 3)); const cards = (JSON.parse((o as { body: string }).body).input[0].text as string).split('\n'); h.gem.push(cards.length); return { status: 200, text: JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ places: cards.map((_, i) => ({ file: i + 1, theme: 'Love' })) }) }] }] }) } }
  return {} } }) }))
vi.stubGlobal('addEventListener', () => {})
const real = setTimeout
vi.stubGlobal('setTimeout', (f: () => void, ms?: number) => real(f, Math.min(ms ?? 0, 3)))
const tracks = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, title: `T${i}`, artist: 'A', seconds: 1 }))
const LINK = 'https://open.spotify.com/playlist/abcdefghij1234567890ab'
const page = async () => { vi.resetModules(); const store = await import('../src/lib/store'); await import('../src/lib/albums'); return store }
beforeEach(() => { h.stores = { items: new Map(), texts: new Map(), thumbs: new Map(), misc: new Map<string, unknown>([['readAll', '1.3.9'], ['songThemes', ['Love', 'Other']]]) }; h.calls = []; h.gem = []; h.wake = []; h.fail.clear(); h.bg = true })
const themes = () => [...h.stores.items.values()].map((i) => (i as { theme: string }).theme)

it('a list whose page was closed while it was read is saved by the next page', async () => {
  h.shared = [{ text: LINK }, { text: 'https://open.spotify.com/track/zzzzzzzzzzzz' }]; h.list = () => new Promise(() => {})
  await (await page()).start()
  await new Promise((r) => real(r, 100))
  expect(h.calls).toEqual([])
  expect([...h.stores.items.values()]).toHaveLength(1)
  h.bg = false; h.list = async () => ({ name: 'Mix', tracks: tracks(120) })
  await (await page()).start()
  await vi.waitFor(() => { expect(h.stores.items.size).toBe(121); expect(themes().every((t) => t === 'Love')).toBe(true) }, 8000)
  expect((h.stores.misc.get('albums') as { songs: string[] }[])[0].songs).toHaveLength(120)
  expect(h.stores.misc.get('lists')).toEqual([])
}, 10_000)
it('asks seldom, and gives every song its theme though the last fails', async () => {
  h.shared = [{ text: LINK }]; h.list = async () => ({ name: 'Mix', tracks: tracks(120) }); h.fail.add('s0').add('s119')
  await (await page()).start()
  await vi.waitFor(() => expect(h.calls).toContain('finished'), 8000)
  expect(themes().filter((t) => t === 'Love')).toHaveLength(118)
  expect(h.calls).toHaveLength(1)
}, 10_000)
it('a single song gets its theme at once', async () => {
  h.shared = [{ text: 'https://open.spotify.com/track/zzzzzzzzzzzz' }]
  await (await page()).start()
  await vi.waitFor(() => expect(h.calls).toContain('finished'))
  expect(themes()).toEqual(['Love']); expect(h.gem).toEqual([1])
})
it('an incomplete list read while closed is looked at once more in the app', async () => {
  h.shared = [{ text: LINK }]; h.list = async () => ({ name: 'Mix', tracks: tracks(3), more: true })
  await (await page()).start()
  await vi.waitFor(() => expect(h.calls).toContain('finished'))
  expect(h.stores.misc.get('lists')).toMatchObject([{ later: true }])
  h.bg = false; h.list = async () => ({ name: 'Mix', tracks: tracks(5), missing: 0 })
  await (await page()).start()
  await vi.waitFor(() => { expect(h.stores.items.size).toBe(5); expect(h.stores.misc.get('lists')).toEqual([]) })
})
