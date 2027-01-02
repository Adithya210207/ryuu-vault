/** What can be said about AI notes without asking Gemini, so that a skill is not lost because Gemini left it out. */
import { repoOf } from './github'
import { countWords, tidy } from './repeats'
import type { AiNote, Item, NoteId } from './types'

/** Only in capitals: "ai" is a sound in songs and a word in several languages. */
const CAPITALS = /\bAI\b/
const NAMES = /\b(claude|codex|cursor|copilot|chatgpt|gpt|gemini|llms?|mcp|agents?|agentic|coding assistants?)\b/i
/** Words for what a skill is put into, or is. */
const INTO = /\b(skills?|custom gpts?|agents?|assistants?|claude code|codex|cursor|copilot)\b/i
/** A server that an assistant connects to. The user counts what it does as a feature, and it as a tool. */
const isServer = (n: AiNote) => /\bmcp( server)?\s*$/i.test(n.text) || /^https:\/\/mcp\.|\/mcp\/?$/i.test(n.link ?? '')
/** The user counts a plugin as a tool: one that is called so by its own name, by what it is, or right next to its name. What the file calls a skill stays one. */
export function isPlugin(n: Pick<AiNote, 'text' | 'use' | 'link'>, text: string): boolean {
  const own = `${n.text} ${repoOf(n.link)?.split('/')[1] ?? ''}`
  const words = n.text.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (/\bskills?\b/i.test(`${own} ${n.use ?? ''}`) || !words.length) return false
  if (/\bplug-?ins?\b/i.test(own) || /^((an?|the) ([\w-]+ ){0,4})?plug-?in\b/i.test(n.use ?? '')) return true
  const name = words.join('[\\s_-]*')
  // "Word Garden and Cutter plugin" speaks of Cutter only.
  const near = (kind: string) => new RegExp(`(^|[^\\p{L}\\p{N}])(${name}["'\u201d\u2019]? (is an? )?((?!and |or |with |plus |as |has |for )[\\w-]+ ){0,2}${kind}s?|${kind} (called |named )?["'\u201c\u2018]?${name})(?![\\p{L}\\p{N}])`, 'iu').test(text)
  if (near('skill')) return false
  // Skills are installed with the same command, so it only counts where nobody speaks of skills.
  return near('plug-?in') || (!/\bskills?\b/i.test(text) && new RegExp(`plugin (install|marketplace add) +([\\w.-]+/)?${name}(?![\\p{L}\\p{N}])`, 'iu').test(text))
}
const aboutAI = (text: string) => CAPITALS.test(text) || NAMES.test(text)
/** "Word Garden" and "word-garden" are the same thing. */
export const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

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

