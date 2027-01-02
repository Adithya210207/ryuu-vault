/** Sample library for looking at the interface on localhost. Never part of the built apps. */
import { db } from '../lib/db'
import type { Loose, Native } from '../lib/native'
import type { Item, Kind, Texts } from '../lib/types'

/** A few seconds of a soft tone, so the player has something to play. */
function tone(pitch: number) {
  const rate = 8000, length = rate * 4, view = new DataView(new ArrayBuffer(44 + length))
  const put = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  put(0, 'RIFF'); view.setUint32(4, 36 + length, true); put(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, rate, true); view.setUint32(28, rate, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true); put(36, 'data'); view.setUint32(40, length, true)
  for (let i = 0; i < length; i++) view.setUint8(44 + i, 128 + 12 * Math.sin((2 * Math.PI * pitch * i) / rate))
  return URL.createObjectURL(new Blob([view], { type: 'audio/wav' }))
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const got = new Map<string, (data: never) => void>()

/** A drawn stand-in picture, as base64 jpeg. */
function draw(text: string, hue: number, tall = false) {
  const c = Object.assign(document.createElement('canvas'), { width: tall ? 540 : 800, height: tall ? 960 : 600 })
  const g = c.getContext('2d')!
  const fill = g.createLinearGradient(0, 0, c.width, c.height)
  fill.addColorStop(0, `oklch(0.45 0.13 ${hue})`)
  fill.addColorStop(1, `oklch(0.2 0.06 ${hue + 50})`)
  g.fillStyle = fill
  g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = `oklch(0.75 0.14 ${hue + 25} / 0.55)`
  g.beginPath(); g.arc(c.width * 0.7, c.height * 0.36, c.width * 0.2, 0, 7); g.fill()
  g.fillStyle = '#fff'
  g.font = '600 46px Barlow, sans-serif'
  text.split('\n').forEach((line, i) => g.fillText(line, 44, c.height - 120 + i * 54))
  return c.toDataURL('image/jpeg', 0.8).split(',')[1]
}

type Sample = Pick<Item, 'folder' | 'theme' | 'title' | 'summary' | 'tags'> & Partial<Item> & { speech?: string; art: [string, number, boolean?]; count?: number }
/** Stock photos, so the folders look the way they will with real files. */
const PHOTOS = [64, 0, 292, 1080, 1011, 1039, 1082, 1027, 1019, 1005, 1016, 0]
const SAMPLES: Sample[] = [
  { folder: 'Instagram Reels', theme: 'AI & Tech', title: '3 prompts for cinematic portraits', creator: 'lens.lab', seconds: 42, art: ['Cinematic\nportraits', 285, true],
    summary: 'Three image prompts for film-style portraits, with soft window light and an 85mm lens look.', tags: ['prompts', 'portrait', 'lighting'], speech: 'I always add 85mm lens and soft window light',
    notes: [{ kind: 'prompt', text: 'Cinematic portrait of an old fisherman, 85mm lens, soft window light, muted teal tones, film grain', at: 8 }, { kind: 'prompt', text: 'Close-up portrait, golden hour, shallow depth of field, [name of film stock]', at: 21, unsure: true }, { kind: 'tool', text: 'Midjourney', at: 3 }, { kind: 'feature', text: 'Style reference: reuse the look of one picture in the next', at: 33 }, { kind: 'skill', text: 'skill-creator', use: 'Makes new skills for an assistant from a description.', link: 'https://github.com/yt-dlp/yt-dlp', at: 40 }, { kind: 'skill', text: 'Photo grader', use: 'Scores portraits and suggests edits.' }, { kind: 'skill', text: 'Misread link', use: 'A link that leads nowhere.', link: 'https://github.com/nobody-here-xyz/not-a-project' }] },
  { folder: 'YouTube', theme: 'AI & Tech', title: 'Build an AI agent in 10 minutes', creator: 'Code Kitchen', seconds: 612, art: ['AI agent in\n10 minutes', 235], suggested: undefined,
    summary: 'Builds a small agent that reads mail and drafts replies. Covers tools, memory and testing.', tags: ['agent', 'coding', 'tutorial'], notes: [{ kind: 'tool', text: 'Gemini API', at: 65 }, { kind: 'feature', text: 'Function calling lets the model run your own code', at: 190 }, { kind: 'skill', text: 'Skill Creator', use: 'Makes new skills.', at: 75 }] },
  { folder: 'Instagram Reels', theme: 'Food', title: 'घर पर पनीर बटर मसाला', creator: 'rasoi.diaries', seconds: 58, art: ['Paneer butter\nmasala', 55, true], summary: 'Paneer butter masala at home in 20 minutes, with a cashew and tomato gravy.', tags: ['paneer', 'curry', 'recipe'], speech: 'सबसे पहले पनीर को काट लें' },
  { folder: 'YouTube Shorts', theme: 'Food', title: 'மொறு மொறு தோசை', creator: 'Amma Samayal', seconds: 47, art: ['Crispy dosa', 85, true], summary: 'How to get a crisp dosa on an iron pan. Explains batter thickness and heat.', tags: ['dosa', 'breakfast', 'recipe'], speech: 'முதலில் தோசை மாவு தயார் செய்யுங்கள்' },
  { folder: 'Instagram Posts', theme: 'Travel', title: 'Hidden beaches in Goa', creator: 'slowtravel', kind: 'photo', count: 4, art: ['Hidden beaches\nin Goa', 205], summary: 'Four quiet beaches in south Goa with how to reach each one.', tags: ['goa', 'beach', 'travel'] },
  { folder: 'Instagram Posts', theme: 'Other', title: 'Growing tomatoes on a balcony', creator: 'green.corner', kind: 'photo', suggested: 'Gardening', art: ['Balcony\ntomatoes', 140], summary: 'Pot size, soil mix and watering for balcony tomatoes.', tags: ['plants', 'tomato'] },
  { folder: 'Spotify', theme: 'Love Songs', title: 'The Band - First Song', creator: 'The Band', kind: 'audio', seconds: 4, art: ['First Song', 330], summary: 'Song by The Band from “First Album”.', tags: ['song', 'the band'] },
  { folder: 'Spotify', theme: 'Motivational Songs', title: 'North Line - Keep Going', creator: 'North Line', kind: 'audio', seconds: 4, art: ['Keep Going', 20], summary: 'Song by North Line.', tags: ['song'] },
  { folder: 'Spotify', theme: 'Sad Songs', title: 'Paper Boats - Rain Again', creator: 'Paper Boats', kind: 'audio', seconds: 4, art: ['Rain Again', 230], summary: 'Song by Paper Boats.', tags: ['song'] },
  { folder: 'Spotify', theme: 'Love Songs', title: 'Paper Boats - Your Window', creator: 'Paper Boats', kind: 'audio', seconds: 4, art: ['Your Window', 340], summary: 'Song by Paper Boats.', tags: ['song'] },
  { folder: 'Files', theme: 'Travel', title: 'Goa trip sunset', seconds: 23, art: ['Sunset', 30], summary: 'Sunset over the sea with friends talking about dinner.', tags: ['goa', 'sunset'] },
  { folder: 'Files', theme: 'Education', title: 'Operating systems notes', kind: 'document', private: true, art: ['', 0], summary: '', tags: ['college'] },
]

async function seed() {
  if ((await db.get<number>('misc', 'demo')) === 6) return false
  for (const [i, { art: [text, , tall], speech, count = 1, ...s }] of SAMPLES.entries()) {
    const kind: Kind = s.kind ?? 'video'
    const [mime, end] = { video: ['video/mp4', 'mp4'], photo: ['image/jpeg', 'jpg'], audio: ['audio/mp4', 'm4a'], document: ['application/pdf', 'pdf'] }[kind]
    const id = `demo${i}`
    const files = Array.from({ length: count }, (_, n) => ({ path: `${s.folder}/${s.theme}/${s.title}${count > 1 ? ` (${n + 1})` : ''}.${end}`, mime, size: 2_400_000 + i * 910_000, hash: `${id}-${n}` }))
    await db.put('items', id, { id, key: id, kind, notes: [], files, status: 'ready', added: Date.now() - i * 7_000_000, url: s.folder === 'Files' || kind === 'document' ? undefined : `https://example.com/${id}`,
      thumb: text ? `https://picsum.photos/id/${PHOTOS[i]}/${tall ? '540/800' : '600/450'}` : undefined, ...s } as Item)
    await db.put('texts', id, { id, caption: s.title, transcript: speech ?? '', onScreen: '' } satisfies Texts)
  }
  await db.put('misc', 'demo', 6)
  return true
}

let key = localStorage.getItem('demo-key') !== 'none'
let n = 0
const loose = (name: string, mime: string): Loose => ({ temp: `t${++n}`, name, mime, size: 3_100_000, hash: `demo-new-${Date.now()}-${n}` })
const sample = { title: 'A sample from your link', summary: 'On localhost this is a stand-in. The real app shows what the file is about here.', theme: 'Education', newTheme: '', tags: ['sample', 'localhost'], transcript: 'sample speech', onScreen: '', notes: [] }

/** Answers the way Gemini would, from the words in the request. */
function gemini(body: string) {
  const { input, response_format: { schema: { properties } } } = JSON.parse(body) as { input: { text?: string }[]; response_format: { schema: { properties: object } } }
  if ('words' in properties) return { words: [] }
  if ('ok' in properties) return { ok: true }
  if ('places' in properties) return { places: [] }
  if ('skills' in properties) return { skills: [] }
  if (!('text' in properties) && 'files' in properties) {
    const name = /called "(.*?)"/.exec((JSON.parse(body) as { system_instruction: string }).system_instruction)![1].toLowerCase()
    const like = { recipes: ['recipe', 'curry'], cooking: ['recipe', 'curry'], goa: ['goa'], trips: ['goa', 'travel'] }[name] ?? name.split(/\W+/).filter((w) => w.length > 2).map((w) => w.replace(/(ing|s)$/, ''))
    return { files: input[0].text!.split('\n').flatMap((line, i) => (like.some((w) => line.toLowerCase().includes(w)) ? [i + 1] : [])) }
  }
  if (!('files' in properties)) return sample
  const text = input[0].text ?? ''
  const asked = text.split('\n').at(-1)!.replace(/^Owner: /, '').toLowerCase()
  const cards = [...text.matchAll(/^\[(\d+)\][^]*?(?=\n\n)/gm)].map((m) => ({ n: Number(m[1]), text: m[0].toLowerCase() }))
  const words = asked.match(/[\p{L}\p{M}\p{N}]{4,}/gu)?.filter((w) => !['find', 'reel', 'about', 'video', 'which', 'have', 'saved', 'move'].includes(w)) ?? []
  const files = cards.filter((c) => words.some((w) => c.text.includes(w.replace(/s$/, '')))).map((c) => c.n).slice(0, 4)
  return { text: files.length ? 'Here is what matches (sample answer on localhost).' : 'Nothing in the sample library matches that.', files, changes: /move/.test(asked) && files.length ? [{ type: 'theme', file: files[0], value: 'Education' }] : [] }
}

async function load(job: string) {
  for (let percent = 5; percent < 100; percent += 12) { await wait(180); got.get('progress')?.({ job, percent } as never) }
}

const demo: Omit<Native, 'addListener'> & { addListener: (event: string, f: (data: never) => void) => void } = {
  async ask({ args }) {
    await wait(1200)
    const url = args.at(-1)!
    if (url.startsWith('ytsearch')) return { out: JSON.stringify({ entries: [{ id: 'aaaaaaaaaaa', title: 'The Band - First Song', channel: 'The Band', duration: 214 }] }) }
    const one = (i: number, video = true) => ({ title: 'Video by sample', description: 'A sample caption for this link', channel: 'sample.account', duration: 35, thumbnail: `data:image/jpeg;base64,${draw(`Sample ${i}`, i * 60)}`, formats: video ? [{}] : [] })
    return { out: JSON.stringify(/\/p\//.test(url) ? { _type: 'playlist', title: 'Post by sample', description: 'A sample post with several photos', channel: 'sample.account', entries: [1, 2, 3, 4].map((i) => one(i, i === 2)) } : one(1)) }
  },
  async download({ job }) { await load(job); return { files: [loose('001.mp4', 'video/mp4')] } },
  async fetchFile({ job, name }) { await load(job); return { files: [loose(name, 'image/jpeg')] } },
  readPage: async () => { throw new Error('Not in the sample') },
  fetchText: async ({ url }) => ({ text: /embed\/(playlist|album)/.test(url) ? `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity: { name: 'Evening drive', trackList: ['First Song', 'Blue Hour', 'Slow Roads'].map((title, i) => ({ uri: `spotify:track:sample${i}abc`, title, subtitle: 'The Band', duration: 214_000 + i * 9000 })) } } } } } })}</script>` : '<meta property="og:title" content="First Song"/><meta property="og:description" content="The Band · First Album · Song · 2020"/><meta name="music:duration" content="214"/>' }),
  cancel: async () => {}, place: async () => {}, move: async () => {}, remove: async () => {}, discard: async () => {}, missing: async () => ({ paths: [] }),
  sound: async () => ({ data: '' }), frames: async () => ({ frames: [{ at: 1, data: draw('New video', 250) }] }), read: async () => ({ data: draw('New photo', 170) }), picture: async () => ({ data: draw('Sample', 260) }), length: async () => ({ seconds: 35 }),
  pick: async () => ({ files: [loose('Beach day.jpg', 'image/jpeg'), loose('My humming.mp3', 'audio/mpeg')].map((f) => ({ ...f, linked: `linked:/storage/emulated/0/DCIM/Camera/${f.name}` })) }),
  open: async () => {}, share: async () => {},
  address: async ({ path }) => ({ url: path.startsWith('/') ? path : /\.m4a$/.test(path) ? tone(220 + path.length * 4) : /\.jpg$/.test(path) ? `https://picsum.photos/id/${[1011, 1015, 1036, 1039][Number(/\((\d)\)/.exec(path)?.[1] ?? 1) - 1]}/800/900` : 'data:,' }),
  keySaved: async () => ({ saved: key }), keySet: async ({ value }) => { key = !!value; localStorage.setItem('demo-key', key ? 'saved' : 'none') },
  async gemini({ body }) { await wait(900); return { status: 200, text: JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(gemini(body)) }] }] }) } },
  updateEngine: async () => ({ version: 'sample' }), installUpdate: async () => { await load('update') }, info: async () => ({ version: '1.0.0', portable: false, folder: 'Downloads\\Ryuu (sample)' }), chooseFolder: async () => ({ folder: '' }),
  take: async () => ({ shared: [] }), finished: async () => {}, busy: async () => {}, wakeAt: async () => {},
  hostInfo: async () => ({ on: true, address: '192.168.1.20', laptops: [{ id: '1', name: 'Sample laptop' }] }), hostOn: async () => {}, hostScan: async () => {}, hostRemove: async () => {}, answer: async () => {}, changed: async () => {},
  playSongs: async () => {}, playAct: async () => {}, playState: async () => ({ songs: [], index: 0, playing: false, at: 0, length: 0, shuffle: false, loop: 'off', sleep: 0 }), lockReady: async () => ({ ready: true }), hidePreview: async () => {}, unlock: async () => { await wait(500); return { ok: true } }, playMoved: async () => {}, playDropped: async () => {}, playPicture: async () => {},
  linked: async () => ({ phone: sessionStorage.getItem('demo-phone') ?? undefined }), linkOffer: async () => ({ text: `ryuu-vault:${'localhost-sample-'.repeat(2)}`, until: Date.now() + 300_000 }), linkSeek: async () => { await wait(4000); return { phone: 'Sample phone' } }, linkAccept: async ({ yes }) => { if (yes) sessionStorage.setItem('demo-phone', 'Sample phone') }, unlink: async () => { sessionStorage.removeItem('demo-phone') },
  backupInfo: async () => ({ folder: 'C:\\Sample\\Ryuu Backup', free: 5e11 }), backupChoose: async () => ({ folder: 'C:\\Sample\\Ryuu Backup' }), backupShow: async () => {}, backupFile: async () => { await wait(1500) }, backupLibrary: async () => {},
  phoneHello: async () => ({ near: true, stamp: 1 }),
  async phoneAsk({ what }) {
    const item: Item = { id: 'phone-1', key: 'p1', folder: 'Instagram Reels', theme: 'Travel', kind: 'video', title: 'Night market in Chennai', summary: 'Street food stalls and prices at a night market.', tags: ['market', 'chennai'], notes: [], files: [{ path: '', mime: 'video/mp4', size: 8_200_000, hash: 'phone-1' }], status: 'ready', added: Date.now(), changed: 1, seconds: 31, pictured: 1 }
    return { body: JSON.stringify(what === 'index' ? [[item.id, 1]] : [{ item, thumb: `data:image/jpeg;base64,${draw('Night market', 30)}` }]) }
  },
  addListener: (event, f) => { got.set(event, f) },
}
window.ryuuDesktop = demo as Native
void seed().then((fresh) => { if (fresh) location.reload() })
