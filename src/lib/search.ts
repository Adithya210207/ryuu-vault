/** Finds items by words, on this device. Works without internet; Gemini only widens the words and reads the results. */
import type { Item, Texts } from './types'

/** A word in the title says more about a file than one spoken somewhere in it. */
const WEIGHTS = { title: 6, tags: 5, notes: 4, theme: 3, creator: 3, summary: 3, folder: 2, caption: 2, onScreen: 1.5, transcript: 1 } as const
type Field = keyof typeof WEIGHTS
const FIELDS = Object.keys(WEIGHTS) as Field[]

const COMMON = new Set(('a an and are about any at be by can did do does file files find for from give had has have how i in is it its me my of on or ' +
  'please reel reels saved show some that the them there this to video videos was were what when where which who with you').split(' '))

export type Doc = { id: string; words: Record<Field, Map<string, number>>; sizes: Record<Field, number> }
export type Hit = { id: string; score: number }

/** Hindi and Tamil vowel signs are marks, not letters, so both have to count as part of a word. */
export function wordsOf(text: string): string[] {
  return (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map((w) => (/^[a-z]{4,}s$/.test(w) && !w.endsWith('ss') ? w.slice(0, -1) : w))
}

/** Every different word in the library. Comparing these once is far less work than comparing all words of all files. */
const vocabulary = new Set<string>()

export function makeDoc(item: Item, texts?: Texts): Doc {
  const source: Record<Field, string> = {
    title: item.title, tags: item.tags.join(' '), notes: item.notes.map((n) => `${n.text} ${n.use ?? ''}`).join(' '), theme: [item.theme, ...(item.sub ?? [])].join(' '), creator: item.creator ?? '',
    summary: item.summary, folder: item.folder, caption: texts?.caption ?? '', onScreen: texts?.onScreen ?? '', transcript: texts?.transcript ?? '',
  }
  const doc = { id: item.id, words: {}, sizes: {} } as Doc
  for (const field of FIELDS) {
    const words = wordsOf(source[field])
    const counts = new Map<string, number>()
    for (const w of words) { counts.set(w, (counts.get(w) ?? 0) + 1); vocabulary.add(w) }
    doc.words[field] = counts
    doc.sizes[field] = words.length
  }
  return doc
}

/** One letter added, missing or wrong. */
function nearly(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  let j = 0
  while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++
  return Math.max(a.length, b.length) - i - j <= 1
}

/** How well a word in a file answers a word that was asked for. */
function match(asked: string, word: string) {
  if (asked === word) return 1
  if (asked.length >= 4 && word.startsWith(asked)) return 0.7
  if (asked.length >= 5 && nearly(asked, word)) return 0.5
  return 0
}

/** `extra` are related words and translations: they help, but the user's own words count most. */
export function search(docs: Doc[], query: string, extra: string[] = []): Hit[] {
  const asked = new Map<string, number>()
  for (const w of wordsOf(extra.join(' '))) if (!COMMON.has(w)) asked.set(w, 0.5)
  const own = wordsOf(query)
  for (const w of own.some((o) => !COMMON.has(o)) ? own.filter((o) => !COMMON.has(o)) : own) asked.set(w, 1)
  if (!asked.size || !docs.length) return []

  const averages = Object.fromEntries(FIELDS.map((f) => [f, docs.reduce((sum, d) => sum + d.sizes[f], 0) / docs.length || 1])) as Record<Field, number>
  const totals = new Map<string, number>()
  for (const [word, weight] of asked) {
    const scores: [string, number][] = []
    const alike: [string, number][] = []
    for (const w of vocabulary) { const how = match(word, w); if (how) alike.push([w, how]) }
    for (const doc of docs) {
      let score = 0
      for (const field of FIELDS) {
        let count = 0
        for (const [w, how] of alike) count += (doc.words[field].get(w) ?? 0) * how
        if (count) score += WEIGHTS[field] * (count * 2.2) / (count + 1.2 * (0.4 + 0.6 * doc.sizes[field] / averages[field]))
      }
      if (score) scores.push([doc.id, score])
    }
    // A word found in few files points to the right one; a word found everywhere does not.
    const rarity = Math.log(1 + (docs.length - scores.length + 0.5) / (scores.length + 0.5))
    for (const [id, score] of scores) totals.set(id, (totals.get(id) ?? 0) + weight * rarity * score)
  }
  return [...totals].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score)
}
