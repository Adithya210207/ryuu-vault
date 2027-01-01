import type { Loose } from './native'

export type Kind = 'video' | 'photo' | 'audio' | 'document'

/**
 * waiting: in line · downloading · sorting: Gemini is reading it · ready
 * unsorted: saved, but Gemini could not be used yet · choose: song needs the user to pick · failed: nothing saved
 */
export type Status = 'waiting' | 'downloading' | 'sorting' | 'ready' | 'unsorted' | 'choose' | 'failed'

/**
 * `path` is inside the library folder. An own file stays where the user keeps it, and its path is then
 * LINKED followed by its full address on the device. Ryuu only ever reads such a file.
 */
export type SavedFile = { path: string; mime: string; size: number; hash: string }
export const LINKED = 'linked:'
/** On the laptop: a file that is on the phone, as PHONE, the item's id and the number of the file. */
export const PHONE = 'phone:'
export const onThePhone = (item: { files: { path: string }[] }) => !!item.files[0]?.path.startsWith(PHONE)
export const isLinked = (file: { path: string }) => file.path.startsWith(LINKED)

/** Something about AI found in a file. `at` is in seconds. */
export type AiNote = { kind: 'prompt' | 'tool' | 'feature'; text: string; at?: number; unsure?: boolean }

export type SongChoice = { url: string; title: string; channel: string; seconds: number }

export type Item = {
  id: string
  /** Same key means same post, however the link was written. */
  key: string
  url?: string
  folder: string
  theme: string
  /** A new theme Gemini would like, waiting for the user's yes. */
  suggested?: string
  kind: Kind
  title: string
  /** True once the user has typed their own title: never renamed automatically after that. */
  named?: boolean
  /** True once the user has chosen its folder or theme: never moved automatically after that. */
  placed?: boolean
  creator?: string
  seconds?: number
  summary: string
  tags: string[]
  notes: AiNote[]
  files: SavedFile[]
  /** When its preview picture was made. The picture is kept apart, so a long list stays light. */
  pictured?: number
  private?: boolean
  status: Status
  problem?: string
  /** The themes there were when Gemini last chose one, so a file in Other is looked at again when there are new ones. */
  judged?: string
  /** How often Gemini's limit stopped this file; the others then go first. */
  tries?: number
  choices?: SongChoice[]
  want?: Want
  /** An own file that is not in the list of files yet. */
  incoming?: Loose
  added: number
  /** When anything about it last changed, so the laptop knows what to ask for again. */
  changed?: number
}

/** What to fetch from a link. `parts` are the chosen items of a multi-item post, counted from 1. */
export type Want = { audioOnly?: boolean; parts?: number[] }

/** Kept apart from the item because it is long and only search needs it. `parts` is a long recording written down so far. */
export type Texts = { id: string; caption: string; transcript: string; onScreen: string; parts?: string[] }

export type Proposal = { type: 'theme' | 'rename' | 'tag'; itemId: string; value: string; state: 'asked' | 'done' | 'declined' }
export type Message = { role: 'user' | 'ryuu'; text: string; items?: string[]; proposals?: Proposal[]; at: number }
export type Thread = { id: string; title: string; messages: Message[]; updated: number }

/** A new folder or theme whose fitting files still have to be found. `seen` and `was` are what has been done so far. */
export type Check = { kind: 'folder' | 'theme'; name: string; seen?: string[]; was?: Moved['was'] }
/** What was moved into it, and where each file was before. */
export type Moved = { kind: Check['kind']; name: string; was: { id: string; folder: string; theme: string }[] }

export const UNSORTED = 'Unsorted'
export const FIRST_THEMES = [
  'AI & Tech', 'Design & Art', 'Photography & Video', 'Business & Money', 'Education', 'Health & Fitness', 'Food',
  'Travel', 'Music', 'Comedy & Entertainment', 'Fashion & Beauty', 'Motivation', 'Other',
]