/** The assistants themselves: others are added to them, they are not added to anything. */
export const ASSISTANT = /^(claude|claudecode|claudedesktop|chatgpt|codex|openaicodex|chatgptcodex|cursor|copilot|githubcopilot|gemini|geminicli|antigravity|googleantigravity|windsurf|cline|gpt.*)$/
/** Assistants that take skills, named in a file. Needed when GitHub only says that a project is about agents. */
export const CODING = /\b(claude code|codex|cursor|copilot|coding[- ](assistants?|agents?))\b/i
/** Tools whose GitHub project the file shows, as an address or as "owner / name" on its page, in a file that speaks of an assistant. GitHub then tells whether they are skills. */
export function maybeSkills(notes: AiNote[], text: string): { note: AiNote; repo: string }[] {
  if (!INTO.test(text)) return []
  const shown = [...text.matchAll(/(?:^|[\s(,|/])([A-Za-z\d][\w-]{1,38}) ?\/ ?([A-Za-z\d][\w.-]{2,60})/g)].map(([, owner, name]) => ({ owner, name: name.replace(/[.]+$/, '') }))
  return notes.filter((n) => n.kind === 'tool' && !n.was && !isServer(n) && !isPlugin(n, text) && plain(n.text).length > 3 && !ASSISTANT.test(plain(n.text))).flatMap((note) => {
    const own = repoOf(note.link)
    const seen = shown.find((r) => plain(r.name) === plain(note.text) && !/^(www|https?|github\.com)$/i.test(r.owner))
    const repo = own ?? (seen && `${seen.owner}/${seen.name}`)
    return repo ? [{ note, repo }] : []
  })
}
/** The tool as a skill, with what it does as its use. */
export function asSkill(notes: AiNote[], note: AiNote, repo: string, text: string): AiNote[] {
  const does = notes.find((o) => o.kind === 'feature' && plain(o.text.split(':')[0]) === plain(note.text))?.text.replace(/^[^:]*:\s*/, '')
  const given = new RegExp(`github\\.com/${repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(text)
  return notes.map((n) => (n === note ? { ...n, kind: 'skill', use: does && does[0].toUpperCase() + does.slice(1), link: `https://github.com/${repo}`, ...(given ? {} : { found: true }) } : n))
}

/** "Depth" and "Depth of field" are two words to use, and neither is a piece of the other. */
const wordIn = (n: NoteId) => plain(/^Use the word \u201c(.+?)\u201d/.exec(n.text)?.[1] ?? '')
const otherWord = (a: NoteId, b: NoteId) => !!wordIn(a) && !!wordIn(b) && wordIn(a) !== wordIn(b)

/** Adds what is new. A tool that turns out to be a skill becomes one, and a prompt that broke off is replaced by the whole one. */
export function joinNotes(old: AiNote[], more: AiNote[]): AiNote[] {
  const notes = [...old]
  for (const given of more) {
    // "owner/project" is an address; the name is the last part.
    const raw = given.kind !== 'prompt' && /^[\w.-]+\/[\w.-]+$/.test(given.text) ? { ...given, text: given.text.split('/')[1] } : given
    const n = raw.kind === 'skill' ? { ...raw, use: raw.use?.trim() || undefined, link: goodLink(raw.link) } : { kind: raw.kind, text: raw.text, at: raw.at, unsure: raw.unsure, ...(goodLink(raw.link) ? { link: goodLink(raw.link) } : {}) }
    const at = notes.findIndex((o) => (o.kind === n.kind && (plain(o.text) === plain(n.text) || (n.kind === 'prompt' && !otherWord(o, n) && plain(n.text).startsWith(plain(o.text))))) || (n.kind === 'skill' && o.kind === 'tool' && plain(o.text) === plain(n.text)) || (n.kind === 'tool' && o.kind === 'skill' && plain(o.text) === plain(n.text)))
    if (at < 0) notes.push(n)
    else if (n.kind === 'skill') notes[at] = { ...n, text: notes[at].text, use: notes[at].use ?? n.use, link: notes[at].link ?? n.link, at: notes[at].at ?? n.at }
    else if (n.kind === 'tool' && notes[at].kind === 'tool' && n.link) notes[at] = { ...notes[at], link: notes[at].link ?? n.link }
    else if (n.kind === 'prompt' && n.text.length > notes[at].text.length) notes[at] = { ...n, at: notes[at].at ?? n.at }
  }
  return notes
}

/** What a second look at the text alone may add: skills, and lists that are still empty. The first look saw the pictures too, so the same steps in other words, or every app on a screen that was shown, are not taken from the second. */
export function addMissed(old: AiNote[], more: AiNote[], text = ''): AiNote[] {
  more = more.filter((n) => n.kind !== 'prompt' || !isOffer(n, text))
  const has = (...kinds: AiNote['kind'][]) => old.some((n) => kinds.includes(n.kind))
  const [prompts, tools] = [has('prompt'), has('tool', 'feature', 'skill')]
  // A prompt that broke off may still be replaced by the whole one.
  const whole = (n: AiNote) => old.some((o) => o.kind === 'prompt' && plain(n.text).startsWith(plain(o.text)))
  return joinNotes(old, more.filter((n) => n.kind === 'skill' || (n.kind === 'prompt' ? !prompts || whole(n) : !tools)))
}

/** Without the prompts that are only a piece of a longer one. */
export const withoutPieces = (notes: AiNote[]) => notes.filter((n) => n.kind !== 'prompt' || !!n.was || plain(n.text).length < 8
  || !notes.some((o) => o.kind === 'prompt' && o !== n && !otherWord(o, n) && plain(o.text).length > plain(n.text).length && plain(o.text).includes(plain(n.text))))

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

const nameOf = (n: AiNote) => plain((n.kind === 'feature' ? n.text.split(':')[0] : n.text).replace(/\bmcp( server)?\b/gi, ''))
/** A skill that is none: a tool, and what it is used for is a feature of it. */
function asTool(notes: AiNote[], n: AiNote): AiNote[] {
  const link = goodLink(n.link)
  const known = (kind: AiNote['kind']) => notes.some((o) => o.kind === kind && nameOf(o) === nameOf(n))
  return [...(known('tool') ? [] : [{ kind: 'tool' as const, text: n.text, at: n.at, link }]), ...(n.use && !known('feature') ? [{ kind: 'feature' as const, text: `${n.text}: ${n.use}`, at: n.at, link }] : [])]
}
/** Plugins among the skills of a file that was read before. The same list when there are none. */
export function pluginsOut(notes: AiNote[], text: string): AiNote[] {
  const wrong = (n: AiNote) => n.kind === 'skill' && !n.was && isPlugin(n, text)
  return notes.some(wrong) ? notes.flatMap((n) => (wrong(n) ? asTool(notes, n) : [n])) : notes
}
/** "Comment FOREST and I'll send you all 12 prompts": an offer, and nothing of what the file is about. */
const OFFER = /\b(i|we)(['\u2019]?ll| will)? send you\b|\b(comment|dm|message me)\b.{0,80}\b(send|show|get|give|dm|link|prompts?|files?|guide)\b|\b(follow|subscribe)\b.{0,20}\b(for|to)\b|\blink in (my |the )?bio\b/i
const withoutOffers = (text: string) => text.split(/(?<=[.!?\n])/).filter((s) => !OFFER.test(s)).join('')
/** The words people are asked to write in a comment. */
const passwords = (text: string) => new Set([...text.matchAll(/\b(?:comment|dm)(?: me)?(?: the word)? ["'\u201c\u2018]?([\p{L}\p{N}]{2,20})["'\u201d\u2019]?(?= (?:and|to|for|below|if)\b|[,.!])/giu)].map(([, w]) => plain(w)))
/** "Follow this format for every answer", "Comment the code and show me the bugs": these are asked of an AI. */
const REQUEST = /^(?:follow|comment) (?:the|this|these|those|my|each|every|all)\b(?! (?:word|page|account|channel|profile|series)\b)(?!.*\b(?:bio|send you|dm you|for (?:more|part|daily|tips)|to get (?:the|my|all))\b)/i
const isOffer = (n: AiNote, text: string) => OFFER.test(n.text) && n.text.length < 120 && !REQUEST.test(n.text) && (/^(comment|dm|message me|follow|subscribe|link)\b/i.test(n.text) || /\b(comments?|below)\b.*\b(i|we)(['\u2019]?ll| will)? (send|dm) you\b/i.test(n.text)) || passwords(text).has(plain(/^Use the word \u201c(.+?)\u201d/.exec(n.text)?.[1] ?? '-'))

/** Programs that were taken for skills become a tool, and what they do a feature. A skill is known by the words around its name. */
export function sortOut(notes: AiNote[], text: string): AiNote[] {
  return joinNotes([], notes.flatMap((n): AiNote[] => {
    // A command to install something is no prompt.
    if (n.kind === 'prompt' && !n.was && n.text.length < 90 && SETUP.test(n.text)) return []
    if (n.kind === 'prompt' && !n.was && isOffer(n, text)) return []
    if (broken(n)) return [{ ...n, unsure: true }]
    if (n.kind === 'tool' && !n.was && !isServer(n) && !isPlugin(n, text) && isAdded(n.text, text)) {
      const does = notes.find((o) => o.kind === 'feature' && nameOf(o) === nameOf(n))?.text.replace(/^[^:]*:\s*/, '')
      return [{ ...n, kind: 'skill', use: does && does[0].toUpperCase() + does.slice(1) }]
    }
    if (n.kind !== 'skill' || n.was) return [n]
    const at = text.toLowerCase().indexOf(n.text.toLowerCase())
    const near = at < 0 ? '' : text.slice(Math.max(0, at - 150), at + n.text.length + 150)
    const own = `${n.text} ${n.use ?? ''}`
    if (!isServer({ ...n, link: goodLink(n.link) }) && !isPlugin(n, text) && INTO.test(`${own} ${near}`)) return [n]
    return asTool(notes, n)
  }))
}

/** Skills of the last reading that the new one says nothing about, neither as a skill nor as a tool. Only those with proof: a page on GitHub or the command that adds them, and a name that still stands in the text. */
export function leftOut(old: AiNote[], fresh: AiNote[], text: string): AiNote[] {
  const known = fresh.filter((n) => n.kind !== 'prompt').map(nameOf).filter((k) => k.length > 3)
  const stands = (name: string) => new RegExp(`(?<![\\p{L}\\p{N}])${name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).join('[\\s_-]*')}(?![\\p{L}\\p{N}])`, 'iu').test(text)
  return sortOut(old.filter((n) => n.kind === 'skill' && !n.was && nameOf(n).length > 3 && !known.some((k) => k.includes(nameOf(n)) || nameOf(n).includes(k))
    && (!!repoOf(n.link) || isAdded(n.text, text)) && stands(n.text)), text).filter((n) => n.kind === 'skill')
}

const sameNote = (a: NoteId, b: NoteId) => a.kind === b.kind && (plain(a.text) === plain(b.text) || (a.kind === 'prompt' && (wordIn(a) ? wordIn(a) === wordIn(b) : plain(a.text).length > 20 && plain(b.text).startsWith(plain(a.text).slice(0, 40)))))
/** What the user moved stays where they put it, and what they removed stays away, whatever Gemini finds. */
export function withChoices(item: Pick<Item, 'notes' | 'dropped'>, fresh: AiNote[]): AiNote[] {
  const own = item.notes.filter((n) => n.was)
  const gone = [...(item.dropped ?? []), ...own.flatMap((n) => [n.was!, { kind: n.kind, text: n.text }])]
  return tidy([...own, ...fresh.filter((n) => !n.was && !gone.some((g) => sameNote(g, n)))])
}

/** Plugins whose own command is in the text, such as "/plugin install word-garden", and that no note names: each becomes a tool, called the way the file writes it. */
function withPlugins(notes: AiNote[], text: string): AiNote[] {
  const known = notes.map(nameOf)
  const names = [...text.matchAll(/(?:\/plugin install +(?=\S*[-_/@])|\b(?:claude|codex) plugin install +(?=\S*[/@]))([\w./-]*[\w-])(?![\w\u2026/-]|\.[\w.])/gi)].map(([, name]) => name.split('/').pop()!)
  return joinNotes(notes, names.filter((name) => plain(name).length > 3 && !known.some((k) => k.length > 3 && (k.includes(plain(name)) || plain(name).includes(k)))).map((name): AiNote => {
    const written = text.match(new RegExp(`(?<![\\p{L}\\p{N}/_-])${name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')}(?![\\p{L}\\p{N}_-])`, 'iu'))?.[0]
    return { kind: 'tool', text: written ?? name }
  }))
}

/** In a file about AI assistants, a project on GitHub is something to add to one's own. Elsewhere it is a tool. */
export function withProjects(notes: AiNote[], text: string, summary: string): AiNote[] {
  if (!aboutAI(text)) return notes
  notes = withPlugins(notes, text)
  const use = summary.split(/(?<=[.!?])\s/)[0]
  const known = new Set(notes.flatMap((n) => repoOf(n.link)?.toLowerCase() ?? []))
  return joinNotes(notes, projectsIn(text).flatMap((p): AiNote[] => {
    const repo = repoOf(p.link)!.toLowerCase()
    const server = /\bmcp(-server)?$/i.test(p.name) || isPlugin({ text: p.name, link: p.link }, text)
    const added = !server && isAdded(p.name, text)
    if (known.has(repo) && !added) return []
    const at = text.toLowerCase().indexOf(`github.com/${repo}`)
    const near = text.slice(Math.max(0, at - 150), at + repo.length + 161)
    const said = text.split(/[.!?\n]/).some((line) => INTO.test(line) && plain(line).includes(plain(p.name)))
    return [{ kind: added || (!server && (said || INTO.test(near))) ? 'skill' : 'tool', text: p.name, link: p.link, use: plain(use).includes(plain(p.name)) ? use : undefined }]
  }))
}

/** True when the text speaks of AI or of a skill, and the notes say nothing about that. */
export const looksMissed = (notes: AiNote[], text: string) => aboutAI(text) && (!notes.length || (/\bskills?\b/i.test(text) && !notes.some((n) => n.kind === 'skill')))

const COUNTS = ['three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
/** "12 magic keywords" and "ask for these 10 things", but not "in three words". */
const LISTS = new RegExp(`(?<!\\b(?:in|of|about|over|under) )\\b(\\d{1,2}|${COUNTS.join('|')})\\s+(?:(?!of\\b|in\\b|and\\b)[\\w-]+\\s+)?(keywords|words|terms|techniques|prompts)\\b|\\b(?:ask|prompt|tell|say|type|write)\\b[^.!?\\n]{0,25}?\\b(\\d{1,2}|${COUNTS.join('|')}) (things)\\b`, 'gi')
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
/** What can be known to be missing from a file that shows how something is made: a list it announces, or everything after a certain moment. Never a guess. */
export function missing(about: string, notes: AiNote[], reached = 0, seconds = 0): string | undefined {
  const prompts = notes.filter((n) => n.kind === 'prompt')
  const words = countWords(prompts)
  const lists = [...withoutOffers(about).matchAll(LISTS)].flatMap(([, a, b, c, d]) => {
    const [count, what] = [a ?? c, b ?? d]
    const many = Number(count) || COUNTS.indexOf(count.toLowerCase()) + 3
    const found = /prompts/i.test(what) ? prompts.length : words
    return many >= 3 && many <= 30 && found < many ? [{ many, found, what: what.toLowerCase() }] : []
  }).sort((a, b) => b.many - a.many)
  if (lists.length) return `It names ${lists[0].many} ${lists[0].what} to use, but ${lists[0].found ? `only ${lists[0].found} of them ${lists[0].found === 1 ? 'is' : 'are'}` : 'they are not'} in Prompts${lists[0].found ? '' : ' yet'}.`
  return seconds >= 20 && seconds <= 600 && reached > 0 && reached < seconds / 2 ? `The notes stop at ${clock(reached)} of ${clock(seconds)}. What comes after may be missing.` : undefined
}
