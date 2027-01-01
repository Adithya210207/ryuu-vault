import { afterEach, expect, it, vi } from 'vitest'

vi.mock('../src/lib/native', () => ({ onPhone: true, inBackground: false, native: { info: async () => ({ version: '1.3.0', portable: false, folder: '' }) } }))
vi.mock('../src/lib/engine', () => ({ replaceEngine: async () => '' }))
vi.mock('../src/lib/db', () => ({ db: { get: async () => undefined, put: async () => {} } }))
vi.mock('react', () => ({ useSyncExternalStore: (_: unknown, read: () => unknown) => read() }))
const updates = await import('../src/lib/updates')
const release = { tag_name: 'v1.3.1', body: 'News', assets: [{ name: 'Ryuu-Vault-1.3.1.apk', browser_download_url: 'https://github.com/x.apk', digest: `sha256:${'a'.repeat(64)}` }] }
const full = () => new Response('{}', { status: 403, headers: { 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1800) } })
const answer = (api: () => Response, copy: () => Response) => vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('api.github.com') ? api() : copy())))
afterEach(() => vi.unstubAllGlobals())

it('finds the update in the project itself when GitHub answers no more questions this hour', async () => {
  await updates.readInfo()
  answer(full, () => Response.json(release))
  await updates.checkForUpdate()
  expect(updates.useUpdates().update).toMatchObject({ version: '1.3.1', sha256: 'a'.repeat(64) })
})
it('says why and until when, if that does not work either', async () => {
  answer(full, () => new Response('', { status: 404 }))
  await updates.checkForUpdate()
  expect(updates.useUpdates().checked).toMatch(/Try again after .*mobile data/)
})
