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
export type SavedFile = { path: string; mime: string; size: number; hash: string; /** Only for a file on the phone, whose name is not sent along. */ ending?: string }
export const LINKED = 'linked:'
/** On the laptop: a file that is on the phone, as PHONE, the item's id and the number of the file. */
export const PHONE = 'phone:'
export const onThePhone = (item: { files: { path: string }[] }) => !!item.files[0]?.path.startsWith(PHONE)
export const isLinked = (file: { path: string }) => file.path.startsWith(LINKED)

/** Something about AI found in a file. `at` is in seconds. */
export type NoteId = { kind: 'prompt' | 'tool' | 'feature' | 'skill'; text: string }
/** `was` is there once the user has moved it: what it was before, so that reading the file again does not bring that back. */
export type AiNote = { was?: NoteId; kind: 'prompt' | 'tool' | 'feature' | 'skill'; text: string; at?: number; unsure?: boolean; /** What a skill is for, and where it can be found. */ use?: string; link?: string; /** The link was not in the file: Ryuu found the project by its name. */ found?: boolean }

export type SongChoice = { url: string; title: string; channel: string; seconds: number }

export type Item = {
  id: string
  /** Same key means same post, however the link was written. */
  key: string
  url?: string
  folder: string
  theme: string
  /** The folder inside the theme, and the one inside that. */
  sub?: string[]
  /** True once the user has chosen the folder inside the theme, or none: never moved within the theme after that. */
  kept?: boolean
  /** A new theme Gemini would like, waiting for the user's yes. */
  suggested?: string
  kind: Kind
  title: string
  /** One of the user's favourites. */
  starred?: boolean
  /** True once the user has typed their own title: never renamed automatically after that. */
  named?: boolean
  /** True once the user has chosen its folder or theme: never moved automatically after that. */
  placed?: boolean
  creator?: string
  seconds?: number
  summary: string
  tags: string[]
  /** The tags that came from Gemini, so that reading again replaces these and keeps the user's. */
  given?: string[]
  notes: AiNote[]
  files: SavedFile[]
  /** When its preview picture was made. The picture is kept apart, so a long list stays light. */
  pictured?: number
  private?: boolean
  /** Stands in for a private file while those are locked: nothing of the real one is in it. */
  masked?: boolean
  status: Status
  problem?: string
  /** The themes there were when Gemini last chose one, so a file in Other is looked at again when there are new ones. */
  judged?: string
  /** True once its text was looked through for AI notes a second time, or needs no second look. */
  noted?: number
  /** What is known to be missing from its AI notes, in plain words. */
  check?: string
  /** AI notes the user removed. */
  dropped?: NoteId[]
  /** How carefully it was read: see READING. Missing for files read before that was counted. */
  read?: number
  /** The user wants it read again, with what they said is wrong; empty when they gave no reason. */
  again?: string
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

/** Kept apart from the item because it is long and only search needs it. `parts` is a long recording written down so far; `raw` is Gemini's whole answer as it came, so that better rules can be tried on it without asking again. */
export type Texts = { id: string; caption: string; transcript: string; onScreen: string; parts?: string[]; raw?: string }

export type Proposal = { type: 'theme' | 'rename' | 'tag'; itemId: string; value: string; state: 'asked' | 'done' | 'declined' }
export type Message = { role: 'user' | 'ryuu'; text: string; items?: string[]; proposals?: Proposal[]; at: number }
export type Thread = { id: string; title: string; messages: Message[]; updated: number }

/** A new folder or theme whose fitting files still have to be found. `seen` and `was` are what has been done so far. */
export type Check = { kind: 'folder' | 'theme'; name: string; songs?: boolean; seen?: string[]; was?: Moved['was'] }
/** What was moved into it, and where each file was before. */
export type Moved = { kind: Check['kind']; name: string; was: { id: string; folder: string; theme: string; sub?: string[] }[] }

export const UNSORTED = 'Unsorted'
/** Not a theme but a view: the starred files of one level-one folder, wherever in it they are. */
export const FAVOURITES = 'Favourites'
export const FIRST_THEMES = [
  'AI & Tech', 'Design & Art', 'Photography & Video', 'Business & Money', 'Education', 'Health & Fitness', 'Food',
  'Travel', 'Music', 'Comedy & Entertainment', 'Fashion & Beauty', 'Motivation', 'Other',
]
/** Songs have themes of their own, which no other file uses. */
export const FIRST_SONG_THEMES = [
  'Love Songs', 'Motivational Songs', 'Sad Songs', 'Party & Dance', 'Chill & Lo-fi', 'Devotional Songs', 'Friendship Songs', 'Rap & Hip-Hop', 'Instrumental', 'Other',
]
