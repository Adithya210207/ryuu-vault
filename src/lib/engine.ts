/** Everything asked of yt-dlp: what a link holds, how to fetch it, and which video is really the song. */
import { db } from './db'
import { readLongList } from './longlist'
import { native, type Loose } from './native'
import type { Link } from './sources'
import type { SongChoice, Want } from './types'

export type Part = { n: number; kind: 'video' | 'photo'; thumb?: string; photo?: string }
export type Preview = { title: string; caption: string; creator?: string; seconds?: number; thumb?: string; parts: Part[] }

type Info = {
  _type?: string; extractor_key?: string; title?: string; description?: string; uploader?: string; channel?: string; duration?: number
  thumbnail?: string; thumbnails?: { url: string; width?: number }[]; formats?: unknown[]; url?: string; entries?: (Info | null)[]
}

const QUIET = ['--ignore-config', '--no-warnings', '--no-playlist', '--socket-timeout', '20', '--retries', '3']
/** Unhurried on purpose: many quick requests are what gets an address blocked for a while. */
const GENTLE = ['--sleep-requests', '1']

let using = 0
let renewing: Promise<unknown> | undefined
let idle: (() => void) | undefined

/** yt-dlp must not be started while it is being replaced by a newer version. */
async function once<T>(work: () => Promise<T>): Promise<T> {
  while (renewing) await renewing
  using++
  try { return await work() } finally { if (--using === 0) idle?.() }
}
const HOUR = 60 * 60_000
let renewedAt = 0
/** Sites change all the time, and the version that comes with Ryuu is soon too old for some. So a failure that says nothing else is tried once more with the newest. */
async function withEngine<T>(work: () => Promise<T>): Promise<T> {
  try { return await once(work) } catch (e) {
    if (explain(e) !== OUTDATED || /cancelled/i.test(String(e)) || Date.now() - renewedAt < HOUR) throw e
    renewedAt = Date.now()
    try { await db.put('misc', 'engine', { version: (await replaceEngine()).replace(/^yt-dlp\s*/, ''), at: Date.now() }) } catch { throw e }
    return once(work)
  }
}
export async function replaceEngine(): Promise<string> {
  while (renewing) await renewing
  const work = (async () => {
    if (using) await new Promise<void>((done) => { idle = done })
    idle = undefined
    return (await native.updateEngine()).version
  })()
  renewing = work.catch(() => undefined).then(() => { renewing = undefined })
  return work
}

const OUTDATED = 'The download did not work. The downloader may need an update: see Settings.'
/** What yt-dlp says when it fails, in words that help. */
export function explain(error: unknown): string {
  const text = String((error as Error)?.message ?? error)
  if (/empty media response|login required|log in|sign in to (view|confirm your age)|cookies|not granting access|private/i.test(text)) return 'This post is private, restricted or removed, so it cannot be opened without an account.'
  if (/confirm you.re not a bot|429|too many requests|rate.?limit/i.test(text)) return 'The site is limiting downloads right now. Try again in a while.'
  if (/unavailable|removed|does not exist|404/i.test(text)) return 'This post is no longer available.'
  if (/drm/i.test(text)) return 'This file is copy-protected, so it cannot be downloaded.'
  if (/unsupported url|no video formats|no media/i.test(text)) return 'There is nothing to download at this link.'
  if (/resolve|network|timed? ?out|connection|unreachable|ENOTFOUND|getaddrinfo/i.test(text)) return 'No connection to the site. Check your internet and try again.'
  if (/no space|ENOSPC/i.test(text)) return 'There is not enough free space on this device.'
  return OUTDATED
}

const largest = (info: Info) => {
  const sized = (info.thumbnails ?? []).filter((t) => t.width)
  return sized.length ? sized.reduce((a, b) => (b.width! > a.width! ? b : a)).url : info.thumbnail ?? info.thumbnails?.at(-1)?.url
}

export function readInfo(info: Info): Preview {
  if (/tab|playlist|channel/i.test(info.extractor_key ?? '')) throw new Error('Unsupported URL: playlist')
  const entries = info._type === 'playlist' || info.entries ? (info.entries ?? []).filter((e): e is Info => !!e) : [info]
  const parts = entries.map((e, i): Part => {
    const video = !!e.formats?.length || !!e.url
    return { n: i + 1, kind: video ? 'video' : 'photo', thumb: e.thumbnail ?? largest(e), photo: video ? undefined : largest(e) }
  }).filter((p) => p.kind === 'video' || p.photo)
  if (!parts.length) throw new Error('no media')
  const first = entries[0]
  return {
    title: info.title ?? first.title ?? '', caption: info.description ?? first.description ?? '',
    creator: info.channel ?? info.uploader ?? first.channel ?? first.uploader, seconds: info.duration ?? (entries.length === 1 ? first.duration : undefined),
    thumb: parts[0].thumb, parts,
  }
}

