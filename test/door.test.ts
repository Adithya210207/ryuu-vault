import { beforeEach, describe, expect, it, vi } from 'vitest'

const world = vi.hoisted(() => ({ saved: new Map<string, unknown>(), owner: true, seen: () => {} }))
vi.mock('../src/lib/db', () => ({ db: { get: async (_: string, k: string) => world.saved.get(k), put: async (_: string, k: string, v: unknown) => { world.saved.set(k, structuredClone(v)) } } }))
vi.mock('../src/lib/native', () => ({ onPhone: true, native: { unlock: async () => ({ ok: world.owner }), hidePreview: async () => {} } }))
vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: (_: string, f: () => void) => { world.seen = f } })
const door = await import('../src/lib/door')
beforeEach(async () => { world.saved.clear(); world.owner = true; vi.useRealTimers(); await door.startDoor() })

describe('the app lock', () => {
  it('is off until it is wanted, and never keeps the password itself', async () => {
    expect(door.getDoor()).toMatchObject({ shut: false, finger: false, password: false })
    door.shutDoor()
    expect(door.getDoor().shut).toBe(false)
    await door.setPassword('open sesame')
    expect(JSON.stringify([...world.saved])).not.toContain('sesame')
  })
  it('is shut when Ryuu starts, and opens with the right password only', async () => {
    await door.setPassword('1234')
    await door.startDoor()
    expect(door.getDoor().shut).toBe(true)
    expect(await door.openWithPassword('1235')).toBe(false)
    expect(door.getDoor().shut).toBe(true)
    expect(await door.openWithPassword('1234')).toBe(true)
    expect(door.getDoor().shut).toBe(false)
  })
  it('makes guessing slow, also after Ryuu was started again', async () => {
    await door.setPassword('1234'); await door.startDoor()
    for (let i = 0; i < 5; i++) await door.openWithPassword('no')
    expect(door.getDoor().until).toBeGreaterThan(Date.now() + 20_000)
    await door.startDoor()
    expect(await door.openWithPassword('1234')).toBe(false)
    vi.spyOn(Date, 'now').mockReturnValue(door.getDoor().until + 1)
    expect(await door.openWithPassword('1234')).toBe(true)
    vi.restoreAllMocks()
  })
  it('needs the owner to be turned on or off', async () => {
    world.owner = false
    await door.setFinger(true)
    expect(door.getDoor().finger).toBe(false)
    world.owner = true
    await door.setFinger(true)
    world.owner = false
    await door.setFinger(false)
    expect(door.getDoor().finger).toBe(true)
    await door.setPassword('1234')
    expect(await door.removePassword('wrong')).toBe(false)
    expect(door.getDoor().password).toBe(true)
    expect(await door.removePassword('1234')).toBe(true)
    expect(door.getDoor()).toMatchObject({ password: false, finger: true })
  })
  it('shuts after a minute out of sight, not after a short look elsewhere', async () => {
    await door.setPassword('1234')
    const page = document as unknown as { visibilityState: string }
    const away = (ms: number) => { const now = Date.now(); page.visibilityState = 'hidden'; world.seen(); const clock = vi.spyOn(Date, 'now').mockReturnValue(now + ms); page.visibilityState = 'visible'; world.seen(); clock.mockRestore() }
    away(20_000)
    expect(door.getDoor().shut).toBe(false)
    away(70_000)
    expect(door.getDoor().shut).toBe(true)
  })
})
