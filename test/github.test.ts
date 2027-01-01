import { beforeEach, expect, it, vi } from 'vitest'

const misc = vi.hoisted(() => new Map<string, unknown>())
vi.mock('../src/lib/db', () => ({ db: { get: async (_: string, k: string) => misc.get(k), put: async (_: string, k: string, v: unknown) => { misc.set(k, v) } } }))
vi.mock('react', () => ({}))
const { findProject, theOne } = await import('../src/lib/github')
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
