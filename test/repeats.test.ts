import { describe, expect, it, vi } from 'vitest'
import type { AiNote, Item } from '../src/lib/types'

vi.mock('../src/lib/db', () => ({ db: {} }))
vi.mock('react', () => ({}))
const { cardsOf, filesOf, tidy } = await import('../src/lib/repeats')
const { missing, withChoices } = await import('../src/lib/notes')

const n = (kind: AiNote['kind'], text: string, more: Partial<AiNote> = {}): AiNote => ({ kind, text, ...more })
const file = (id: string, ...notes: AiNote[]) => ({ id, title: id, notes }) as Item
const all = (...files: Item[]) => cardsOf(files.flatMap((item) => item.notes.map((note) => ({ item, note }))))
const names = (cards: { note: AiNote }[]) => cards.map((c) => c.note.text)

describe('one file', () => {
  it('has a prompt once, also when a small word differs, and keeps the longer whole one', () => {
    const long = 'Make a game where a robot sorts crates and every weighing drains its battery.'
    expect(tidy([n('prompt', 'Make a game where the robot sorts crates, every weighing drains battery', { at: 4 }), n('prompt', long)])).toEqual([n('prompt', long, { at: 4 })])
    expect(tidy([n('prompt', long), n('prompt', long + ' And then the', { unsure: true })])).toEqual([n('prompt', long)])
  })
  it('keeps prompts that ask for something else', () => {
    for (const [a, b] of [['Make a red car on a wet road at night', 'Make a blue car on a wet road at night'], ['Add people walking on the busy street', 'Add no people walking on the busy street'], ['Draw a house with 3 windows and a door', 'Draw a house with 5 windows and a door'], ['Make the cat chase the dog home', 'Make the dog chase the cat home'],
      ['more realistic', 'realistic'], ['Portrait of a fisherman in soft light', 'Portrait of a fisherman in soft light 85mm'], ['Cut the pauses.', 'Add the music.']]) expect(tidy([n('prompt', a), n('prompt', b)])).toHaveLength(2)
  })
  it('has each word to use once, unless it is good for something else', () => {
    const bloom = n('prompt', 'Use the word “Bloom” to soften the sun.')
    expect(tidy([n('prompt', 'Use the word “bloom”.'), bloom, n('prompt', 'Use the word “Bloom” to soften the sun a little.')])).toHaveLength(1)
    expect(tidy([bloom, n('prompt', 'Use the word “Bloom” to make lamps glow.'), n('prompt', 'Use the word “Fog” to soften the sun.')])).toHaveLength(3)
    // Twice the same word is not two of the words that were announced.
    expect(missing('These 3 keywords', [bloom, n('prompt', 'Use the word “Bloom” to make lamps glow.'), n('prompt', 'Use the word “Fog”.')])).toContain('only 2 of them')
  })
  it('says what a skill is for only with the skill', () => {
    expect(tidy([n('skill', 'Word-Garden', { use: 'Grows words.' }), n('feature', 'Word Garden: grows words'), n('feature', 'Cutter: cuts pauses')])).toEqual([n('skill', 'Word-Garden', { use: 'Grows words.' }), n('feature', 'Cutter: cuts pauses')])
    expect(withChoices({ notes: [] }, [n('skill', 'Word Garden'), n('feature', 'Word Garden: grows words')])).toEqual([n('skill', 'Word Garden', { use: 'Grows words' })])
  })
  it('keeps what the user put there, and is left alone when there is nothing to do', () => {
    const mine = [n('skill', 'Word Garden', { use: 'Grows words.' }), n('feature', 'Word Garden: grows words', { was: { kind: 'prompt', text: 'x' } }), n('prompt', 'Hello'), n('prompt', 'Hello', { was: { kind: 'tool', text: 'Hello' } })]
    expect(tidy(mine)).toBe(mine)
  })
  it('shows what a tool does with the tool, and a feature without a tool by itself', () => {
    const link = 'https://cutter.example/'
    const cards = all(file('a', n('tool', 'Cutter', { link }), n('tool', 'Blue'), n('feature', 'Cutter: cuts pauses', { link }), n('feature', 'Dollmaker: makes dolls')))
    expect(cards.tool.map((c) => [c.note.text, c.lines, c.all.length])).toEqual([['Cutter', ['Cuts pauses'], 2], ['Blue', [], 1], ['Dollmaker', ['Makes dolls'], 1]])
  })
})