export async function look(link: Link): Promise<Preview> {
  const { out } = await withEngine(() => native.ask({ args: [...QUIET, ...GENTLE, '--dump-single-json', '--ignore-no-formats-error', '--playlist-end', '30', '--', link.url] }))
  const start = out.indexOf('{')
  if (start < 0) throw new Error('no media')
  return readInfo(JSON.parse(out.slice(start)) as Info)
}

/** Files come back in the order they appear in the post. */
export async function fetchMedia(job: string, link: Link, preview: Preview, want: Want = {}): Promise<Loose[]> {
  const parts = preview.parts.filter((p) => !want.parts?.length || want.parts.includes(p.n))
  const videos = parts.filter((p) => p.kind === 'video')
  const got = new Map<number, Loose>()
  if (videos.length) {
    const which = preview.parts.length > 1 ? ['--playlist-items', videos.map((p) => p.n).join(',')] : []
    const format = want.audioOnly || link.folder === 'Audio'
      ? ['--format', 'ba[ext=m4a]/ba/b', '--extract-audio', '--audio-format', 'm4a', '--embed-metadata']
      // res counts the shorter side, so upright reels keep their full 1080 x 1920.
      : ['--format', 'bv*+ba/b', '--format-sort', 'res:1080,vcodec:h264,acodec:aac', '--merge-output-format', 'mp4']
    const { files } = await withEngine(() => native.download({ job, args: [...QUIET, ...GENTLE, ...which, ...format, '--no-mtime', '--output', '%(playlist_index|1)03d.%(ext)s', '--', link.url] }))
    files.forEach((f, i) => got.set(Number(/^\d+/.exec(f.name)?.[0]) || i + 1, f))
  }
  if (!want.audioOnly) for (const part of parts) {
    if (part.kind === 'photo') got.set(part.n, (await native.fetchFile({ job, url: part.photo!, name: `${part.n}.jpg` })).files[0])
  }
  if (!got.size) throw new Error('no media')
  return [...got].sort(([a], [b]) => a - b).map(([, file]) => file)
}

// ---- songs

export type Song = { title: string; artist: string; album?: string; seconds: number }

