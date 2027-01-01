import { describe, expect, it } from 'vitest'
import { makeDoc, search } from '../src/lib/search'
import type { Item, Texts } from '../src/lib/types'

const item = (id: string, more: Partial<Item>): Item => ({
  id, key: id, folder: 'Instagram Reels', theme: 'Other', kind: 'video', title: id, summary: '', tags: [], notes: [], files: [], status: 'ready', added: 0, ...more,
})
const texts = (id: string, more: Partial<Texts>): Texts => ({ id, caption: '', transcript: '', onScreen: '', ...more })

const docs = [
  makeDoc(item('portraits', { title: '3 Midjourney prompts for cinematic portraits', theme: 'AI & Tech', summary: 'Three prompts for film-style portraits.', tags: ['midjourney', 'lighting'] }),
    texts('portraits', { transcript: 'for this one I always use an 85mm lens with soft light' })),
  makeDoc(item('paneer', { title: 'Paneer butter masala', theme: 'Food', summary: 'A quick paneer curry.', tags: ['paneer', 'curry'] }),
    texts('paneer', { transcript: 'सबसे पहले पनीर को काट लें और मसाला भून लें' })),
  makeDoc(item('dosa', { title: 'Crispy dosa at home', theme: 'Food', summary: 'How to make crisp dosa.', tags: ['dosa', 'breakfast'] }),
    texts('dosa', { transcript: 'முதலில் தோசை மாவு தயார் செய்யுங்கள்' })),
  makeDoc(item('camera', { title: 'Best budget cameras', theme: 'Photography & Video', summary: 'Five cheap cameras compared, with a light and portable pick.', tags: ['camera'] })),
]
const best = (query: string, extra?: string[]) => search(docs, query, extra)[0]?.id

describe('search', () => {
  it('finds a file by a detail that is only spoken', () => expect(best('the reel where he mentions 85mm lens')).toBe('portraits'))
  it('finds files by title, tag and theme', () => {
    expect(best('portrait prompts')).toBe('portraits')
    expect(search(docs, 'food').map((h) => h.id).sort()).toEqual(['dosa', 'paneer'])
  })
  it('finds Hindi and Tamil speech', () => {
    expect(best('पनीर')).toBe('paneer')
    expect(best('தோசை')).toBe('dosa')
  })
  it('uses translated words, but trusts the words typed most', () => {
    expect(best('cheese curry recipe', ['paneer', 'पनीर'])).toBe('paneer')
    expect(best('dosa', ['paneer', 'curry'])).toBe('dosa')
  })
  it('forgives a small spelling mistake', () => expect(best('midjurney')).toBe('portraits'))
  it('returns nothing rather than a wrong file', () => {
    expect(search(docs, 'cryptocurrency')).toEqual([])
    expect(search(docs, '')).toEqual([])
  })
})
