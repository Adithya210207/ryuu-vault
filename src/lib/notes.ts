/** What can be said about AI notes without asking Gemini, so that a skill is not lost because Gemini left it out. */
import { repoOf } from './github'
import type { AiNote, Item, NoteId } from './types'

/** Only in capitals: "ai" is a sound in songs and a word in several languages. */
const CAPITALS = /\bAI\b/
const NAMES = /\b(claude|codex|cursor|copilot|chatgpt|gpt|gemini|llms?|mcp|agents?|agentic|coding assistants?)\b/i
/** Words for what a skill is put into, or is. */
const INTO = /\b(skills?|plug-?ins?|custom gpts?|agents?|assistants?|claude code|codex|cursor|copilot)\b/i
/** A server that an assistant connects to. The user counts what it does as a feature, and it as a tool. */
const isServer = (n: AiNote) => /\bmcp( server)?\s*$/i.test(n.text) || /^https:\/\/mcp\.|\/mcp\/?$/i.test(n.link ?? '')
const aboutAI = (text: string) => CAPITALS.test(text) || NAMES.test(text)
/** "Word Garden" and "word-garden" are the same thing. */
const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** An address is often shown without its https://. GitHub itself is no address of anything. */
export function goodLink(link?: string): string | undefined {
  try { const url = new URL(link!.trim().replace(/^(http:\/\/|(?!https:\/\/))/i, 'https://')); return url.hostname.includes('.') && !(/(^|\.)github\.com$/i.test(url.hostname) && !repoOf(url.href)) ? url.href : undefined } catch { return undefined }
}

/** The projects on GitHub whose address is in the text. One that is cut off is left out. */
export function projectsIn(text: string): { name: string; link: string }[] {
  const all = new Map<string, { name: string; link: string }>()
  for (const [whole] of text.matchAll(/github\.com\/[\w.-]+\/[\w.-]+\u2026?/gi)) {
    if (/(\u2026|\.\.)$/.test(whole)) continue
    const repo = repoOf(`https://${whole.replace(/\.$/, '')}`)
    if (repo && !all.has(repo.toLowerCase())) all.set(repo.toLowerCase(), { name: repo.split('/')[1], link: `https://github.com/${repo}` })
  }
  return [...all.values()]
}

/** Adds what is new. A tool that turns out to be a skill becomes one, and a prompt that broke off is replaced by the whole one. */
export function joinNotes(old: AiNote[], more: AiNote[]): AiNote[] {
  const notes = [...old]
  for (const given of more) {
    // "owner/project" is an address; the name is the last part.
    const raw = given.kind !== 'prompt' && /^[\w.-]+\/[\w.-]+$/.test(given.text) ? { ...given, text: given.text.split('/')[1] } : given
    const n = raw.kind === 'skill' ? { ...raw, use: raw.use?.trim() || undefined, link: goodLink(raw.link) } : { kind: raw.kind, text: raw.text, at: raw.at, unsure: raw.unsure, ...(goodLink(raw.link) ? { link: goodLink(raw.link) } : {}) }
    const at = notes.findIndex((o) => (o.kind === n.kind && (plain(o.text) === plain(n.text) || (n.kind === 'prompt' && plain(n.text).startsWith(plain(o.text))))) || (n.kind === 'skill' && o.kind === 'tool' && plain(o.text) === plain(n.text)) || (n.kind === 'tool' && o.kind === 'skill' && plain(o.text) === plain(n.text)))
    if (at < 0) notes.push(n)
    else if (n.kind === 'skill') notes[at] = { ...n, text: notes[at].text, use: notes[at].use ?? n.use, link: notes[at].link ?? n.link, at: notes[at].at ?? n.at }
    else if (n.kind === 'tool' && notes[at].kind === 'tool' && n.link) notes[at] = { ...notes[at], link: notes[at].link ?? n.link }
    else if (n.kind === 'prompt' && n.text.length > notes[at].text.length) notes[at] = { ...n, at: notes[at].at ?? n.at }
  }
  return notes
}

/** Commands that install something: that is no recipe for making anything. */
export const SETUP = /\b(npx|npm (i|install|init)|pip3? install|git clone|brew install)\b/i
/** A long prompt without an end was most likely cut off where the picture ends. */
const broken = (n: AiNote) => n.kind === 'prompt' && (/\b(and|or|the|a|an|to|with|of|in|for|from|so)\s*$/i.test(n.text) || (n.text.length > 60 && !/\n|(^|\s)1\. /.test(n.text)) && !/[.!?\u2026\u0964\u3002:;)\]}"'\u201d\u2019]\s*$/.test(n.text))