const plain = (html: string) => html.replace(/&#(x?)([\da-f]+);/gi, (_, hex, n) => String.fromCodePoint(parseInt(n, hex ? 16 : 10)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/** Reads the public page every song link opens; no account involved. */
export function readSong(html: string): Song | undefined {
  const meta = (name: string) => {
    const tag = html.match(new RegExp(`<meta[^>]*(?:property|name)="${name}"[^>]*>`, 'i'))?.[0]
    return plain(tag?.match(/content="([^"]*)"/i)?.[1] ?? '')
  }
  const title = meta('og:title')
  const about = meta('og:description').split(' · ')
  const artist = meta('music:musician_description') || about[0]
  const seconds = Number(meta('music:duration'))
  return title && artist && seconds ? { title, artist, album: about.length > 3 ? about[1] : undefined, seconds } : undefined
}

/** The small player page other sites show: no album, but it is there when the main page leaves its details out. */
export function readPlayer(html: string): Song | undefined {
  try {
    const data = JSON.parse(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s.exec(html)![1])
    const { name, title, artists, duration } = data.props.pageProps.state.data.entity as { name?: string; title?: string; artists?: { name: string }[]; duration?: number }
    const song = { title: (title ?? name)!, artist: artists!.map((a) => a.name).join(', '), seconds: Math.round(duration! / 1000) }
    return song.title && song.artist && song.seconds ? song : undefined
  } catch { return undefined }
}

const OTHER_VERSION = /\b(cover|live|remix|sped ?up|slowed|reverb|karaoke|instrumental|reaction|8d|nightcore|lo-?fi|tutorial|lesson|mashup|acoustic|teaser|trailer|loop|1 hour)\b/gi
const simple = (text: string) => ` ${(text.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).join(' ')} `

/** `sure` is only set when title, artist and length all agree and it is not a cover, live or changed version. */
export function pickSong(song: Song, found: SongChoice[]): { sure?: SongChoice; top: SongChoice[] } {
  const title = simple(song.title.replace(/\s*[([](feat|ft|with|from)\b.*$/i, '').replace(/ - .*$/, ''))
  const artists = song.artist.split(/,|&/).map(simple).filter((a) => a.trim())
  const ranked = found.map((c) => {
    const name = simple(c.title)
    const channel = simple(c.channel)
    const rightTitle = name.includes(title)
    const official = artists.some((a) => channel.replace(/ (topic|official|music|vevo) /g, ' ').trim() === a.trim() || channel.replace(/ /g, '') === `${a.replace(/ /g, '')}vevo`)
    const rightArtist = official || artists.some((a) => name.includes(a) || channel.includes(a))
    const apart = Math.abs(c.seconds - song.seconds)
    const changed = (c.title.match(OTHER_VERSION) ?? []).some((w) => !simple(song.title).includes(simple(w)))
    return { c, ok: rightTitle && rightArtist && apart <= 5 && !changed, score: (rightTitle ? 4 : 0) + (rightArtist ? 3 : 0) + (official ? 2 : 0) + (changed ? -4 : 0) - Math.min(apart, 60) / 10 }
  }).sort((a, b) => b.score - a.score)
  return { sure: ranked.find((r) => r.ok)?.c, top: ranked.slice(0, 3).map((r) => r.c) }
}

export async function findSong(url: string): Promise<{ song: Song; sure?: SongChoice; top: SongChoice[] }> {
  const song = readSong((await native.fetchText({ url })).text) ?? readPlayer((await native.fetchText({ url: url.replace('/track/', '/embed/track/') })).text)
  if (!song) throw new Error('no media')
  const { out } = await withEngine(() => native.ask({ args: [...QUIET, '--flat-playlist', '--dump-single-json', '--', `ytsearch8:${song.artist} ${song.title}`] }))
  const list = JSON.parse(out.slice(out.indexOf('{'))) as { entries?: { id: string; title?: string; channel?: string; uploader?: string; duration?: number }[] }
  const found = (list.entries ?? []).filter((e) => e.duration && /^[\w-]{11}$/.test(e.id))
    .map((e) => ({ url: `https://www.youtube.com/watch?v=${e.id}`, title: e.title ?? '', channel: e.channel ?? e.uploader ?? '', seconds: Math.round(e.duration!) }))
  if (!found.length) throw new Error('no media')
  return { song, ...pickSong(song, found) }
}

export async function fetchSong(job: string, song: Song, url: string): Promise<Loose[]> {
  // Values are set as literal text, so a title containing % or : cannot be read as an instruction.
  const tag = (field: string, value: string) => ['--replace-in-metadata', field, '(?s)^.*$', value.replace(/\\/g, '\\\\')]
  const tags = ['--parse-metadata', 'title:%(track)s', '--parse-metadata', 'title:%(artist)s', '--parse-metadata', 'title:%(album)s',
    ...tag('title', song.title), ...tag('track', song.title), ...tag('artist', song.artist), ...tag('album', song.album ?? song.title)]
  return (await withEngine(() => native.download({ job, args: [...QUIET, '--format', 'ba[ext=m4a]/ba/b', '--extract-audio', '--audio-format', 'm4a', ...tags, '--embed-metadata', '--no-mtime', '--output', '001.%(ext)s', '--', url] }))).files
}

export type Track = { id: string; title: string; artist: string; seconds: number }
/** `more`: the list goes on after these. `missing`: how many songs could not be read. */
export type SongList = { name: string; tracks: Track[]; more?: boolean; missing?: number }
/** Where the player Spotify offers to other websites stops. */
export const MOST_TRACKS = 100

/** The songs of a public playlist or album, from the player Spotify offers to other websites. */
export function readList(html: string): SongList | undefined {
  try {
    const { entity } = JSON.parse(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s.exec(html)![1]).props.pageProps.state.data as { entity: { name?: string; title?: string; trackList: { uri: string; title: string; subtitle: string; duration: number }[] } }
    const tracks = entity.trackList.flatMap((t): Track[] => {
      const id = /^spotify:track:([A-Za-z\d]+)$/.exec(t.uri)?.[1]
      return id ? [{ id, title: t.title, artist: t.subtitle.replace(/\u00a0/g, ' '), seconds: Math.round(t.duration / 1000) }] : []
    })
    return tracks.length ? { name: (entity.name || entity.title || 'Spotify').trim(), tracks, ...(entity.trackList.length >= MOST_TRACKS && { more: true }) } : undefined
  } catch { return undefined }
}
export async function fetchList(url: string): Promise<SongList> {
  const list = readList((await native.fetchText({ url: url.replace('open.spotify.com/', 'open.spotify.com/embed/') })).text)
  if (!list) throw new Error('This list could not be opened. It may be private, or empty.')
  const once = (tracks: Track[]) => [...new Map(tracks.map((t) => [t.id, t])).values()]
  if (!list.more) return { ...list, tracks: once(list.tracks) }
  const long = await readLongList(url).catch(() => undefined)
  // The first songs are known either way; the page only has to bring the others.
  if (!long || long.tracks.length < list.tracks.length) return { name: list.name, tracks: once(list.tracks), more: true }
  const known = new Map(list.tracks.map((t) => [t.id, t]))
  return { name: list.name, tracks: once(long.tracks.map((t) => known.get(t.id) ?? t)), missing: long.missing }
}
