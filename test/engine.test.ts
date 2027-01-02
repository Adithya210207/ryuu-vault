import { describe, expect, it } from 'vitest'
import { explain, pickSong, readInfo, readPlayer, readSong, readList } from '../src/lib/engine'

const page = `<meta property="og:title" content="Rock &amp; Roll"/><meta property="og:description" content="The Band · First Album · Song · 1987"/>
<meta name="music:duration" content="214"/><meta name="music:musician_description" content="The Band"/>`
const song = { title: 'Rock & Roll', artist: 'The Band', album: 'First Album', seconds: 214 }
const c = (title: string, channel: string, seconds: number) => ({ url: `u:${title}`, title, channel, seconds })

describe('songs', () => {
  it('reads title, artist, album and length', () => {
    expect(readSong(page)).toEqual(song)
    expect(readSong('<html></html>')).toBeUndefined()
    const player = { props: { pageProps: { state: { data: { entity: { name: 'Rock & Roll', artists: [{ name: 'The Band' }], duration: 213560 } } } } } }
    expect(readPlayer(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(player)}</script>`)).toEqual({ title: 'Rock & Roll', artist: 'The Band', seconds: 214 })
    expect(readPlayer('<html></html>')).toBeUndefined()
  })
  it('prefers the artist over a copy, and skips other versions', () => {
    const { sure } = pickSong(song, [
      c('The Band - Rock & Roll (Live)', 'The Band', 214), c('The Band - Rock & Roll (Sped Up)', 'Edits', 213),
      c('The Band - Rock & Roll', 'Lyrics Hub', 214), c('Rock & Roll', 'The Band - Topic', 214),
    ])
    expect(sure?.channel).toBe('The Band - Topic')
  })
  it('asks instead of guessing when nothing fits closely', () => {
    const { sure, top } = pickSong(song, [c('Rock & Roll cover', 'Someone', 214), c('The Band - Rock & Roll', 'The Band', 390), c('Other song', 'The Band', 214), c('x', 'y', 9)])
    expect(sure).toBeUndefined()
    expect(top).toHaveLength(3)
  })
  it('accepts a live version when that is what was shared', () => {
    expect(pickSong({ ...song, title: 'Rock & Roll - Live' }, [c('The Band - Rock & Roll (Live)', 'The Band', 215)]).sure).toBeDefined()
  })
})

describe('what a link holds', () => {
  it('reads a single video', () => {
    expect(readInfo({ title: 'T', channel: 'C', duration: 9, formats: [{}], thumbnail: 't.jpg' })).toMatchObject({ creator: 'C', seconds: 9, parts: [{ n: 1, kind: 'video' }] })
  })
  it('keeps the order of a mixed post', () => {
    const got = readInfo({ _type: 'playlist', title: 'Post', entries: [{ thumbnail: 'a.jpg', formats: [] }, { formats: [{}], thumbnail: 'b.jpg' }, null, { thumbnail: 'd.jpg' }] })
    expect(got.parts.map((p) => p.kind)).toEqual(['photo', 'video', 'photo'])
    expect(got.parts[0].photo).toBe('a.jpg')
  })
  it('refuses a whole channel or playlist, and empty posts', () => {
    expect(() => readInfo({ _type: 'playlist', extractor_key: 'YoutubeTab', entries: [{ formats: [{}] }] })).toThrow()
    expect(() => readInfo({ title: 'x' })).toThrow()
  })
  it('explains failures', () => {
    expect(explain(new Error('Instagram sent an empty media response'))).toMatch(/private/)
    expect(explain(new Error('HTTP Error 429: Too Many Requests'))).toMatch(/limiting/)
  })
})

describe('a Spotify playlist', () => {
  const page = (entity: object) => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity } } } } })}</script></html>`
  it('gives its name and songs, without anything that is not a song', () => {
    const got = readList(page({ name: 'Drive', trackList: [{ uri: 'spotify:track:abc123', title: 'One', subtitle: 'A,\u00a0B', duration: 61_400 }, { uri: 'spotify:episode:x', title: 'Talk', subtitle: 'C', duration: 1 }] }))
    expect(got).toEqual({ name: 'Drive', tracks: [{ id: 'abc123', title: 'One', artist: 'A, B', seconds: 61 }] })
  })
  it('is undefined when it is private, empty or changed', () => {
    expect(readList('<html></html>')).toBeUndefined()
    expect(readList(page({ name: 'Empty', trackList: [] }))).toBeUndefined()
  })
  it('says when the list goes on after what the small player shows', () => {
    const songs = (n: number) => Array.from({ length: n }, (_, i) => ({ uri: `spotify:track:s${i}`, title: `Song ${i}`, subtitle: 'A', duration: 1000 }))
    expect(readList(page({ name: 'Long', trackList: songs(100) }))?.more).toBe(true)
    expect(readList(page({ name: 'Short', trackList: songs(99) }))?.more).toBeUndefined()
  })
})
