import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/db', () => ({ db: {} }))
vi.mock('react', () => ({}))
const { addMissed, asSkill, goodLink, joinNotes, leftOut, looksMissed, maybeSkills, missing, pluginsOut, projectsIn, sortOut, withChoices, withoutPieces, withProjects } = await import('../src/lib/notes')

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

describe('a plugin that only its command names', () => {
  const text = 'My Claude Code plugin. Word Garden plugin\n/plugin install word-garden@example'
  const claude = { kind: 'tool' as const, text: 'Claude Code' }
  it('becomes a tool, called the way the file writes it', () => {
    expect(withProjects([claude], text, '')).toMatchObject([claude, { kind: 'tool', text: 'Word Garden' }])
    expect(withProjects([claude], 'Claude Code: claude plugin install example/word-garden', '')).toMatchObject([claude, { kind: 'tool', text: 'word-garden' }])
  })
  it('is not added when a note already names it, when it is cut off, or when it is no command', () => {
    for (const own of [{ kind: 'tool' as const, text: 'Word Garden plugin' }, { kind: 'skill' as const, text: 'Word-Garden', use: 'x' }]) expect(withProjects([own], text, '')).toEqual([own])
    expect(withProjects([claude], 'Claude Code /plugin install word-gar…', '')).toEqual([claude])
    expect(withProjects([claude], 'Claude Code: open the plugin install page', '')).toEqual([claude])
  })
})
it('a word after "plugin install" in a sentence is no plugin', () => {
  const claude = { kind: 'tool' as const, text: 'Claude Code' }
  for (const text of ['Claude Code: type /plugin install followed by the name', 'Claude plugin install process', 'Claude plugin install karo bhai']) expect(withProjects([claude], text, '')).toEqual([claude])
})
describe('advertising', () => {
  const left = (text: string) => sortOut([{ kind: 'prompt', text }], text).length
  it('is no prompt', () => {
    for (const t of ["Comment FOREST and I'll send you all 12 prompts", "Type FOREST in the comments and I'll send you the guide", 'Follow for more prompts', 'Follow my page for daily tips', 'DM me for the prompt file', 'Link in bio for the full guide']) expect([t, left(t)]).toEqual([t, 0])
    expect(addMissed([], [{ kind: 'prompt', text: "Comment FOREST and I'll send you all 12 prompts" }])).toEqual([])
  })
  it('is not a request that begins with the same word', () => {
    for (const t of ['Follow this format for every answer.', 'Follow these rules to write my essay.', 'Comment the code and show me the bugs.']) expect([t, left(t)]).toEqual([t, 1])
  })
})
it('words to use that begin alike are words of their own', () => {
  const notes = ['Cinematic', 'Cinematic lighting', 'Depth', 'Depth of field'].map((w) => ({ kind: 'prompt' as const, text: `Use the word \u201c${w}\u201d.` }))
  expect(withoutPieces(joinNotes([], notes))).toHaveLength(4)
})
it('a word the owner took away stays away when its use is told differently', () => {
  const item = { notes: [], dropped: [{ kind: 'prompt' as const, text: 'Use the word \u201cFog\u201d to fill the valley.' }] }
  expect(withChoices(item, [{ kind: 'prompt', text: 'Use the word \u201cFog\u201d to hide the far trees.' }, { kind: 'prompt', text: 'Use the word \u201cFog machine\u201d to cover the stage.' }])).toMatchObject([{ text: 'Use the word \u201cFog machine\u201d to cover the stage.' }])
})
it('skills of the last reading come along only with proof', () => {
  const old = [{ kind: 'skill' as const, text: 'Word Garden', link: 'https://github.com/x/word-garden' }, { kind: 'skill' as const, text: 'Sketchpad' }, { kind: 'skill' as const, text: 'Cutter', link: 'https://github.com/x/cutter' }]
  expect(leftOut(old, [{ kind: 'tool', text: 'Cutter' }], 'Claude Code skills: Word Garden, Sketchpad and Cutter').map((n) => n.text)).toEqual(['Word Garden'])
  expect(leftOut(old, [], 'Claude Code skills, all new')).toEqual([])
})
describe('a second look at the text alone', () => {
  const first = [{ kind: 'prompt' as const, text: '1. Open the app and tap Task. 2. Send your topic.', at: 9 }, { kind: 'tool' as const, text: 'Cutter' }, { kind: 'feature' as const, text: 'Cutter: trims the video' }]
  const second = [{ kind: 'prompt' as const, text: '1. Open the app. 2. Tap Task. 3. Then send the topic you have.' }, { kind: 'tool' as const, text: 'Photo Album' }, { kind: 'feature' as const, text: 'Cutter: does the trimming' }, { kind: 'skill' as const, text: 'Word Garden' }]
  it('adds the skill that was missing, but not the same steps in other words or every app on the screen', () => {
    const notes = addMissed(first, second)
    expect(notes.slice(0, 3)).toEqual(first)
    expect(notes.slice(3)).toMatchObject([{ kind: 'skill', text: 'Word Garden' }])
  })
  it('fills what is still empty, and completes a prompt that broke off', () => {
    expect(addMissed([], second)).toHaveLength(4)
    expect(addMissed([first[1]], second).map((n) => n.kind)).toEqual(['tool', 'prompt', 'skill'])
    expect(addMissed([{ kind: 'prompt', text: 'Make a game where I pick the' }], [{ kind: 'prompt', text: 'Make a game where I pick the colour.' }])).toMatchObject([{ text: 'Make a game where I pick the colour.' }])
  })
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

describe('a tool whose project on GitHub the file shows', () => {
  const text = 'You need an AI coding assistant like Claude Code. growers / Word-Garden, garden.example, 50 / 100, and/or'
  const notes = [{ kind: 'tool' as const, text: 'Word Garden', link: 'https://garden.example/' }, { kind: 'tool' as const, text: 'Claude Code' }, { kind: 'feature' as const, text: 'Word Garden: turns lists into games' }]
  it('is found by the heading of its page too, and never takes an assistant for one', () => {
    expect(maybeSkills(notes, text).map((m) => m.repo)).toEqual(['growers/Word-Garden'])
    expect(maybeSkills([{ kind: 'tool', text: 'Claude Code', link: 'https://github.com/a/claude-code' }, { kind: 'tool', text: 'Cutter' }], text)).toEqual([])
    expect(maybeSkills(notes, 'growers / Word-Garden without any such thing')).toEqual([])
  })
  it('becomes a skill with its address and what it does', () => {
    expect(asSkill(notes, notes[0], 'growers/Word-Garden', text)[0]).toMatchObject({ kind: 'skill', text: 'Word Garden', use: 'Turns lists into games', link: 'https://github.com/growers/Word-Garden', found: true })
  })
})

describe('a plugin', () => {
  const skill = (text: string, use?: string, link?: string) => ({ kind: 'skill' as const, text, use, link })
  it('is a tool, and what it is for is a feature', () => {
    const text = 'Add the Word Garden plugin to Claude Code.'
    const out = [{ kind: 'tool', text: 'Word Garden' }, { kind: 'feature', text: 'Word Garden: Grows words.' }]
    expect(sortOut([skill('Word Garden', 'Grows words.')], text)).toMatchObject(out)
    expect(pluginsOut([skill('Word Garden', 'Grows words.')], text)).toMatchObject(out)
    expect(pluginsOut([skill('Word Garden')], 'In Claude Code type /plugin install word-garden@shop')).toMatchObject([{ kind: 'tool' }])
  })
  it('is not every skill in a file that also speaks of plugins', () => {
    for (const text of ['The Word Garden skill for Claude. Plugins come later.', 'Claude plugins are great. npx skills add me/word-garden', 'Use the Word Garden skill. /plugin install word-garden', '5 free Claude skills: 1. Word Garden /plugin marketplace add me/word-garden', 'For Claude Code: Word Garden and Cutter plugin']) {
      const notes = [skill('Word Garden', 'Grows words.')]
      expect(pluginsOut(notes, text)).toBe(notes)
    }
  })
  it('stays where the user put it', () => {
    const notes = [{ ...skill('Word Garden plugin'), was: { kind: 'tool' as const, text: 'Word Garden plugin' } }]
    expect(pluginsOut(notes, '')).toBe(notes)
  })
  it('does not become a skill again because of its project on GitHub', () => {
    expect(maybeSkills([{ kind: 'tool', text: 'Word Garden', link: 'https://github.com/me/word-garden' }], 'The Word Garden plugin for Claude Code')).toEqual([])
    expect(withProjects([], 'The word-garden plugin for Claude Code: github.com/me/word-garden', '')).toMatchObject([{ kind: 'tool' }])
  })
})
it('a skill that is installed as a plugin in a file about skills is still found', () => {
  expect(sortOut([{ kind: 'tool', text: 'Word Garden' }], '5 free Claude skills: /plugin marketplace add me/word-garden')).toMatchObject([{ kind: 'skill' }])
  expect(pluginsOut([{ kind: 'skill', text: 'Word Garden', use: 'Checks your plugin code.' }], '')).toMatchObject([{ kind: 'skill' }])
})
describe('what is known to be missing', () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: 'prompt' as const, text: `Use the word “${i}”.` }))
  it('is a list that is announced and not there', () => {
    expect(missing('These 12 magic keywords change everything', [])).toBe('It names 12 keywords to use, but they are not in Prompts yet.')
    expect(missing('Ask for ten techniques', words(9))).toBe('It names 10 techniques to use, but only 9 of them are in Prompts.')
    expect(missing('Stop saying that. Ask for these 10 things instead', [{ kind: 'prompt', text: 'please' }])).toBe('It names 10 things to use, but they are not in Prompts yet.')
    expect(missing('Use five words', words(1))).toBe('It names 5 words to use, but only 1 of them is in Prompts.')
  })
  it('is everything after the moment where the notes stop', () => {
    expect(missing('', words(1), 14.2, 64)).toBe('The notes stop at 0:14 of 1:04. What comes after may be missing.')
  })
  it('is nothing when all is there, or when nothing is known', () => {
    for (const [about, notes, at, of] of [['12 keywords, and 12 PROMPTS for you', words(12), 40, 47], ['In three words: it is great', [], 0, 0], ['A 1000 words essay, two words', [], 0, 0], ['Many words of prompts', [], 30, 47], ['I did 10 things today. Ask me.', [], 0, 0], ['', [], 0, 47], ['', [], 5, 12]] as const) expect(missing(about, [...notes], at, of)).toBeUndefined()
  })
})
it('nothing comes from an offer such as "comment FOREST and I will send you all 12 prompts"', () => {
  const said = 'Make it scary won\'t fix it. Translucency lets sunlight through the leaves. Comment FOREST and I\'ll send you all 12 prompts. Follow for more.'
  const notes = ['Use the word \u201cTranslucency\u201d to let sunlight through the leaves.', 'Use the word \u201cForest\u201d to get all 12 prompts.', 'Comment FOREST and I\'ll send you all 12 prompts.'].map((text) => ({ kind: 'prompt' as const, text }))
  expect(sortOut(notes, said).map((n) => n.text)).toEqual([notes[0].text])
  expect(missing(said, [notes[0]])).toBeUndefined()
  expect(sortOut([notes[0]], 'Just type Translucency, and the light comes through.')).toHaveLength(1)
  // A prompt about comments is a real one.
  expect(sortOut([{ kind: 'prompt', text: 'Write a comment for every function and show me the file.' }], said)).toHaveLength(1)
})