/** True when the file shows the command that adds this to an assistant, such as "npx skills add owner/name" or "/plugin install name". */
function isAdded(name: string, text: string): boolean {
  const wanted = plain(name)
  if (wanted.length < 4 || !INTO.test(text)) return false
  return [...text.matchAll(/(?:npx|npm (?:i|install|init)|plugin (?:install|marketplace add)|skills? add)\s+([^\n]{1,120})/gi)].some(([, rest]) =>
    // Only what the command itself names: its next few words, without version and owner.
    rest.split(/\s+/).slice(0, 4).some((word) => [wanted, `${wanted}skill`, `${wanted}skills`].includes(plain(word.replace(/(.)@[\w.-]+$/, '$1').split('/').pop()!))))
}

/** Programs that were taken for skills become a tool, and what they do a feature. A skill is known by the words around its name. */
export function sortOut(notes: AiNote[], text: string): AiNote[] {
  const nameOf = (n: AiNote) => plain((n.kind === 'feature' ? n.text.split(':')[0] : n.text).replace(/\bmcp( server)?\b/gi, ''))
  return joinNotes([], notes.flatMap((n): AiNote[] => {
    // A command to install something is no prompt.
    if (n.kind === 'prompt' && !n.was && n.text.length < 90 && SETUP.test(n.text)) return []
    if (broken(n)) return [{ ...n, unsure: true }]
    if (n.kind === 'tool' && !n.was && !isServer(n) && isAdded(n.text, text)) {
      const does = notes.find((o) => o.kind === 'feature' && nameOf(o) === nameOf(n))?.text.replace(/^[^:]*:\s*/, '')
      return [{ ...n, kind: 'skill', use: does && does[0].toUpperCase() + does.slice(1) }]
    }
    if (n.kind !== 'skill' || n.was) return [n]
    const at = text.toLowerCase().indexOf(n.text.toLowerCase())
    const near = at < 0 ? '' : text.slice(Math.max(0, at - 150), at + n.text.length + 150)
    const own = `${n.text} ${n.use ?? ''}`
    if (!isServer({ ...n, link: goodLink(n.link) }) && INTO.test(`${own} ${near}`)) return [n]
    const link = goodLink(n.link)
    const known = (kind: AiNote['kind']) => notes.some((o) => o.kind === kind && nameOf(o) === nameOf(n))
    return [...(known('tool') ? [] : [{ kind: 'tool' as const, text: n.text, at: n.at, link }]), ...(n.use ? [{ kind: 'feature' as const, text: `${n.text}: ${n.use}`, at: n.at, link }] : [])]
  }))
}

const sameNote = (a: NoteId, b: NoteId) => a.kind === b.kind && (plain(a.text) === plain(b.text) || (a.kind === 'prompt' && plain(a.text).length > 20 && plain(b.text).startsWith(plain(a.text).slice(0, 40))))
/** What the user moved stays where they put it, and what they removed stays away, whatever Gemini finds. */
export function withChoices(item: Pick<Item, 'notes' | 'dropped'>, fresh: AiNote[]): AiNote[] {
  const own = item.notes.filter((n) => n.was)
  const gone = [...(item.dropped ?? []), ...own.flatMap((n) => [n.was!, { kind: n.kind, text: n.text }])]
  return [...own, ...fresh.filter((n) => !n.was && !gone.some((g) => sameNote(g, n)))]
}

/** In a file about AI assistants, a project on GitHub is something to add to one's own. Elsewhere it is a tool. */
export function withProjects(notes: AiNote[], text: string, summary: string): AiNote[] {
  if (!aboutAI(text)) return notes
  const use = summary.split(/(?<=[.!?])\s/)[0]
  const known = new Set(notes.flatMap((n) => repoOf(n.link)?.toLowerCase() ?? []))
  return joinNotes(notes, projectsIn(text).flatMap((p): AiNote[] => {
    const repo = repoOf(p.link)!.toLowerCase()
    const server = /\bmcp(-server)?$/i.test(p.name)
    const added = !server && isAdded(p.name, text)
    if (known.has(repo) && !added) return []
    const at = text.toLowerCase().indexOf(`github.com/${repo}`)
    const near = text.slice(Math.max(0, at - 150), at + repo.length + 161)
    const said = text.split(/[.!?\n]/).some((line) => INTO.test(line) && plain(line).includes(plain(p.name)))
    return [{ kind: added || (!server && (said || INTO.test(near))) ? 'skill' : 'tool', text: p.name, link: p.link, use: plain(use).includes(plain(p.name)) ? use : undefined }]
  }))
}

/** True when the text speaks of AI or of a skill, and the notes say nothing about that. */
export const looksMissed = (notes: AiNote[], text: string) => aboutAI(text) && (!notes.length || (/\b(skills?|plugins?)\b/i.test(text) && !notes.some((n) => n.kind === 'skill')))
