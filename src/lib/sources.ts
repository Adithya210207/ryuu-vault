/** Works out where a link comes from: its level-one folder, and a key that spots the same post twice. */

export type LinkKind = 'media' | 'song' | 'file'
export type Link = { url: string; kind: LinkKind; folder: string; key: string }

const FILE_FOLDERS: [RegExp, string][] = [
  [/\.(mp3|m4a|aac|flac|wav|ogg|opus)$/i, 'Audio'],
  [/\.(jpe?g|png|webp|gif|avif|heic)$/i, 'Images'],
  [/\.(mp4|mkv|webm|mov|m4v)$/i, 'Videos'],
  [/\.(pdf|docx?|pptx?|xlsx?|txt|md|epub|csv|zip|rar|7z)$/i, 'Documents'],
]

/** Folder names for sites whose address alone would look untidy. */
const SITES: Record<string, string> = {
  'x.com': 'X', 'twitter.com': 'X', 'facebook.com': 'Facebook', 'fb.watch': 'Facebook', 'tiktok.com': 'TikTok',
  'reddit.com': 'Reddit', 'redd.it': 'Reddit', 'vimeo.com': 'Vimeo', 'pinterest.com': 'Pinterest', 'pin.it': 'Pinterest',
  'linkedin.com': 'LinkedIn', 'threads.net': 'Threads', 'threads.com': 'Threads', 'twitch.tv': 'Twitch', 'dailymotion.com': 'Dailymotion',
}
const AUDIO_SITES = new Set(['soundcloud.com', 'bandcamp.com', 'music.youtube.com', 'podcasts.apple.com'])

/** Parts of an address that say who shared it, not what it is. */
const TRACKING = /^(utm_.*|igsh|igshid|si|feature|fbclid|gclid|ref|ref_src|s|t|share_id|pp)$/i

const isHost = (host: string, site: string) => host === site || host.endsWith(`.${site}`)

function plainKey(url: URL) {
  const kept = [...url.searchParams].filter(([name]) => !TRACKING.test(name)).sort(([a], [b]) => a.localeCompare(b))
  const query = new URLSearchParams(kept).toString()
  return `${url.hostname.replace(/^(www|m|mobile)\./, '')}${url.pathname.replace(/\/+$/, '')}${query && `?${query}`}`
}

export function readLink(raw: string): Link | undefined {
  let url: URL
  try { url = new URL(raw) } catch { return undefined }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  const host = url.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '')
  const parts = url.pathname.split('/').filter(Boolean)
  const link = (kind: LinkKind, folder: string, key: string, clean = url.href): Link => ({ url: clean, kind, folder, key })

  if (isHost(host, 'youtube.com') || host === 'youtu.be') {
    const short = parts[0] === 'shorts'
    const id = host === 'youtu.be' ? parts[0] : short || parts[0] === 'live' || parts[0] === 'embed' ? parts[1] : url.searchParams.get('v')
    if (id && /^[\w-]{11}$/.test(id)) {
      const folder = host === 'music.youtube.com' ? 'Audio' : short ? 'YouTube Shorts' : 'YouTube'
      // Rebuilt without its playlist, so sharing one video never fetches a hundred.
      return link('media', folder, `youtube:${id}`, short ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`)
    }
  }
  if (isHost(host, 'instagram.com')) {
    const at = parts.findIndex((p) => p === 'p' || p === 'reel' || p === 'reels' || p === 'tv')
    const id = at >= 0 ? parts[at + 1] : undefined
    if (id && id !== 'audio') {
      const post = parts[at] === 'p'
      return link('media', post ? 'Instagram Posts' : 'Instagram Reels', `instagram:${id}`, `https://www.instagram.com/${post ? 'p' : 'reel'}/${id}/`)
    }
  }
  if (host === 'open.spotify.com') {
    const at = parts.indexOf('track')
    const id = at >= 0 ? parts[at + 1] : undefined
    if (id) return link('song', 'Audio', `spotify:${id}`, `https://open.spotify.com/track/${id}`)
  }
  const file = FILE_FOLDERS.find(([ending]) => ending.test(url.pathname))
  if (file) return link('file', file[1], plainKey(url))
  if ([...AUDIO_SITES].some((site) => isHost(host, site))) return link('media', 'Audio', plainKey(url))
  const site = Object.keys(SITES).find((s) => isHost(host, s))
  return link('media', site ? SITES[site] : host, plainKey(url))
}

/** Finds every link in shared or pasted text, which often wraps the link in words. */
export function findLinks(text: string): Link[] {
  const found = new Map<string, Link>()
  for (const word of text.match(/https?:\/\/[^\s<>"']+|(?:www\.)[^\s<>"']+\.[^\s<>"']+/gi) ?? []) {
    const tidy = word.replace(/[)\],.;!]+$/, '')
    const link = readLink(/^https?:/i.test(tidy) ? tidy : `https://${tidy}`)
    if (link && !found.has(link.key)) found.set(link.key, link)
  }
  return [...found.values()]
}

/** Own files split three ways; anything that is not a song, video or photo is a document. */
/** Always shown in the library, in this order, also while empty. Others appear with their first file. */
export const MAIN_FOLDERS = ['YouTube', 'YouTube Shorts', 'Instagram Reels', 'Instagram Posts', 'Audio', 'My Songs', 'My Videos', 'My Posts']

export function ownFolder(mime: string, name: string): string {
  if (mime.startsWith('audio/')) return 'My Songs'
  if (mime.startsWith('video/')) return 'My Videos'
  if (mime.startsWith('image/')) return 'My Posts'
  const folder = FILE_FOLDERS.find(([ending]) => ending.test(name))?.[1]
  return folder === 'Audio' ? 'My Songs' : folder === 'Videos' ? 'My Videos' : folder === 'Images' ? 'My Posts' : 'Documents'
}
