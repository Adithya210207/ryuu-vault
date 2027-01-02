/** Nothing twice in AI Notes: what says the same is one note in a file, and one card for all files that say it. */
import { repoOf } from './github'
import type { AiNote, Item } from './types'

const key = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}+#]/gu, '')
/** "Cutter MCP server" and "Cutter (by Example)" are Cutter. */
export const nameKey = (name: string) => key(name.replace(/\s*\([^)]*\)\s*$/, '').replace(/[\s_-]+mcp([\s_-]+server)?$/i, '')) || key(name)
/** The same name without its maker, its version, or an "AI" or "skill" at the end. Counts only when the short name is used as well, and for one thing only. */
const shortNames = (name: string) => [name.replace(/^(google|openai|anthropic|microsoft|adobe|meta|github)['\u2019s]*[\s_-]+/i, ''), name.replace(/[\s-]+v?\d+(\.\d+)*$/i, ''), name.replace(/[\s_.-]+ai$/i, ''), name.replace(/([a-z])AI$/, '$1'), name.replace(/[\s_-]+skills?$/i, '')]
  .filter((s) => s !== name).map(nameKey).filter((s) => s.length > 2)

const FILLER = /^(the|a|an|to|of|and|or|it|its|this|that|is|are|as|for|in|on|with|by|from|so|please|you|your|be|can|used?)$/
const words = (text: string) => (text.toLowerCase().replace(/['\u2019]/g, '').match(/[\p{L}\p{M}\p{N}+#]+/gu) ?? []).filter((w) => !FILLER.test(w)).map((w) => (w.length > 4 ? w.replace(/s$/, '').replace(/(ing|ed|e)$/, '') : w))
const NOT = /^(no|not|never|without|dont|doesnt|isnt|remove)$/
/** Two prompts that differ in a few small words only. Another number, another thing or a "no" makes another prompt. */
function samePrompt(a: string[], b: string[]): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (!short.length || (short.length < 4 && short.length !== long.length) || short.length < long.length * 0.8) return false
  let at = 0
  const more = long.filter((w) => { if (w === short[at]) { at++; return false } return true })
  return at === short.length && !more.some((w) => NOT.test(w) || /\d/.test(w))
}
/** Two lines about the same thing, where one tells hardly anything the other does not. */
function sameUse(a: string, b: string): boolean {
  const [x, y] = [words(a), words(b)]
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  return !short.length || short.filter((w) => long.includes(w)).length >= short.length * 0.6
}
/** Each line once; of two that say the same the one that says more. */
const once = (lines: string[]) => lines.reduce<string[]>((all, line) => {
  const at = all.findIndex((l) => sameUse(l, line))
  return at < 0 ? [...all, line] : words(line).length > words(all[at]).length ? all.map((l, i) => (i === at ? line : l)) : all
}, [])

/** "Use the word “Bloom” to soften the sun." as the word and what it is good for. */
const KEYWORD = /^Use the word \u201c(.+?)\u201d[:.]?\s*([\s\S]*)$/
const keywordOf = (n: AiNote) => { const [, word, use] = (n.kind === 'prompt' && KEYWORD.exec(n.text)) || []; return word ? { word: nameKey(word).replace(/s$/, ''), use } : undefined }
/** How many different words there are to use. */
export const countWords = (notes: AiNote[]) => new Set(notes.flatMap((n) => keywordOf(n)?.word ?? [])).size

/** A feature is written as "Cutter: cuts pauses". */
function parts(n: AiNote): { name: string; does: string } {
  const [, name, does] = ((n.kind === 'feature' || n.was?.kind === 'feature') && /^(.{2,60}?):\s+([\s\S]+)$/.exec(n.text)) || [, n.text, n.use ?? '']
  return { name: name!, does: does! }
}
const upper = (s: string) => s && s[0].toUpperCase() + s.slice(1)

/** One file's notes without repeats. What the user put somewhere stays. */
export function tidy(notes: AiNote[]): AiNote[] {
  const skills = new Map(notes.filter((n) => n.kind === 'skill').map((n) => [nameKey(n.text), n]))
  const does = new Map(notes.filter((n) => n.kind === 'feature').map((n) => [nameKey(parts(n).name), parts(n).does]))
  const kept: AiNote[] = []
  for (const n of notes) {
    // What a skill is for stands with the skill.
    if (n.kind === 'feature' && !n.was && skills.has(nameKey(parts(n).name))) continue
    if (n.kind === 'skill' && !n.use && does.get(nameKey(n.text))) { kept.push({ ...n, use: upper(does.get(nameKey(n.text))!) }); continue }
    if (n.kind === 'prompt' && !n.was) {
      const word = keywordOf(n)
      const at = kept.findIndex((o) => {
        if (o.kind !== 'prompt' || o.was) return false
        const other = keywordOf(o)
        return word || other ? word?.word === other?.word && sameUse(word!.use, other!.use) : key(o.text) === key(n.text) || samePrompt(words(o.text), words(n.text))
      })
      if (at >= 0) { if (better(n, kept[at])) kept[at] = { ...n, at: kept[at].at ?? n.at }; continue }
    }
    kept.push(n)
  }
  return kept.length === notes.length && kept.every((n, i) => n === notes[i]) ? notes : kept
}
/** A whole prompt before one that broke off, then the longer one. */
const better = (a: AiNote, b: AiNote) => (!!a.unsure === !!b.unsure ? a.text.length > b.text.length : !a.unsure)

export type Mine = { item: Item; note: AiNote }
/** One thing, with everything the files say about it. `all` holds the notes it stands for. */
export type Card = { note: AiNote; lines: string[]; all: Mine[] }

const sameLink = (a?: string, b?: string) => !a || !b || (repoOf(a) ?? a).toLowerCase() === (repoOf(b) ?? b).toLowerCase()
/** A tool may be shown with its website here and its project there. Two different projects are two tools. */
const fits = (a: AiNote, b: AiNote) => sameLink(a.link, b.link) || (a.kind !== 'skill' && b.kind !== 'skill' && !(repoOf(a.link) && repoOf(b.link)))

function named(all: Mine[]): Card[] {
  type Group = Card & { name: string }
  const join = (g: Group, m: Mine[], lines: string[]) => {
    g.all.push(...m); g.lines = once([...g.lines, ...lines])
    for (const { note } of m) g.note = { ...g.note, link: g.note.link ?? note.link, found: g.note.link ? g.note.found : note.found, unsure: g.note.unsure && note.unsure }
  }
  let groups: Group[] = []
  const byName = new Map<string, Group[]>()
  for (const m of all) {
    const { name, does } = parts(m.note)
    const same = byName.get(nameKey(name)) ?? []
    const old = same.find((g) => fits(g.note, m.note))
    if (old) { join(old, [m], does ? [upper(does)] : []); continue }
    const group = { name, note: { ...m.note, text: name }, lines: does ? [upper(does)] : [], all: [m] }
    groups.push(group); byName.set(nameKey(name), [...same, group])
  }
  for (const [short, [to, other]] of byName) {
    const longer = groups.filter((g) => g !== to && shortNames(g.name).includes(short))
    if (other || longer.length !== 1 || !groups.includes(to) || !fits(to.note, longer[0].note)) continue
    join(to, longer[0].all, longer[0].lines)
    groups = groups.filter((g) => g !== longer[0])
  }
  return groups
}

function prompts(all: Mine[]): Card[] {
  const cards: (Card & { words: string[] })[] = []
  const byText = new Map<string, Card & { words: string[] }>()
  for (const m of all) {
    const word = keywordOf(m.note)
    const text = word ? `word ${word.word}` : key(m.note.text) || m.note.text
    const own = word ? [] : words(m.note.text)
    const old = byText.get(text) ?? (word ? undefined : cards.find((c) => samePrompt(c.words, own)))
    if (!old) { const card = { note: m.note, lines: word?.use ? [word.use] : [], all: [m], words: own }; cards.push(card); byText.set(text, card); continue }
    old.all.push(m)
    if (!word) { if (better(m.note, old.note)) old.note = m.note } else if (word.use) { if (!old.lines.length) old.note = m.note; old.lines = once([...old.lines, word.use]) }
  }
  // The first use stands in the sentence itself.
  return cards.map(({ note, lines, all }) => ({ note, lines: keywordOf(note) ? lines.filter((l) => !sameUse(l, keywordOf(note)!.use)) : [], all }))
}

/** One note for each file, if possible one that knows the moment. */
export const filesOf = (card: Card) => [...new Map([...card.all].reverse().sort((a, b) => Number(a.note.at !== undefined) - Number(b.note.at !== undefined)).map((m) => [m.item.id, m])).values()].sort((a, b) => card.all.findIndex((m) => m.item.id === a.item.id) - card.all.findIndex((m) => m.item.id === b.item.id))
/** What is shown: a tool and its features are one card, so a list of features would only name the tools again. */
export type Shown = Exclude<AiNote['kind'], 'feature'>
/** Everything as cards, each thing once. A tool that is a skill elsewhere stands with the skills. */
export function cardsOf(all: Mine[]): Record<Shown, Card[]> {
  const of = (kind: AiNote['kind']) => all.filter((m) => m.note.kind === kind)
  const skills = named(of('skill'))
  const tools = named([...of('tool'), ...of('feature')]).filter((c) => {
    const skill = c.all.some((m) => m.note.was) ? undefined : skills.find((s) => nameKey(s.note.text) === nameKey(c.note.text) && (sameLink(s.note.link, c.note.link) || !repoOf(c.note.link)))
    if (skill) { skill.all.push(...c.all); skill.lines = once([...skill.lines, ...c.lines]) }
    return !skill
  })
  const most = (cards: Card[]) => [...cards].sort((a, b) => filesOf(b).length - filesOf(a).length)
  return { prompt: prompts(of('prompt')), tool: most(tools), skill: most(skills) }
}
