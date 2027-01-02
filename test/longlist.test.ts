import { beforeEach, describe, expect, it, vi } from 'vitest'

const fetchText = vi.fn(), readPage = vi.fn()
vi.mock('../src/lib/native', () => ({ native: { fetchText, readPage }, onPhone: false, inBackground: false }))
const { fetchList } = await import('../src/lib/engine')
const { readLongList, readRows } = await import('../src/lib/longlist')

const URL_ = 'https://open.spotify.com/playlist/abcdefghij1234567890ab'
const small = (n: number) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity: { name: 'Mix', trackList: Array.from({ length: n }, (_, i) => ({ uri: `spotify:track:s${i}`, title: `Song ${i}`, subtitle: 'Band', duration: 61_000 })) } } } } } })}</script>`
const rows = (n: number) => Array.from({ length: n }, (_, i) => [`s${i}`, `Song ${i}`, 'Band', '1:02'])

describe('a playlist with more than 100 songs', () => {
  beforeEach(() => { fetchText.mockReset().mockResolvedValue({ text: small(100) }); readPage.mockReset() })

  it('comes with all its songs, in their order', async () => {
    readPage.mockResolvedValue({ text: JSON.stringify({ total: 150, rows: rows(150) }) })
    const list = await fetchList(URL_)
    expect(list.tracks.map((t) => t.id)).toEqual(Array.from({ length: 150 }, (_, i) => `s${i}`))
    expect(list.more).toBeUndefined()
    expect(list.missing).toBe(0)
  })
  it('takes a song that shows late, counts one that never shows as missing, and leaves out what is no song', async () => {
    let script = ''
    readPage.mockImplementation(async (o: { script: string }) => { script = o.script; return { text: '{"total":0,"rows":[]}' } })
    await readLongList(URL_)
    let look = 0, now = 1e6
    const a = (href: string) => ({ getAttribute: () => href, textContent: 'T' })
    // The third fills in after 4 seconds, the fourth is an episode, the fifth never gets a link.
    const row = (i: number) => ({ getAttribute: () => String(i + 2), innerText: '1:02', scrollIntoView() {}, querySelectorAll: () => [], querySelector: (q: string) => (q.includes('track') ? (i < 2 || (i === 2 && look > 16) ? a(`/track/s${i}`) : null) : q.includes('episode') && i === 3 ? a('/episode/e') : null) })
    const grid = { getAttribute: () => '6', querySelector: () => 1, querySelectorAll: () => [0, 1, 2, 3, 4].map(row) }
    const run = new Function('window', 'document', 'Date', `return ${script}`)
    const page = {}
    let out: string | null = null
    while (typeof out !== 'string' && look < 400) { look++; now += 250; out = run(page, { querySelectorAll: () => [grid] }, { now: () => now }) }
    const list = readRows(out!)
    expect(list.tracks.map((t) => t.id)).toEqual(['s0', 's1', 's2'])
    expect(list.missing).toBe(1)
  })
  it('says how many are missing when the page stopped early', async () => {
    readPage.mockResolvedValue({ text: JSON.stringify({ total: 150, rows: rows(120) }) })
    expect(await fetchList(URL_)).toMatchObject({ missing: 30 })
  })
  it('still gives the first 100 when the page does not work', async () => {
    readPage.mockRejectedValue(new Error('no'))
    const list = await fetchList(URL_)
    expect(list.tracks).toHaveLength(100)
    expect(list.more).toBe(true)
  })
  it('never opens the page for a short list', async () => {
    fetchText.mockResolvedValue({ text: small(40) })
    expect((await fetchList(URL_)).tracks).toHaveLength(40)
    expect(readPage).not.toHaveBeenCalled()
  })
  it('counts a song that is in the list twice once', async () => {
    readPage.mockResolvedValue({ text: JSON.stringify({ total: 151, rows: [...rows(150), rows(1)[0]] }) })
    expect((await fetchList(URL_)).tracks).toHaveLength(150)
  })
  it('leaves out what is not a song and understands long ones', () => {
    expect(readRows(JSON.stringify({ total: 2, rows: [0, ['abc', 'Long', 'A, B', '1:02:03']] }))).toEqual({ tracks: [{ id: 'abc', title: 'Long', artist: 'A, B', seconds: 3723 }], missing: 0 })
  })
})
