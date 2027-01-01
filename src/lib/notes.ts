/** What can be said about AI notes without asking Gemini, so that a skill is not lost because Gemini left it out. */
import { repoOf } from './github'
import type { AiNote, Item, NoteId } from './types'

/** Only in capitals: "ai" is a sound in songs and a word in several languages. */
const CAPITALS = /\bAI\b/
const NAMES = /\b(claude|codex|cursor|copilot|chatgpt|gpt|gemini|llms?|mcp|agents?|agentic|coding assistants?)\b/i
/** Words for what a skill is put into, or is. */
const INTO = /\b(skills?|plug-?ins?|mcp|extensions?|connectors?|custom gpts?|agents?|assistants?|claude code|codex|cursor|copilot)\b/i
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

/** A long prompt without an end was most likely cut off where the picture ends. */
const broken = (n: AiNote) => n.kind === 'prompt' && n.text.length > 60 && !/[.!?\u2026\u0964\u3002:;)\]}"'\u201d\u2019]\s*$/.test(n.text)

/** Programs that were taken for skills become a tool, and what they do a feature. A skill is known by the words around its name. */
export function sortOut(notes: AiNote[], text: string): AiNote[] {
  return joinNotes([], notes.flatMap((n): AiNote[] => {
    if (broken(n)) return [{ ...n, unsure: true }]
    if (n.kind !== 'skill' || n.was) return [n]
    const at = text.toLowerCase().indexOf(n.text.toLowerCase())
    const near = at < 0 ? '' : text.slice(Math.max(0, at - 150), at + n.text.length + 150)
    if (INTO.test(`${n.text} ${n.use ?? ''} ${near}`)) return [n]
    return [{ kind: 'tool', text: n.text, at: n.at, link: goodLink(n.link) }, ...(n.use ? [{ kind: 'feature' as const, text: `${n.text}: ${n.use}`, at: n.at }] : [])]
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
  const kind = INTO.test(text) ? 'skill' : 'tool'
  return joinNotes(notes, projectsIn(text).filter((p) => !known.has(repoOf(p.link)!.toLowerCase())).map((p) => ({ kind, text: p.name, link: p.link, use: plain(use).includes(plain(p.name)) ? use : undefined })))
}

/** True when the text speaks of AI or of a skill, and the notes say nothing about that. */
export const looksMissed = (notes: AiNote[], text: string) => aboutAI(text) && (!notes.length || (/\b(skills?|plugins?|mcp)\b/i.test(text) && !notes.some((n) => n.kind === 'skill')))
