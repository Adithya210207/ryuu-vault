/** Turns titles, captions and summaries into file names that work on both Android and Windows. */

/** 70 letters stays under Android's 255-byte limit even in Tamil or Hindi, with room for " (10).mp4". */
const LONGEST = 70

const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}\u200D\uFE0F\u20E3]/gu
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i

/** Captions that say nothing about the file. */
const FILLER = [
  /^(videos?|photos?|posts?|reels?|images?|stor(y|ies)|audio|pictures?|repost|credits?)( (by|from|via) .*)?$/i,
  /^(please )?(follow|like|share|subscribe|comment|save)\b.*\b(more|follow|like|share|subscribe|comment|save|page|us|me|this)$/i,
  /^(link in bio|wait for (it|the end)|must watch|watch till (the )?end|no caption|untitled|unknown|na)$/i,
  /^(img|vid|dsc|pxl|screenshot|screen recording|whatsapp (image|video|audio))[\s_-]*[\d\s_.\-apmtw:()]*$/i,
  /^[\d\s_.-]+$/,
]

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function shorten(text: string, longest: number) {
  const letters = [...graphemes.segment(text)].map((s) => s.segment)
  // Counted in code points, because one Tamil or Hindi letter can be made of several.
  let size = 0
  let end = 0
  while (end < letters.length && size + [...letters[end]].length <= longest) size += [...letters[end++]].length
  if (end === letters.length) return text
  const cut = letters.slice(0, end).join('')
  const space = cut.lastIndexOf(' ')
  return space > longest / 2 ? cut.slice(0, space) : cut
}

function tidy(text: string) {
  return text
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(EMOJI, ' ')
    .replace(/(\s*#[\p{L}\p{M}\p{N}_]+)+\s*$/u, ' ')
    .replace(/#(?=[\p{L}\p{N}])/gu, '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,;!~_-]+|[\s.,;~_-]+$/g, '')
}

/** Safe name for a file or folder, or an empty string when nothing readable is left. */
export function safeName(text: string, longest = LONGEST): string {
  const name = shorten(tidy(text), longest).replace(/[\s.]+$/, '')
  return RESERVED.test(name) ? `${name}_` : name
}

/** The first line of a caption that really describes the file, if there is one. */
export function usefulName(...texts: (string | undefined)[]): string | undefined {
  for (const text of texts) {
    for (const line of (text ?? '').split(/\r?\n/)) {
      const name = safeName(line)
      if ((name.match(/\p{L}/gu)?.length ?? 0) >= 3 && !FILLER.some((f) => f.test(name))) return name
    }
  }
  return undefined
}

/** True for a title that is the start of a caption line too long for a name, so it breaks off halfway. */
export const brokenOff = (title: string, caption: string) => !!title && caption.split(/\r?\n/).some((line) => { const whole = tidy(line); return whole.length > title.length && whole.length > LONGEST && whole.startsWith(title) })

/** "Comment WORD and I'll send you the link": what people should do, not what is in the file. */
export const callsOut = (title: string) => {
  const plain = title.replace(/[\u2018\u2019]/g, "'")
  return /^(comment|type|dm|drop|write|say|send|follow|save|share|tag|like)\b.{0,60}\b(i'?ll|we'?ll|i will|we will) (send|show|dm|give|share|drop)\b/i.test(plain)
    || /^(comment|type|dm|drop|write) .{1,40}\b(to get|get the|for (the|a|my|our) (\w+ )?(link|files?|prompts?|guide|setup|list|code|template|pdf))\b/i.test(plain)
}

/** Library path for a file: source folder, theme, the folders inside that, name. Never one that is already taken. */
export function placeFor(folder: string, theme: string, name: string, ext: string, taken: (path: string) => boolean, part?: number, sub: string[] = []): string {
  const base = [folder, theme, ...sub].map((n) => safeName(n)).concat(name).join('/')
  const end = ext ? `.${ext.toLowerCase()}` : ''
  let path = part ? `${base} (${part})${end}` : `${base}${end}`
  for (let n = 2; taken(path); n++) path = part ? `${base} [${n}] (${part})${end}` : `${base} [${n}]${end}`
  return path
}
