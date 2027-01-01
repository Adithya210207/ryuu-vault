/** What can be said about AI notes without asking Gemini, so that a skill is not lost because Gemini left it out. */
import { repoOf } from './github'
import type { AiNote } from './types'

const AI = /\b(ai|claude|codex|cursor|copilot|chatgpt|gpt|gemini|llms?|mcp|agents?|agentic|coding assistants?)\b/i
const ADDED = /\b(skills?|plugins?|mcp|github)\b/i
/** "Word Garden" and "word-garden" are the same thing. */
const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** An address is often shown without its https://. */
export function goodLink(link?: string): string | undefined {
  try { const url = new URL(link!.trim().replace(/^(http:\/\/|(?!https:\/\/))/i, 'https://')); return url.hostname.includes('.') ? url.href : undefined } catch { return undefined }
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
  for (const raw of more) {
    const n = raw.kind === 'skill' ? { ...raw, use: raw.use?.trim() || undefined, link: goodLink(raw.link) } : { kind: raw.kind, text: raw.text, at: raw.at, unsure: raw.unsure }
    const at = notes.findIndex((o) => (o.kind === n.kind && (plain(o.text) === plain(n.text) || (n.kind === 'prompt' && plain(n.text).startsWith(plain(o.text))))) || (n.kind === 'skill' && o.kind === 'tool' && plain(o.text) === plain(n.text)) || (n.kind === 'tool' && o.kind === 'skill' && plain(o.text) === plain(n.text)))
    if (at < 0) notes.push(n)
    else if (n.kind === 'skill') notes[at] = { ...n, text: notes[at].text, use: notes[at].use ?? n.use, link: notes[at].link ?? n.link, at: notes[at].at ?? n.at }
    else if (n.kind === 'prompt' && n.text.length > notes[at].text.length) notes[at] = { ...n, at: notes[at].at ?? n.at }
  }
  return notes
}

/** In a file about AI, a project on GitHub is something to add to one's assistant. */
export function withProjects(notes: AiNote[], text: string, summary: string): AiNote[] {
  if (!AI.test(text)) return notes
  const use = summary.split(/(?<=[.!?])\s/)[0]
  const known = new Set(notes.flatMap((n) => repoOf(n.link)?.toLowerCase() ?? []))
  return joinNotes(notes, projectsIn(text).filter((p) => !known.has(repoOf(p.link)!.toLowerCase())).map((p) => ({ kind: 'skill', text: p.name, link: p.link, use: plain(use).includes(plain(p.name)) ? use : undefined })))
}

/** True when the text speaks of AI or of something to add to it, and the notes say nothing about that. */
export const looksMissed = (notes: AiNote[], text: string) => AI.test(text) && (!notes.length || (ADDED.test(text) && !notes.some((n) => n.kind === 'skill')))
