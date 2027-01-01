import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/db', () => ({ db: {} }))
vi.mock('react', () => ({}))
const { goodLink, joinNotes, looksMissed, projectsIn, sortOut, withProjects } = await import('../src/lib/notes')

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

describe('an MCP server', () => {
  const text = 'Add the link mcp.cutter.com/mcp as an MCP server in your coding assistant. Cutter MCP server'
  it('is a tool, and what it does a feature, with its link', () => {
    const notes = [{ kind: 'skill' as const, text: 'Cutter MCP server', use: 'Cuts pauses and adds captions.', link: 'https://mcp.cutter.com/mcp' }]
    expect(sortOut(notes, text)).toMatchObject([{ kind: 'tool', text: 'Cutter MCP server', link: 'https://mcp.cutter.com/mcp' }, { kind: 'feature', text: 'Cutter MCP server: Cuts pauses and adds captions.', link: 'https://mcp.cutter.com/mcp' }])
    expect(sortOut([{ kind: 'tool', text: 'Cutter' }, ...notes], text).map((n) => n.kind)).toEqual(['tool', 'feature'])
  })
  it('is not the same as a skill that makes them', () => {
    expect(sortOut([{ kind: 'skill', text: 'mcp-builder', use: 'A Claude skill that builds MCP servers.' }], 'mcp-builder')).toMatchObject([{ kind: 'skill' }])
  })
})
it('install commands are no prompts, and a prompt that breaks off is unsure', () => {
  expect(sortOut([{ kind: 'prompt', text: 'npx --yes word-garden@latest init' }, { kind: 'prompt', text: 'Cut the pauses. Add captions and' }], '')).toMatchObject([{ text: 'Cut the pauses. Add captions and', unsure: true }])
})
it('a project is a skill when the file shows how to add it to an assistant, and else what it was listed as', () => {
  const link = 'https://github.com/example/word-garden'
  const other = { kind: 'tool' as const, text: 'cutter', link: 'https://github.com/example/cutter' }
  const text = 'npx --yes word-garden@latest init. Open it in your AI assistant. github.com/example/word-garden. Cuts are made with github.com/example/cutter, in Claude Code'
  expect(withProjects([{ kind: 'tool', text: 'Word Garden', link }, other], text, '')).toMatchObject([{ kind: 'skill', text: 'Word Garden', link }, other])
})
it('steps need no full stop to be whole', () => {
  expect(sortOut([{ kind: 'prompt', text: '1. Ambient lights to set the base 2. Main lights to give it shape 3. Shadows 4. Depth of field to finish the shot' }], '')[0].unsure).toBeUndefined()
})
it('the command that adds it is enough to know a skill, without any link', () => {
  const notes = [{ kind: 'tool' as const, text: 'Word Garden', at: 6 }, { kind: 'tool' as const, text: 'Cutter' }, { kind: 'feature' as const, text: 'Word Garden: turns lists into games' }]
  expect(sortOut(notes, 'Setup: npx --yes word-garden@latest init, then open it in your AI assistant. Cutter cuts.')).toMatchObject([{ kind: 'skill', text: 'Word Garden', use: 'Turns lists into games', at: 6 }, { kind: 'tool', text: 'Cutter' }, { kind: 'feature' }])
  expect(sortOut(notes, 'Setup: npx --yes word-garden@latest init')[0].kind).toBe('tool')
  // What is only mentioned next to the command is not added by it.
  expect(sortOut([{ kind: 'tool', text: 'Claude Code' }, { kind: 'tool', text: 'garden' }], 'Run npx skills add grower/garden-skill in Claude Code').map((n) => n.kind)).toEqual(['tool', 'skill'])
})
