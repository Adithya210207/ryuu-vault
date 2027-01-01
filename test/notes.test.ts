import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/db', () => ({ db: {} }))
vi.mock('react', () => ({}))
const { goodLink, joinNotes, looksMissed, projectsIn, withProjects } = await import('../src/lib/notes')

describe('projects on GitHub in the text', () => {
  it('are found with and without https, once each', () => {
    expect(projectsIn('GAME github.com/example/Word-Garden example/ Word-Garden, see https://github.com/Example/word-garden.')).toEqual([{ name: 'Word-Garden', link: 'https://github.com/example/Word-Garden' }])
  })
  it('are left out when the address is cut off or leads to no project', () => {
    expect(projectsIn('github.com/example/Word-Ga… github.com/example/Wor... github.com/topics/games github.com/example')).toEqual([])
  })
  it('become skills in a file about AI, whatever Gemini left out', () => {
    const text = 'You tell your AI coding assistant what you want. github.com/example/Word-Garden'
    expect(withProjects([], text, 'Word Garden turns lists into games. It is free.')).toEqual([{ kind: 'skill', text: 'Word-Garden', use: 'Word Garden turns lists into games.', link: 'https://github.com/example/Word-Garden' }])
    expect(withProjects([], 'A tidy script. github.com/example/tidy', '')).toEqual([])
  })
  it('give a skill its link and turn a tool into a skill, without doubles', () => {
    const text = 'Claude Code github.com/example/Word-Garden'
    for (const kind of ['tool', 'skill'] as const) {
      const notes = withProjects([{ kind, text: 'Word Garden', at: 5 }], text, '')
      expect(notes).toHaveLength(1)
      expect(notes[0]).toMatchObject({ kind: 'skill', text: 'Word Garden', at: 5, link: 'https://github.com/example/Word-Garden' })
      expect(withProjects(notes, text, '')).toEqual(notes)
    }
  })
})

it('a project on GitHub that is not for an assistant is a tool, with its link', () => {
  expect(withProjects([], 'Made with AI. github.com/example/dollmaker', '')).toMatchObject([{ kind: 'tool', text: 'dollmaker', link: 'https://github.com/example/dollmaker' }])
})
it('a prompt that broke off is replaced by the whole one', () => {
  expect(joinNotes([{ kind: 'prompt', text: 'Make a game where I pick the', at: 21 }], [{ kind: 'prompt', text: 'Make a game where I pick the colour.' }])).toEqual([{ kind: 'prompt', text: 'Make a game where I pick the colour.', at: 21, unsure: undefined }])
})
it('only real web addresses count as links', () => {
  expect(['github.com', 'https://github.com/', 'https://github.com/example'].map(goodLink)).toEqual([undefined, undefined, undefined])
  expect(['none', '', undefined].map(goodLink)).toEqual([undefined, undefined, undefined])
  expect(goodLink('example.com/a')).toBe('https://example.com/a')
})
it('asks for a second look only where something may be missing', () => {
  expect(looksMissed([], 'Boil the water')).toBe(false)
  expect(looksMissed([], 'enna thandi ai ai, ya Ali')).toBe(false)
  expect(looksMissed([], 'Ask your AI assistant')).toBe(true)
  expect(looksMissed([{ kind: 'tool', text: 'Claude' }], 'Install this Claude skill')).toBe(true)
  expect(looksMissed([{ kind: 'tool', text: 'Claude' }], 'Ask Claude')).toBe(false)
})
