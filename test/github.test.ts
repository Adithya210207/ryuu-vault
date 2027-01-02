import { beforeEach, expect, it, vi } from 'vitest'

const misc = vi.hoisted(() => new Map<string, unknown>())
vi.mock('../src/lib/db', () => ({ db: { get: async (_: string, k: string) => misc.get(k), put: async (_: string, k: string, v: unknown) => { misc.set(k, v) } } }))
vi.mock('react', () => ({}))
const { findProject, forAssistants, skillBy, theOne } = await import('../src/lib/github')
const repo = (full_name: string, stargazers_count: number, description = 'A skill for Claude') => ({ full_name, name: full_name.split('/')[1], stargazers_count, description, topics: [] })
beforeEach(() => misc.clear())

it('takes a project only when the name can mean no other', () => {
  expect(theOne('Word Garden', [repo('a/word-garden-skill', 9000), repo('b/word-garden', 400), repo('c/awesome-word-garden', 50_000)])?.full_name).toBe('a/word-garden-skill')
  // Two that could be meant, one hardly known, one that has nothing to do with AI, and one that is only similar.
  expect(theOne('tidy', [repo('a/tidy', 900), repo('b/tidy-skill', 400)])).toBeUndefined()
  expect(theOne('tidy', [repo('a/tidy', 12)])).toBeUndefined()
  expect(theOne('tidy', [repo('a/tidy', 90_000, 'Sorts CSS')])).toBeUndefined()
  expect(theOne('tidy', [repo('a/tidy-everything', 90_000)])).toBeUndefined()
})
it('looks on the shelf of Anthropic first, asks GitHub once for each name, and tries again after a failure', async () => {
  const asked: string[] = []
  let down = true
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    if (down) return new Response('{}', { status: 403 })
    return Response.json(url.includes('/contents/') ? [{ name: 'pdf', type: 'dir' }, { name: 'README.md', type: 'file' }] : { items: [repo('a/word-garden', 5000)] })
  })
  await expect(findProject('pdf')).rejects.toThrow()
  down = false
  expect(await findProject('PDF')).toBe('https://github.com/anthropics/skills/tree/main/skills/pdf')
  expect(await findProject('Word Garden')).toBe('https://github.com/a/word-garden')
  const before = asked.length
  expect(await findProject('word-garden')).toBe('https://github.com/a/word-garden')
  expect(await findProject('pdf')).toContain('/pdf')
  expect(asked).toHaveLength(before)
  vi.unstubAllGlobals()
})
it('asks GitHub whether a project is made for assistants, once', async () => {
  const about: Record<string, object> = { 'a/garden': { description: 'Play and learn', topics: ['ai-agents'] }, 'b/cutter': { description: 'Cuts video', topics: ['video'] } }
  let asked = 0
  vi.stubGlobal('fetch', async (url: string) => { asked++; const r = about[url.split('/repos/')[1]]; return r ? Response.json(r) : new Response('{}', { status: url.includes('busy') ? 403 : 404 }) })
  expect([await forAssistants('a/garden'), await forAssistants('b/cutter'), await forAssistants('c/gone')]).toEqual(['maybe', 'no', 'no'])
  expect(await forAssistants('A/Garden')).toBe('maybe')
  expect(asked).toBe(3)
  await expect(forAssistants('d/busy')).rejects.toThrow()
  vi.unstubAllGlobals()
})
it('takes servers, plugins and platforms for tools, whatever else GitHub says about them', () => {
  const is = (full_name: string, description: string, ...topics: string[]) => skillBy({ full_name, description, topics })
  expect(is('a/garden', 'Draws gardens', 'agent-skills', 'mcp')).toBe('sure')
  expect(is('a/garden-skill', 'Draws gardens')).toBe('sure')
  expect(is('a/garden', 'Play and learn', 'agentic-ai', 'ai-agents')).toBe('maybe')
  for (const tool of [is('a/garden-mcp', 'For Claude Code'), is('a/garden', 'Docs for AI agents', 'mcp-server'), is('a/garden', 'A plugin for Claude Code'), is('a/flow', 'Build agentic workflows', 'agentic-framework'), is('a/cutter', 'Cuts video', 'ffmpeg')]) expect(tool).toBe('no')
})
it('goes on with the next name when GitHub does not want one of them', async () => {
  vi.stubGlobal('fetch', async (url: string) => url.includes('/contents/') ? Response.json([]) : new Response('{}', { status: url.includes('busy') ? 429 : 422 }))
  expect(await findProject('Word Garden')).toBeUndefined()
  await expect(findProject('busy')).rejects.toThrow()
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 451 }))
  expect(await forAssistants('a/taken-down')).toBe('no')
  vi.unstubAllGlobals()
})