describe('all files together', () => {
  it('show a tool once, with every file that talks about it', () => {
    const { tool } = all(file('a', n('tool', 'Cutter', { at: 3 })), file('b', n('tool', 'Dollmaker')), file('c', n('tool', 'cutter MCP server', { link: 'https://mcp.cutter.example/mcp' })))
    expect(names(tool)).toEqual(['Cutter', 'Dollmaker'])
    expect(filesOf(tool[0]).map((m) => m.item.id)).toEqual(['a', 'c'])
    expect(tool[0].note.link).toBe('https://mcp.cutter.example/mcp')
  })
  it('know a tool by its short name only when that can be one thing', () => {
    expect(names(all(file('a', n('tool', 'Google Cutter'), n('tool', 'Doll AI')), file('b', n('tool', 'Cutter'), n('tool', 'Doll'))).tool)).toEqual(['Cutter', 'Doll'])
    expect(all(file('a', n('tool', 'Cutter 4'), n('tool', 'Cutter 5'), n('tool', 'Cutter'))).tool).toHaveLength(3)
    expect(all(file('a', n('tool', 'GPT-6'), n('tool', 'GPT-5'), n('tool', 'Claude'), n('tool', 'Claude Code'), n('tool', 'Google AI'), n('tool', 'Meta AI'))).tool).toHaveLength(6)
    expect(all(file('a', n('tool', 'Cutter', { link: 'https://github.com/a/cutter' })), file('b', n('tool', 'Cutter', { link: 'https://github.com/b/cutter' }))).tool).toHaveLength(2)
  })
  it('show what a tool does on its card, each thing once, and a file at the moment that is known', () => {
    const link = 'https://github.com/a/cutter'
    const { tool } = all(file('a', n('tool', 'Cutter', { link, at: 5 }), n('feature', 'Cutter: cuts pauses', { link })), file('b', n('feature', 'Cutter: cuts the pauses and adds captions')), file('c', n('feature', 'Cutter: translates speech')))
    expect(tool).toHaveLength(1)
    expect(tool[0].lines).toEqual(['Cuts the pauses and adds captions', 'Translates speech'])
    expect([tool[0].note.link, filesOf(tool[0]).map((m) => [m.item.id, m.note.at])]).toEqual([link, [['a', 5], ['b', undefined], ['c', undefined]]])
  })
  it('show a skill only under Skills, except where the user made it a tool', () => {
    const a = file('a', n('skill', 'Word-Garden', { use: 'Grows words.' }))
    const cards = all(a, file('b', n('tool', 'Word Garden'), n('feature', 'Word Garden: grows words')))
    expect(cards.tool).toEqual([])
    expect([filesOf(cards.skill[0]).length, cards.skill[0].lines]).toEqual([2, ['Grows words.']])
    expect(all(a, file('b', n('tool', 'Word Garden', { was: { kind: 'skill', text: 'Word Garden' } }))).tool).toHaveLength(1)
  })
  it('show a prompt and a word once, with what else the word is good for', () => {
    const { prompt } = all(file('a', n('prompt', 'Use the word “Normal maps” to add scales.'), n('prompt', 'Turn my desk into a tidy workspace.')), file('b', n('prompt', 'Use the word “normal map” to make rust look deep.'), n('prompt', 'Turn my desk into a tidy workspace')))
    expect(prompt.map((c) => [c.note.text, c.lines, filesOf(c).length])).toEqual([['Use the word “Normal maps” to add scales.', ['to make rust look deep.'], 2], ['Turn my desk into a tidy workspace.', [], 2]])
  })
  it('lose no note, in any language, and stay quick with thousands', () => {
    const many = Array.from({ length: 1500 }, (_, i) => file(`f${i}`, n('prompt', `Make picture ${i} of a garden with ${i % 7} trees and soft light`), n('prompt', i % 2 ? 'एक शांत बगीचा बनाओ' : 'ஒரு அமைதியான தோட்டம்'), n('tool', `Tool ${i % 300}x`), n('feature', `Tool ${i % 300}x: does thing ${i % 5}`)))
    const start = performance.now()
    const cards = all(...many)
    expect(performance.now() - start).toBeLessThan(4000)
    expect(Object.values(cards).flat().flatMap((c) => c.all)).toHaveLength(6000)
    expect([cards.tool.length, cards.prompt.length]).toEqual([300, 1502])
  })
})
