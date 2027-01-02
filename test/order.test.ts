import { beforeEach, describe, expect, it } from 'vitest'
import { beside, inOrder, opened, sameFolder, swiped } from '../src/lib/order'
import type { Item } from '../src/lib/types'

let n = 0
const file = (id: string, more: Partial<Item> = {}) => ({ id, key: id, folder: 'Instagram Reels', theme: 'Food', kind: 'video', title: id, summary: '', tags: [], notes: [], status: 'ready', added: 100 - n++, files: [{ path: id, mime: 'video/mp4', size: 1, hash: id }], ...more }) as Item
const ids = (items: Item[]) => items.map((i) => i.id)

describe('the files beside an open one', () => {
  beforeEach(() => { n = 0; opened([], '') })
  it('are those of the same folder, in the order the folder shows them, whatever kind they are', () => {
    const items = [file('a'), file('b', { kind: 'photo' }), file('other', { theme: 'Travel' }), file('c', { kind: 'audio' }), file('deep', { sub: ['Soups'] })]
    expect(beside(items, items[1])).toMatchObject({ before: { id: 'a' }, after: { id: 'c' }, at: 2, of: 3 })
    expect(beside(items, items[0]).before).toBeUndefined()
    expect(beside(items, items[3]).after).toBeUndefined()
    expect(beside(items, items[4])).toMatchObject({ at: 1, of: 1 })
    expect(ids(inOrder(items, 'old'))).toEqual(['deep', 'c', 'other', 'b', 'a'])
    expect(ids(sameFolder(items, items[0]))).toEqual(['a', 'b', 'c'])
  })
  it('are those of the list it was opened from, such as search results, and stay so when a file moves', () => {
    const items = [file('a'), file('b', { theme: 'Travel' }), file('c', { theme: 'Music' }), file('d')]
    opened(['c', 'b', 'a'], 'b')
    expect(beside(items, items[1])).toMatchObject({ before: { id: 'c' }, after: { id: 'a' }, at: 2, of: 3 })
    items[1] = { ...items[1], theme: 'Wishes' }
    expect(beside(items, items[1])).toMatchObject({ before: { id: 'c' }, after: { id: 'a' } })
    // Opened from somewhere else, such as AI Notes: its own folder counts.
    expect(beside(items, items[3])).toMatchObject({ before: { id: 'a' }, of: 2 })
  })
  it('pass over files that are locked, deleted or not there yet', () => {
    const items = [file('a'), file('locked', { masked: true }), file('loading', { files: [], status: 'downloading' }), file('b')]
    expect(beside(items, items[0])).toMatchObject({ after: { id: 'b' }, of: 2 })
    opened(['a', 'gone', 'b'], 'a')
    expect(beside(items, items[0])).toMatchObject({ after: { id: 'b' }, of: 2 })
  })
})

describe('a finger', () => {
  it('to the left brings the next file, to the right the one before', () => {
    expect(swiped(-150, 10, 400, 380)).toBe(1)
    expect(swiped(150, -10, 400, 380)).toBe(-1)
    expect(swiped(-50, 4, 80, 380)).toBe(1)
  })
  it('that scrolls, or hardly moves, changes nothing', () => {
    expect(swiped(-60, 200, 300, 380)).toBe(0)
    expect(swiped(-50, 4, 600, 380)).toBe(0)
    expect(swiped(-20, 0, 10, 380)).toBe(0)
  })
})
