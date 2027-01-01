import { describe, expect, it } from 'vitest'
import { placeFor, safeName, usefulName } from '../src/lib/names'
import { findLinks, isSound, readLink } from '../src/lib/sources'

const folderOf = (url: string) => readLink(url)?.folder
const keyOf = (url: string) => readLink(url)?.key

describe('where a link belongs', () => {
  it('separates YouTube videos from Shorts', () => {
    expect(folderOf('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('YouTube')
    expect(folderOf('https://youtu.be/dQw4w9WgXcQ?si=abc')).toBe('YouTube')
    expect(folderOf('https://youtube.com/shorts/dQw4w9WgXcQ')).toBe('YouTube Shorts')
    expect(folderOf('https://music.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('Audio')
  })
  it('separates Instagram reels from posts', () => {
    expect(folderOf('https://www.instagram.com/reel/CDUMkliABpa/?igsh=xyz')).toBe('Instagram Reels')
    expect(folderOf('https://www.instagram.com/someone/reel/CDUMkliABpa/')).toBe('Instagram Reels')
    expect(folderOf('https://www.instagram.com/p/BoHk1haB5tM/')).toBe('Instagram Posts')
  })
  it('knows songs, direct files and other sites', () => {
    expect(readLink('https://open.spotify.com/intl-en/track/4cOdK2wGLETKBW3PvgPWqT?si=1')).toMatchObject({ kind: 'song', folder: 'Spotify' })
    expect(readLink('https://example.com/a/report.pdf')).toMatchObject({ kind: 'file', folder: 'Files' })
    expect(folderOf('https://x.com/a/status/1')).toBe('X')
    expect(folderOf('https://notx.com/a')).toBe('notx.com')
  })
  it('drops the playlist from a video link', () => {
    expect(readLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123')?.url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  })
})

describe('the same post is only saved once', () => {
  it('gives different links to one post the same key', () => {
    expect(keyOf('https://youtu.be/dQw4w9WgXcQ?si=abc')).toBe(keyOf('https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share'))
    expect(keyOf('https://www.instagram.com/reel/CDUMkliABpa/?igsh=1')).toBe(keyOf('https://instagram.com/someone/p/CDUMkliABpa'))
    expect(keyOf('https://vimeo.com/1?utm_source=a')).toBe(keyOf('https://www.vimeo.com/1/'))
  })
  it('keeps different posts apart', () => {
    expect(keyOf('https://site.com/watch?id=1')).not.toBe(keyOf('https://site.com/watch?id=2'))
  })
  it('reads links out of shared text', () => {
    expect(findLinks('Look at this! https://youtu.be/dQw4w9WgXcQ, and https://youtu.be/dQw4w9WgXcQ?si=2').length).toBe(1)
    expect(findLinks('no link here')).toEqual([])
    expect(readLink('javascript:alert(1)')).toBeUndefined()
  })
})

describe('links to a plain file', () => {
  it('go to Files, except sound', () => {
    for (const name of ['plan.zip', 'photo.jpg', 'clip.mp4', 'sheet.xlsx']) expect(readLink(`https://example.com/${name}`)).toMatchObject({ kind: 'file', folder: 'Files' })
    expect(readLink('https://example.com/talk.mp3')).toMatchObject({ kind: 'file', folder: 'Audio' })
    expect(isSound('', 'song.flac')).toBe(true)
  })
})

describe('file names', () => {
  it('uses the caption without hashtags, emoji or forbidden characters', () => {
    expect(usefulName('3 prompts for portraits 🔥 #ai #midjourney')).toBe('3 prompts for portraits')
    expect(usefulName('Best #AI tools: part 1/2?')).toBe('Best AI tools part 1 2')
  })
  it('skips captions that say nothing', () => {
    for (const text of ['🔥🔥', 'follow for more', 'Video by someone', 'Photos by @someone', 'Link in bio 👇', 'IMG_20260101_120000', 'VID-20260101-WA0001', '', undefined]) expect(usefulName(text), String(text)).toBeUndefined()
    expect(usefulName('Video by someone', '🔥\nHow to grow tomatoes')).toBe('How to grow tomatoes')
  })
  it('keeps real titles that start like filler', () => {
    expect(usefulName('Follow your dreams')).toBe('Follow your dreams')
    expect(usefulName('Video editing basics')).toBe('Video editing basics')
  })
  it('keeps Hindi and Tamil letters whole and within the byte limit', () => {
    expect(usefulName('घर पर पनीर कैसे बनाएं')).toBe('घर पर पनीर कैसे बनाएं')
    const tamil = safeName('தமிழ்நாட்டின் சிறந்த உணவு வகைகள் '.repeat(6))
    expect(new TextEncoder().encode(`${tamil} [2] (10).mp4`).length).toBeLessThan(255)
    expect('தமிழ்நாட்டின் சிறந்த உணவு வகைகள் '.repeat(6).startsWith(tamil)).toBe(true)
  })
  it('avoids names Windows refuses', () => {
    expect(safeName('CON')).toBe('CON_')
    expect(safeName('Wait...')).toBe('Wait')
    expect(safeName('../../etc/passwd')).not.toMatch(/[/\\]|^\./)
  })
  it('never reuses a path', () => {
    const taken = new Set(['YouTube/Food/Pasta.mp4'])
    expect(placeFor('YouTube', 'Food', 'Pasta', 'mp4', (p) => taken.has(p))).toBe('YouTube/Food/Pasta [2].mp4')
    expect(placeFor('Instagram Posts', 'Travel', 'Goa', 'JPG', () => false, 2)).toBe('Instagram Posts/Travel/Goa (2).jpg')
  })
})
