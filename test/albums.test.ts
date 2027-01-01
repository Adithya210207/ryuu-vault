import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Item } from '../src/lib/types'

const saved = vi.hoisted(() => new Map<string, unknown>())
vi.mock('../src/lib/db', () => ({ db: { get: async (_: string, k: string) => saved.get(k), put: async (_: string, k: string, v: unknown) => { saved.set(k, structuredClone(v)) }, all: async () => [], remove: async () => {} } }))
vi.mock('../src/lib/native', () => ({ onPhone: false, inBackground: false, native: {} }))
const albums = await import('../src/lib/albums')
const store = await import('../src/lib/store')
const song = (id: string, kind = 'audio') => ({ id, kind, title: id, files: [{ path: `${id}.m4a` }] }) as unknown as Item
const names = (id: string) => albums.songsIn(albums.getAlbums().find((a) => a.id === id)!).map((i) => i.id)

beforeEach(async () => { saved.clear(); await albums.startAlbums(); store.getState().items.splice(0, 99, song('a'), song('b'), song('c'), song('film', 'video')) })
describe('albums', () => {
  it('hold songs in their own order, each once, and remember them', async () => {
    const { id } = await albums.addAlbum('Spotify', 'Road trip', ['b'])
    await albums.addSong(id!, 'a'); await albums.addSong(id!, 'a'); await albums.addSong(id!, 'c')
    await albums.shift(id!, 'c', -1); await albums.shift(id!, 'b', -1)
    expect(names(id!)).toEqual(['b', 'c', 'a'])
    await albums.startAlbums()
    expect(names(id!)).toEqual(['b', 'c', 'a'])
  })
  it('leave songs alone: deleting an album or a song never touches the other', async () => {
    const { id } = await albums.addAlbum('Audio', 'Old', ['a', 'film', 'b'])
    store.getState().items.splice(1, 1)
    expect(names(id!)).toEqual(['a'])
    await albums.removeAlbum(id!)
    expect(store.getState().items.map((i) => i.id)).toEqual(['a', 'c', 'film'])
  })
  it('need a name that is free in their folder', async () => {
    const { id } = await albums.addAlbum('Audio', 'Gym')
    expect((await albums.addAlbum('Audio', ' gym ')).problem).toMatch(/already/)
    expect((await albums.addAlbum('Spotify', 'Gym')).id).toBeTruthy()
    expect((await albums.addAlbum('Audio', '  ')).problem).toMatch(/name/)
    expect(await albums.renameAlbum(id!, 'GYM')).toBeUndefined()
  })
})
