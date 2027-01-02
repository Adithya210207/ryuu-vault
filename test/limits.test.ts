import { describe, expect, it } from 'vitest'
import { backAt, nextDay, notesOf, wordOf } from '../src/lib/gemini'
import { withoutPieces } from '../src/lib/notes'

const at = (iso: string) => Date.parse(iso)
const now = at('2027-01-01T20:00:00Z')
describe('when a limit comes back', () => {
  it('is midnight in California for the daily one, in winter and summer', () => {
    expect(nextDay(now)).toBe(at('2027-01-02T08:02:00Z'))
    expect(nextDay(at('2027-07-01T06:59:00Z'))).toBe(at('2027-07-01T07:02:00Z'))
    expect(backAt('"quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier", "retryDelay": "34s"', 0, now)).toBe(nextDay(now))
  })
  it('is told apart in the words Google uses now', () => {
    // Word for word what Google answered in January 2027, apart from the numbers.
    const said = (what: string, wait: string) => `{"error":{"message":"Rate limit exceeded for model gemini-3.5-flash-lite (limit: ${what} on Free Tier). Please retry in ${wait} or upgrade your tier at https://aistudio.google.com/rate-limit.","code":"too_many_requests"}}`
    expect(backAt(said('250000 input tokens per minute', '25s'), 0, now)).toBe(now + 26_000)
    expect(backAt(said('15 requests per minute', '58s'), 0, now)).toBe(now + 59_000)
    expect(backAt(said('500 requests per day', '23h17m19s'), 0, now)).toBe(nextDay(now))
  })
  it('is the time Google gives for the short ones', () => {
    expect(backAt('"retryDelay": "34s"', 0, now)).toBe(now + 35_000)
    expect(backAt('Please retry in 1h2m3.5s.', 0, now)).toBe(now + 1000 + 3_723_500)
    expect(backAt('Please retry in 250ms', 0, now)).toBe(now + 1250)
  })
  it('is tried less and less often when Google gives no time', () => {
    expect([0, 1, 2, 3, 9].map((n) => (backAt('Resource has been exhausted', n, now) - now) / 60_000)).toEqual([1, 5, 30, 60, 60])
    expect(backAt('', 9, at('2027-01-02T07:50:00Z'))).toBe(at('2027-01-02T08:02:00Z'))
  })
})

describe('a word to use in a prompt', () => {
  it('reads as a sentence, however the verb comes', () => {
    const use = (to: string) => wordOf('Fog', to).replace('Use the word \u201cFog\u201d', '').trim()
    expect(['lets light through the leaves.', 'To make them sway', 'catches your tires', 'carries the sound', 'has more depth', 'dress the car', 'focus the eye', 'now it moves', ''].map(use)).toEqual(
      ['to let light through the leaves.', 'to make them sway.', 'to catch your tires.', 'to carry the sound.', 'to have more depth.', 'to dress the car.', 'to focus the eye.', ': now it moves.', '.'])
  })
})

describe('prompts that came in pieces', () => {
  const prompts = (f: Parameters<typeof notesOf>[0]) => notesOf(f).filter((n) => n.kind === 'prompt').map((n) => n.text)
  it('are one prompt again, and what a tool is there for is none', () => {
    const lines = ['What if the moon were made of glass?', 'Style: flat paper shapes, deep blue sky', 'Show me the plan first'].map((text) => ({ text, seconds: 31, good: true }))
    expect(prompts({ tools: [{ text: 'Cutter' }], prompts: [{ text: 'Cutter for the cuts', seconds: 20 }, ...lines] })).toEqual([lines.map((l) => l.text).join('\n')])
  })
  it('stay apart when they are a list of prompts', () => {
    const two = [{ text: 'Forest: a path at dawn', seconds: 3 }, { text: 'City: a street at night', seconds: 3 }]
    expect(prompts({ prompts: two })).toHaveLength(2)
  })
  it('keep the steps when the words are only parts of a prompt', () => {
    const prompt = 'Draw a moon of glass with a deep blue sky and flat paper shapes around it'
    expect(prompts({ prompts: [{ text: prompt }], steps: '1. Open it. 2. Ask.', keywords: ['glass', 'deep blue sky', 'flat paper shapes'].map((word) => ({ word, to: 'style it' })) })).toEqual([prompt, '1. Open it. 2. Ask.'])
  })
  const five = ['Translucency', 'L-systems', 'Fog', 'Decals', 'Bloom'].map((word) => ({ word, to: 'make the forest better' }))
  const only = (...prompts: { text: string; good?: boolean }[]) => notesOf({ prompts, keywords: five }).filter((n) => n.kind === 'prompt' && !n.text.startsWith('Use the word')).map((n) => n.text)
  it('next to a list of words: a short one that was really used stays, jokes do not', () => {
    expect(only({ text: 'Create a 3D forest chase', good: true })).toEqual(['Create a 3D forest chase'])
    expect(only({ text: 'Fog over a forest at dawn with light from behind', good: true })).toHaveLength(1)
    expect(only({ text: 'make it realistic', good: true })).toEqual([])
    expect(only({ text: 'go back', good: true }, { text: 'please', good: true }, { text: 'add some mud', good: true })).toEqual([])
    expect(only({ text: 'go back', good: false }, { text: 'no, further back', good: true })).toEqual([])
  })
  it('no useful word is lost: not a long one, nor one that only repeats itself', () => {
    const words = notesOf({ keywords: [...five.slice(0, 2), { word: 'Fog', to: 'add fog' }, { word: 'flat shapes, deep blue sky, soft light from behind', to: 'set the style' }] }).map((n) => n.text)
    expect(words).toContain('Use the word “Fog”.')
    expect(words).toContain('flat shapes, deep blue sky, soft light from behind')
    expect(words).toHaveLength(4)
  })
  it('leave only the whole one', () => {
    const notes = ['Show me the plan first', 'A glass moon. Show me the plan first.'].map((text) => ({ kind: 'prompt' as const, text }))
    expect(withoutPieces(notes)).toEqual([notes[1]])
  })
})
