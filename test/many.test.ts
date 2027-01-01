import { describe, expect, it } from 'vitest'
import { makeDoc, search } from '../src/lib/search'
import type { Item } from '../src/lib/types'

/** Made-up words with the spread of real speech: a few are common, most are rare. */
const word = (n: number) => `w${Math.floor(20_000 * (Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1) ** 3).toString(36)}`
const many = Array.from({ length: 5000 }, (_, i) => makeDoc(
  { id: `${i}`, title: `${word(i)} ${word(i + 7)} clip`, tags: [word(i * 3)], notes: [], theme: 'Food', folder: 'My Videos', summary: `${word(i * 5)} ${word(i * 11)}` } as unknown as Item,
  { id: `${i}`, caption: i === 4321 ? 'grandmother lemon pickle' : '', onScreen: '', transcript: Array.from({ length: 300 }, (_, w) => word(i * 300 + w)).join(' ') }))

describe('a library of thousands', () => {
  it('is searched quickly, also with many related words', () => {
    const extra = Array.from({ length: 20 }, (_, i) => word(i * 977))
    search(many, 'warm up')
    const from = performance.now()
    expect(search(many, 'lemon pickle')[0].id).toBe('4321')
    const plain = performance.now() - from
    search(many, 'lemon pickle', extra)
    const wide = performance.now() - from - plain
    console.log({ plain, wide })
    expect(plain).toBeLessThan(400)
    expect(wide).toBeLessThan(1500)
  })
})
