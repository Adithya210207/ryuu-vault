import { beforeEach, describe, expect, it, vi } from 'vitest'

/** A pretend phone: an in-memory disk, a link that always works, and a Gemini that answers as told. */
const phone = vi.hoisted(() => ({
  disk: new Map<string, string>(), stores: new Map<string, Map<string, unknown>>(), key: true, status: 200, reading: {} as Record<string, unknown>,
  sent: [] as string[], answers: [] as unknown[], next: 0, info: {} as Record<string, unknown>, bytes: 'a', fail: '', said: '', wake: 0, left: Infinity, gone: [] as string[],
}))
// Tests never ask the real GitHub.
vi.stubGlobal('fetch', async () => new Response('{}', { status: 403 }))
vi.mock('../src/lib/db', () => {
  const s = (name: string) => { if (!phone.stores.has(name)) phone.stores.set(name, new Map()); return phone.stores.get(name)! }
  return { db: { get: async (n: string, k: string) => s(n).get(k), put: async (n: string, k: string, v: unknown) => s(n).set(k, structuredClone(v)), all: async (n: string) => [...s(n).values()], remove: async (n: string, k: string) => s(n).delete(k) } }
})
vi.mock('../src/lib/native', () => ({
  onPhone: false, inBackground: false,
  native: {
    ask: async () => { if (phone.fail) throw new Error(phone.fail); return { out: JSON.stringify(phone.info) } },
    download: async () => ({ files: [{ temp: `t${phone.next++}`, name: '001.mp4', mime: 'video/mp4', size: 5, hash: phone.bytes }] }),
    place: async ({ temp, path }: { temp: string; path: string }) => { if (phone.disk.has(path)) throw new Error('A file with this name already exists'); phone.disk.set(path, temp) },
    move: async ({ from, to }: { from: string; to: string }) => { if (phone.disk.has(to)) throw new Error('A file with this name already exists'); phone.disk.set(to, phone.disk.get(from)!); phone.disk.delete(from) },
    remove: async ({ path }: { path: string }) => { phone.disk.delete(path) },
    missing: async ({ paths }: { paths: string[] }) => ({ paths: paths.filter((p) => phone.gone.includes(p)) }), wakeAt: async ({ at }: { at: number }) => { phone.wake = at },
    discard: async () => {}, busy: async () => {}, take: async () => ({ shared: [] }), finished: async () => {}, picture: async () => ({ data: 'x' }), cancel: async () => {},
    length: async () => ({ seconds: 20 }), sound: async () => ({ data: 'c291bmQ=' }), frames: async () => ({ frames: [{ at: 1, data: 'x' }] }), read: async () => ({ data: 'x' }),
    keySaved: async () => ({ saved: phone.key }), keySet: async () => {}, addListener: () => {},
    gemini: async ({ body }: { body: string }) => {
      phone.sent.push(body)
      if (phone.left-- <= 0) return { status: 429, text: phone.said }
      const answer = phone.answers.length ? phone.answers.shift() : phone.reading
      return { status: phone.status, text: JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(answer) }] }] }) }
    },
  },
}))

const store = await import('../src/lib/store')
const chat = await import('../src/lib/chat')
const { standing } = await import('../src/lib/gemini')
const { db } = await import('../src/lib/db')
const { UNSORTED } = await import('../src/lib/types')
const until = (test: () => boolean) => vi.waitFor(() => { if (!test()) throw new Error('not yet') }, { timeout: 4000, interval: 5 })
const own = (name: string, hash: string, mime = 'video/mp4') => [{ temp: `t${phone.next++}`, name, mime, size: 1, hash }]
const settled = () => until(() => store.getState().items.every((i) => ['ready', 'unsorted', 'failed'].includes(i.status)))

beforeEach(async () => {
  for (const i of [...store.getState().items]) await store.remove(i.id)
  phone.disk.clear(); phone.sent.length = 0; phone.answers.length = 0
  Object.assign(phone, { key: true, status: 200, bytes: 'a', fail: '', said: '', wake: 0, left: Infinity, gone: [], info: { title: 'Video by someone', description: 'Perfect pasta 🍝 #food', channel: 'chef', duration: 20, formats: [{}], thumbnail: 't' } })
  phone.reading = { title: 'Pasta in ten minutes', summary: 'Quick tomato pasta.', theme: 'Food', tags: ['Pasta', 'pasta'], transcript: 'boil the water', onScreen: '', notes: [] }
  await store.saveKey('k')
  await store.sortAll(true)
})

describe('saving a link', () => {
  it('files it by source and theme, named after its caption', async () => {
    await store.save('https://www.instagram.com/reel/AAA/')
    await until(() => store.getState().items[0]?.status === 'ready')
    expect([...phone.disk.keys()]).toEqual(['Instagram Reels/Food/Perfect pasta.mp4'])
    expect(store.getState().items[0]).toMatchObject({ summary: 'Quick tomato pasta.', tags: ['pasta'], theme: 'Food' })
  })
  it('names it from the summary when the caption is useless', async () => {
    phone.info.description = '🔥🔥 #viral'
    await store.save('https://www.instagram.com/reel/BBB/')
    await until(() => store.getState().items[0]?.status === 'ready')
    expect([...phone.disk.keys()]).toEqual(['Instagram Reels/Food/Pasta in ten minutes.mp4'])
  })
  it('keeps one copy of a link, and of an identical file from another link', async () => {
    await store.save('https://www.instagram.com/reel/CCC/')
    await settled()
    await store.save('https://instagram.com/reel/CCC/?igsh=1')
    expect(store.getState().items).toHaveLength(1)
    await store.save('https://x.com/a/status/1')
    await until(() => store.getState().items.length === 1 && phone.disk.size === 1)
  })
  it('keeps a failed link with its reason, and tries again', async () => {
    phone.fail = 'Instagram sent an empty media response'
    await store.save('https://www.instagram.com/reel/DDD/')
    await until(() => store.getState().items[0]?.status === 'failed')
    expect(store.getState().items[0].problem).toMatch(/private/)
    phone.fail = ''
    await store.retry(store.getState().items[0].id)
    await until(() => store.getState().items[0]?.status === 'ready')
  })
})

describe('when Gemini cannot be used', () => {
  it('still saves, waits in Unsorted, then sorts itself', async () => {
    phone.key = false
    await store.addOwn(own('Trip to Goa.mp4', 'g'))
    await until(() => !!store.getState().items[0]?.problem)
    expect([...phone.disk.keys()]).toEqual([`Files/${UNSORTED}/Trip to Goa.mp4`])
    phone.key = true
    await store.sortAll(true)
    expect([...phone.disk.keys()]).toEqual(['Files/Food/Trip to Goa.mp4'])
  })
  it('never sends a private file', async () => {
    phone.key = false
    await store.addOwn(own('Passport scan.mp4', 'p'))
    await until(() => !!store.getState().items[0]?.problem)
    await store.setPrivate(store.getState().items[0].id, true)
    phone.key = true
    await store.sortAll(true)
    expect(phone.sent).toHaveLength(0)
    phone.answers.push({ words: [] }, { text: 'None', files: [], changes: [] })
    const got = await chat.answer([{ role: 'user', text: 'passport' }])
    expect(got.items).toEqual([store.getState().items[0].id])
    expect(phone.sent[1]).not.toContain('Passport scan')
  })
})

describe('reading a reel', () => {
  const caption = 'Nobody likes learning words from a list. This one lets you grow a whole garden of them. 🌱\n\nWord Garden is a free, open source project.'
  const heard = { transcript: 'Nobody likes learning words from a list. So this turns the list into a garden.' }
  const read = { title: 'Word-Garden turns lists into plants', summary: 'Word-Garden adds word games to a coding assistant.', theme: 'Education', tags: ['words'], onScreen: 'github.com/example/Word-Garden', skills: [{ text: 'Word-Garden', use: 'Makes word games.', link: 'github.com/example/Word-Garden', unsure: false }] }
  const saved = async () => { phone.info.description = caption; phone.answers.push(heard, read); await store.save('https://www.instagram.com/reel/GGG/'); await until(() => store.getState().items[0]?.status === 'ready'); return store.getState().items[0].id }
  it('writes the transcript from the sound alone, never from the caption', async () => {
    const id = await saved()
    expect(phone.sent).toHaveLength(2)
    expect(JSON.parse(phone.sent[0]).input.map((i: { type: string }) => i.type)).toEqual(['audio'])
    expect(phone.sent[0]).not.toContain('open source')
    expect(phone.sent[1]).toContain('open source')
    expect(phone.sent[1]).toContain('So this turns the list')
    expect(await db.get('texts', id)).toMatchObject({ transcript: heard.transcript })
  })
  it('keeps the skill with its link, and no title that breaks off', async () => {
    await saved()
    expect(store.getState().items[0]).toMatchObject({ title: 'Word-Garden turns lists into plants', notes: [{ kind: 'skill', link: 'https://github.com/example/Word-Garden' }] })
  })
  it('finds the skill in the text when Gemini gives no notes at all, and files it under AI', async () => {
    phone.info.description = `${caption} Needs an AI assistant.`
    phone.answers.push(heard, { ...read, skills: [] })
    await store.save('https://www.instagram.com/reel/III/')
    await until(() => store.getState().items[0]?.status === 'ready')
    await store.sortAll()
    expect(phone.sent).toHaveLength(2)
    expect(store.getState().items[0]).toMatchObject({ theme: 'AI & Tech', notes: [{ kind: 'skill', text: 'Word-Garden', link: 'https://github.com/example/Word-Garden' }] })
  })
  it('does the same for files saved before, without asking Gemini, and leaves a chosen theme alone', async () => {
    phone.info.description = `${caption} Needs an AI assistant.`
    const id = await saved()
    await store.setTheme(id, 'Travel')
    Object.assign(store.itemOf(id)!, { notes: [], noted: undefined })
    phone.sent.length = 0; phone.left = 0
    await vi.waitFor(async () => { await store.sortAll(); expect(store.itemOf(id)?.noted).toBe(3) })
    expect(phone.sent).toHaveLength(0)
    expect(store.itemOf(id)).toMatchObject({ theme: 'Travel', notes: [{ kind: 'skill', text: 'Word-Garden' }] })
  })
  it('asks once more, by text only, when a file about AI came back without notes', async () => {
    phone.info.description = 'Three things to ask your AI assistant every single morning'
    phone.answers.push(heard, { ...read, onScreen: 'Plan my day', skills: [] }, { files: [{ file: 1, prompts: [{ text: 'Plan my day', unsure: false }] }] })
    await store.save('https://www.instagram.com/reel/JJJ/')
    await until(() => !!store.getState().items[0]?.noted)
    expect(phone.sent).toHaveLength(3)
    expect(JSON.parse(phone.sent[2]).input.map((i: { type: string }) => i.type)).toEqual(['text'])
    expect(store.getState().items[0].notes).toMatchObject([{ kind: 'prompt', text: 'Plan my day' }])
    await store.sortAll()
    expect(phone.sent).toHaveLength(3)
  })
  it('does not listen twice when the limit comes in between', async () => {
    phone.info.description = caption
    Object.assign(phone, { left: 1, said: 'GenerateRequestsPerDay' })
    phone.answers.push(heard, read)
    await store.save('https://www.instagram.com/reel/HHH/')
    await until(() => !!store.getState().refresh)
    phone.left = Infinity; phone.sent.length = 0
    await store.sortAll(true)
    expect(phone.sent).toHaveLength(1)
    expect(await db.get('texts', store.getState().items[0].id)).toMatchObject({ transcript: heard.transcript })
  })
  it('reads files about AI from the version before once more, without listening again', async () => {
    const id = await saved()
    await vi.waitFor(() => expect(store.itemOf(id)?.noted).toBe(3))
    Object.assign(store.itemOf(id)!, { read: 3, notes: [{ kind: 'feature', text: 'AI-powered gardening' }] })
    phone.sent.length = 0
    phone.answers.push({ ...read, prompts: [{ text: 'Make me a garden where each word is a plant.', unsure: false }] })
    await vi.waitFor(async () => { await store.sortAll(); expect(store.itemOf(id)?.read).toBe(5) })
    expect(phone.sent).toHaveLength(1)
    expect(phone.sent[0]).toContain('So this turns the list')
    expect(store.itemOf(id)?.notes.map((n) => n.kind)).toEqual(['prompt', 'skill'])
    expect(await db.get('texts', id)).toMatchObject({ transcript: heard.transcript })
  })
  it('takes a program for a tool and not for a skill, also in files read before', async () => {
    phone.info.description = 'Characters made with Dollmaker 2.0, a free tool. Get Dollmaker 2.0 on GitHub.'
    const skills = [{ text: 'Dollmaker 2.0', use: 'A free tool to generate characters with AI.', link: 'https://github.com', unsure: false }]
    phone.answers.push({ transcript: 'AI helps you a lot.' }, { ...read, summary: 'Characters made with AI.', onScreen: '', skills })
    await store.save('https://www.instagram.com/reel/KKK/')
    await until(() => store.getState().items[0]?.status === 'ready')
    const { id } = store.getState().items[0]
    const right = [{ kind: 'tool', text: 'Dollmaker 2.0' }, { kind: 'feature', text: 'Dollmaker 2.0: A free tool to generate characters with AI.' }]
    expect(store.itemOf(id)?.notes).toMatchObject(right)
    await until(() => !!store.itemOf(id)?.noted)
    Object.assign(store.itemOf(id)!, { noted: true, notes: [{ kind: 'skill', text: 'Dollmaker 2.0', use: skills[0].use, link: 'https://github.com/' }] })
    phone.sent.length = 0
    await vi.waitFor(async () => { await store.sortAll(); expect(store.itemOf(id)?.noted).toBe(3) })
    expect(phone.sent).toHaveLength(0)
    expect(store.itemOf(id)?.notes).toMatchObject(right)
  })
  it('looks closer at the moment where a prompt breaks off, and keeps what it has when that does not help', async () => {
    const begun = { ...read, skills: [], onScreen: '', prompts: [{ text: 'Cut the pauses. Add captions and', seconds: 12.3, unsure: false }] }
    phone.info.description = 'An AI edits a clip'
    phone.answers.push(heard, begun, { text: 'Cut the pauses. Add captions and music.', whole: true })
    await store.save('https://www.instagram.com/reel/NNN/')
    await until(() => store.getState().items[0]?.status === 'ready')
    expect(phone.sent).toHaveLength(3)
    expect(store.getState().items[0].notes).toMatchObject([{ text: 'Cut the pauses. Add captions and music.', unsure: false }])
    await until(() => !!store.getState().items[0].noted)
    phone.answers.push(heard, begun, { text: 'Cut', whole: false })
    await store.readAgain(store.getState().items[0].id)
    await until(() => store.getState().items[0].again === undefined)
    expect(store.getState().items[0].notes).toMatchObject([{ text: 'Cut the pauses. Add captions and', unsure: true }])
  })
  it('files how something is made under AI, not under what it looks like', async () => {
    await store.addTheme('Anime')
    await store.addTheme('Video editing')
    for (const [n, making, theme, wanted] of [['1', true, 'Anime', 'AI & Tech'], ['2', false, 'Anime', 'Anime'], ['3', true, 'Video editing', 'Video editing']] as const) {
      phone.bytes = `m${n}`
      phone.answers.push(heard, { ...read, skills: [], making, theme })
      await store.save(`https://www.instagram.com/reel/OOO${n}/`)
      await until(() => store.getState().items.some((i) => i.url?.includes(`OOO${n}`) && i.status === 'ready'))
      expect(store.getState().items.find((i) => i.url?.includes(`OOO${n}`))?.theme).toBe(wanted)
    }
    await store.removeTheme('Anime')
    await store.removeTheme('Video editing')
  }, 15_000)
  it('finds the page of a skill that a file only names, and shows nothing when it is not certain', async () => {
    vi.stubGlobal('fetch', async (url: string) => Response.json(url.includes('/contents/') ? [] : { items: url.includes('leaf') ? [{ name: 'leaf-skill', full_name: 'grower/leaf-skill', stargazers_count: 7000, description: 'A Claude skill' }] : [] }))
    try {
      phone.info.description = 'Two Claude skills: leaf and someothername'
      phone.answers.push(heard, { ...read, onScreen: '', skills: [{ text: 'leaf', use: 'Draws leaves.', unsure: false }, { text: 'someothername', use: 'Does more.', unsure: false }] })
      await store.save('https://www.instagram.com/reel/MMM/')
      await vi.waitFor(async () => { await store.sortAll(); expect(store.getState().items[0]?.notes[0]?.link).toBe('https://github.com/grower/leaf-skill') })
      expect(store.getState().items[0].notes).toMatchObject([{ text: 'leaf', found: true }, { text: 'someothername', link: undefined }])
    } finally { vi.stubGlobal('fetch', async () => new Response('{}', { status: 403 })) }
  })
  it('leaves notes where the user put them, and away when they removed them, also after reading again', async () => {
    const found = { ...read, tools: [{ text: 'Claude Code', unsure: false }, { text: 'Nick', unsure: false }] }
    phone.info.description = caption
    phone.answers.push(heard, found)
    await store.save('https://www.instagram.com/reel/LLL/')
    await until(() => !!store.getState().items[0]?.noted)
    const { id } = store.getState().items[0]
    const note = (text: string) => store.itemOf(id)!.notes.find((n) => n.text.startsWith(text))!
    await store.moveNote(id, note('Word-Garden'), 'feature')
    await store.moveNote(id, note('Nick'))
    const wanted = ['feature Word-Garden: Makes word games.', 'tool Claude Code']
    const now = () => store.itemOf(id)!.notes.map((n) => `${n.kind} ${n.text}`).sort()
    expect(now()).toEqual(wanted)
    phone.answers.push(heard, found)
    await store.readAgain(id)
    await until(() => store.itemOf(id)?.again === undefined)
    expect(now()).toEqual(wanted)
  })
  it('looks closely enough for text that is there for less than a second, and at the very end', () => {
    for (const seconds of [3, 20, 42, 60]) {
      const at = store.moments(seconds)
      expect(Math.max(...at.slice(1).map((t, i) => t - at[i]), at[0])).toBeLessThanOrEqual(seconds <= 42 ? 0.81 : 1.1)
      expect(at.at(-1)).toBeGreaterThanOrEqual(seconds - 0.3)
    }
    expect(store.moments(1400).length).toBeLessThanOrEqual(25)
  })
  it('reads a file again when the user says it is wrong, and keeps what they did themselves', async () => {
    const id = await saved()
    await store.addTag(id, 'mine')
    await store.setTheme(id, 'Travel')
    phone.sent.length = 0
    phone.answers.push({ transcript: 'Word for word.' }, { ...read, summary: 'Better.', tags: ['new'] })
    await store.readAgain(id, 'This is about a skill')
    expect(store.itemOf(id)?.status).toBe('ready')
    await until(() => store.itemOf(id)?.again === undefined)
    expect(phone.sent[1]).toContain('This is about a skill')
    expect(store.itemOf(id)).toMatchObject({ summary: 'Better.', theme: 'Travel' })
    // Gemini's tags are replaced, the user's stay.
    expect(store.itemOf(id)?.tags).toEqual(['new', 'mine'])
    expect(await db.get('texts', id)).toMatchObject({ transcript: 'Word for word.' })
  })
  it('reads files from before again, once, and changes nothing when that fails', async () => {
    const id = await saved()
    const old = async () => { store.itemOf(id)!.read = undefined; phone.sent.length = 0 }
    await old()
    phone.status = 400
    await store.sortAll(true)
    expect(store.itemOf(id)).toMatchObject({ status: 'ready', summary: read.summary })
    phone.status = 200; phone.sent.length = 0
    await store.sortAll(true)
    expect(phone.sent).toHaveLength(0)
    await old()
    phone.answers.push(heard, { ...read, summary: 'Read again.' })
    await store.sortAll(true)
    await store.sortAll(true)
    expect(phone.sent).toHaveLength(2)
    expect(store.itemOf(id)).toMatchObject({ summary: 'Read again.', theme: 'AI & Tech' })
  })
})

describe('sorting everything again', () => {
  const again = () => store.getState().items.filter((i) => i.again !== undefined).length
  const fill = async () => {
    for (const n of [1, 2, 3, 4]) await store.addOwn(own(`Clip number ${n}.mp4`, `r${n}`))
    await settled()
    await vi.waitFor(() => expect(store.getState().items.every((i) => i.noted)).toBe(true))
    const [a, b, c, d] = store.getState().items.map((i) => i.id)
    await store.setTheme(a, 'Travel')
    await store.rename(b, 'My own name')
    await store.setPrivate(c, true)
    phone.sent.length = 0
    phone.reading = { ...phone.reading, title: 'Another title', summary: 'Sorted again.', theme: 'Education' }
    return { a, b, c, d }
  }
  it('sends every file but the private ones, and keeps what the user chose', async () => {
    const { a, b, c, d } = await fill()
    expect(store.costOfAll()).toEqual({ files: 3, requests: 3 })
    await store.sortEverything()
    await until(() => !again())
    expect(phone.sent).toHaveLength(3)
    expect(store.itemOf(a)).toMatchObject({ theme: 'Travel', summary: 'Sorted again.' })
    expect(store.itemOf(b)).toMatchObject({ title: 'My own name', theme: 'Education' })
    expect(store.itemOf(c)).toMatchObject({ summary: 'Quick tomato pasta.', theme: 'Food' })
    expect(store.itemOf(d)).toMatchObject({ theme: 'Education', status: 'ready' })
    await until(() => store.getState().message?.text === 'All files have been sorted again.')
  })
  it('goes on where it was when the limit is back, and can be stopped', async () => {
    await fill()
    Object.assign(phone, { left: 1, said: 'GenerateRequestsPerDay' })
    await store.sortEverything()
    await until(() => !!store.getState().refresh)
    expect(again()).toBe(2)
    expect(store.getState().items.every((i) => i.status === 'ready')).toBe(true)
    phone.left = 1
    await store.sortAll(true)
    await until(() => again() === 1 && !!store.getState().refresh)
    await store.stopEverything()
    expect(again()).toBe(0)
    phone.left = Infinity; phone.sent.length = 0
    await store.sortAll(true)
    expect(phone.sent).toHaveLength(0)
  })
  it('has planned to go on by itself before it starts, in case the app is swiped away', async () => {
    await fill()
    phone.wake = 0
    let planned = 0
    const reading = phone.reading
    Object.defineProperty(phone, 'reading', { configurable: true, get: () => { planned ||= phone.wake; return reading }, set: () => {} })
    await store.sortEverything()
    await until(() => !again())
    Object.defineProperty(phone, 'reading', { configurable: true, writable: true, value: reading })
    expect(planned).toBeGreaterThan(Date.now())
  })
  it('lets what the user asks for meanwhile go first', async () => {
    const { a, d } = await fill()
    const real = phone.reading
    const order: string[] = []
    Object.defineProperty(phone, 'reading', { configurable: true, get: () => { order.push(/says what is wrong/.test(phone.sent.at(-1)!) ? 'asked' : 'rest'); if (order.length === 1) void store.readAgain(d, 'Look again'); return real }, set: () => {} })
    await store.sortEverything()
    await until(() => !again())
    Object.defineProperty(phone, 'reading', { configurable: true, writable: true, value: real })
    // The one under way is finished first; the next is the one just asked for (its sound, then the rest of it).
    expect(order.indexOf('asked')).toBeLessThanOrEqual(2)
    expect(store.itemOf(a)?.summary).toBe('Sorted again.')
  })
  it('finds a song theme again, unless the user chose it', async () => {
    const song = (id: string, more = {}) => ({ id, key: `spotify:${id}`, folder: 'Spotify', theme: 'Sad Songs', title: `Artist - ${id}`, kind: 'audio' as const, summary: 'Song by Artist.', tags: [], notes: [], status: 'ready' as const, added: 1, files: [{ path: `Spotify/Sad Songs/Artist - ${id}.m4a`, mime: 'audio/mp4', size: 1, hash: id }], ...more })
    const songs = [song('one'), song('two', { placed: true })]
    for (const s of songs) { store.getState().items.push(s); phone.disk.set(s.files[0].path, s.id) }
    expect(store.costOfAll()).toEqual({ files: 1, requests: 1 })
    phone.reading = { places: [{ file: 1, theme: 'Love Songs' }] }
    await store.sortEverything()
    await until(() => !again())
    expect([store.itemOf('one')?.theme, store.itemOf('two')?.theme]).toEqual(['Love Songs', 'Sad Songs'])
  })
})

describe('when the Gemini limit is reached', () => {
  it('shows about how much is left from the start, and stops when the usual limit turns out wrong', async () => {
    const [helium, light] = [async () => (await standing())[0], async () => (await standing())[1]]
    expect(await helium()).toMatchObject({ used: 0, limit: 20, left: 20, about: true })
    for (let n = 1; n <= 18; n++) await store.addOwn(own(`Estimate ${n}.mp4`, `e${n}`))
    await settled()
    expect(await helium()).toMatchObject({ used: 18, left: 2, about: true })
    expect(await light()).toMatchObject({ used: 18, left: 482, about: true })
    for (let n = 19; n <= 21; n++) await store.addOwn(own(`Estimate ${n}.mp4`, `e${n}`))
    await settled()
    expect(await helium()).toMatchObject({ used: 21, left: undefined, about: false })
  })
  const DAY = '{"error":{"message":"Quota exceeded for quotaId GenerateRequestsPerDayPerProjectPerModel-FreeTier. Please retry in 12s."}}'
  const states = () => store.getState().items.map((i) => i.status).sort()
  it('keeps every file in line, asks nothing meanwhile, and goes on when the limit is back', async () => {
    Object.assign(phone, { left: 2, said: DAY })
    for (const n of [1, 2, 3]) await store.addOwn(own(`Recipe number ${n}.mp4`, `q${n}`))
    await until(() => !!store.getState().refresh && phone.wake > Date.now() + 60_000)
    expect(states()).toEqual(['ready', 'unsorted', 'unsorted'])
    expect(phone.wake).toBe(store.getState().refresh)
    const asked = phone.sent.length
    await store.sortAll()
    expect(phone.sent).toHaveLength(asked)
    phone.left = Infinity
    const clock = vi.spyOn(Date, 'now').mockReturnValue(store.getState().refresh! + 1000)
    try { await store.sortAll() } finally { clock.mockRestore() }
    expect(states()).toEqual(['ready', 'ready', 'ready'])
    expect(store.getState().refresh).toBeUndefined()
    expect(phone.wake).toBe(0)
  })
  it('counts what was used, and knows what is left once Google has named the limit', async () => {
    const helium = async () => (await standing())[0]
    expect(await helium()).toMatchObject({ name: 'Gemini Helium', used: 0, left: 20, about: true })
    await store.addOwn(own('Count one.mp4', 'u1'))
    await settled()
    expect(await helium()).toMatchObject({ used: 1, left: 19, about: true })
    Object.assign(phone, { left: 0, said: '{"error":{"message":"Rate limit exceeded for model gemini-helium (limit: 20 requests per day on Free Tier). Please retry in 9h.","code":"too_many_requests"}}' })
    await store.addOwn(own('Count two.mp4', 'u2'))
    await until(() => !!store.getState().refresh)
    expect(await helium()).toMatchObject({ left: 0, limit: 20, about: false })
    expect(Math.abs((await helium()).back! - store.getState().refresh!)).toBeLessThan(1000)
    // The next day starts again, with the limit still known.
    phone.left = Infinity
    const clock = vi.spyOn(Date, 'now').mockReturnValue(store.getState().refresh! + 1000)
    try { await store.sortAll(); expect(await helium()).toMatchObject({ used: 1, limit: 20, left: 19 }) } finally { clock.mockRestore() }
  })
  it('waits out a limit of a few moments without giving up', async () => {
    Object.assign(phone, { left: 0, said: 'Please retry in 0.05s.' })
    await store.addOwn(own('Short wait.mp4', 'q4'))
    await until(() => phone.sent.length >= 2)
    phone.left = Infinity
    await until(() => store.getState().items[0].status === 'ready')
  })
  it('does not wait for tomorrow when one model is out for the day and the other only busy for a moment', async () => {
    const { native } = await import('../src/lib/native')
    const real = native.gemini
    let light = 0
    vi.useFakeTimers({ toFake: ['setTimeout'], shouldAdvanceTime: true, advanceTimeDelta: 400 })
    try {
      native.gemini = async (o) => {
        const { model } = JSON.parse(o.body) as { model: string }
        if (model === 'gemini-helium') return { status: 429, text: '{"error":{"message":"Rate limit exceeded for model gemini-helium (limit: 20 requests per day on Free Tier). Please retry in 23h."}}' }
        return ++light === 1 ? { status: 503, text: '{"error":{"message":"high demand"}}' } : real(o)
      }
      await store.addOwn(own('Busy moment.mp4', 'b1'))
      await until(() => store.getState().items[0]?.status === 'ready')
      expect(store.getState().refresh).toBeUndefined()
      expect((await standing())[0]).toMatchObject({ left: 0, limit: 20, about: false })
    } finally { native.gemini = real; vi.useRealTimers() }
  })
  it('uses the model the user chose, and only that one', async () => {
    const used = () => phone.sent.map((b) => (JSON.parse(b) as { model: string }).model)
    Object.assign(phone, { left: 0, said: DAY })
    await store.addOwn(own('Model test.mp4', 'q6'))
    await until(() => !!store.getState().refresh)
    // The light one writes down what is said; the other takes over when that one cannot.
    expect(used()).toEqual(['gemini-3.5-flash-lite', 'gemini-helium'])
    phone.sent.length = 0
    phone.left = Infinity
    await store.setModel('gemini-4-hydrogen')
    await until(() => store.getState().items[0].status === 'ready')
    expect(new Set(used())).toEqual(new Set(['gemini-4-hydrogen']))
    expect(store.getState().refresh).toBeUndefined()
    phone.sent.length = 0
    phone.left = 0
    await store.addOwn(own('Another one.mp4', 'q7'))
    await until(() => !!store.getState().refresh)
    expect(new Set(used())).toEqual(new Set(['gemini-4-hydrogen']))
    phone.left = Infinity
    await store.setModel('')
  })
  it('does not send a file that was made private during the wait', async () => {
    Object.assign(phone, { left: 0, said: 'Please retry in 0.05s.' })
    await store.addOwn(own('Bank letter.mp4', 'q5'))
    await until(() => phone.sent.length >= 2)
    await store.setPrivate(store.getState().items[0].id, true)
    phone.left = Infinity
    await until(() => store.getState().items[0].status === 'unsorted')
    expect(phone.sent).toHaveLength(2)
    expect(store.getState().items[0].problem).toBeUndefined()
  })
})

describe('own files', () => {
  const mine = (path: string, hash: string) => [{ temp: '', linked: `linked:${path}`, name: path.split('/').pop()!, mime: 'video/mp4', size: 1, hash }]
  it('stay where they are, whatever happens to them in Ryuu', async () => {
    await store.addOwn(mine('/DCIM/Goa walk.mp4', 'l1'))
    await settled()
    const [item] = store.getState().items
    expect(item).toMatchObject({ folder: 'Files', theme: 'Food', files: [{ path: 'linked:/DCIM/Goa walk.mp4' }] })
    phone.disk.set('linked:/DCIM/Goa walk.mp4', 'original')
    await store.rename(item.id, 'Another name')
    await store.setTheme(item.id, 'Travel')
    await store.remove(item.id)
    expect([...phone.disk.keys()]).toEqual(['linked:/DCIM/Goa walk.mp4'])
  })
  it('move only when asked, leaving one file', async () => {
    phone.disk.set('linked:/DCIM/Goa walk.mp4', 'original')
    await store.addOwn(mine('/DCIM/Goa walk.mp4', 'l2'))
    await settled()
    await store.moveIn(store.getState().items[0].id)
    expect([...phone.disk.entries()]).toEqual([['Files/Food/Goa walk.mp4', 'original']])
  })
  it('are found again after the user moved them', async () => {
    await store.addOwn(mine('/DCIM/a.mp4', 'l3'))
    await settled()
    phone.gone = ['linked:/DCIM/a.mp4']
    await store.addOwn(mine('/Trips/a.mp4', 'l3'))
    await until(() => store.getState().items.length === 1 && store.getState().items[0].files[0].path === 'linked:/Trips/a.mp4')
  })
})

describe('themes', () => {
  it('moves files along when a theme is renamed or removed', async () => {
    await store.addOwn(own('Dosa recipe.mp4', 'd'))
    await settled()
    expect(await store.addTheme('music')).toMatch(/already/)
    expect(await store.renameTheme('Food', 'Cooking')).toBeUndefined()
    expect([...phone.disk.keys()]).toEqual(['Files/Cooking/Dosa recipe.mp4'])
    await store.removeTheme('Cooking')
    expect([...phone.disk.keys()]).toEqual(['Files/Other/Dosa recipe.mp4'])
    await store.addTheme('Food')
  })
  it('offers a new theme and waits for a yes', async () => {
    Object.assign(phone.reading, { theme: 'Other', newTheme: 'Gardening' })
    await store.addOwn(own('Growing tomatoes.mp4', 't'))
    await settled()
    const [item] = store.getState().items
    expect(item).toMatchObject({ theme: 'Other', suggested: 'Gardening' })
    expect(store.getState().themes).not.toContain('Gardening')
    await store.answerSuggestion(item.id, true)
    expect([...phone.disk.keys()]).toEqual(['Files/Gardening/Growing tomatoes.mp4'])
  })
  it('never writes over a file it does not know', async () => {
    phone.disk.set('Files/Food/Dosa recipe.mp4', 'someone else')
    await store.addOwn(own('Dosa recipe.mp4', 'd2'))
    await settled()
    expect(phone.disk.get('Files/Food/Dosa recipe.mp4')).toBe('someone else')
    expect(phone.disk.has('Files/Food/Dosa recipe [2].mp4')).toBe(true)
  })
})

describe('any other kind of file', () => {
  it('goes to Files too, and is sorted by its name without being read', async () => {
    await store.addOwn([...own('House plan.zip', 'z1', 'application/zip'), ...own('Morning raga.flac', 'z2', 'application/octet-stream')])
    await settled()
    expect([...phone.disk.keys()].sort()).toEqual(['Files/Food/House plan.zip', 'Files/Food/Morning raga.flac'])
    expect(store.getState().items.map((i) => i.kind).sort()).toEqual(['audio', 'document'])
    const asked = phone.sent.find((b) => b.includes('House plan'))!
    expect((JSON.parse(asked) as { input: unknown[] }).input).toHaveLength(1)
  })
})

describe('files in Other', () => {
  const greet = async (hash: string) => {
    Object.assign(phone.reading, { theme: 'Other', summary: 'A desk calendar displaying Happy New Year 2027.' })
    await store.addOwn(own('Happy New Year.jpg', hash, 'image/jpeg'))
    await settled()
    await store.sortAll()
    phone.sent.length = 0
  }
  const asked = () => phone.sent.filter((b) => b.includes('no theme was found')).length
  it('move to a theme the user makes, even if the first look said no', async () => {
    await greet('w1')
    phone.answers.push({ files: [] }, { places: [{ file: 1, theme: 'Wishes' }] })
    await store.addTheme('Wishes')
    await until(() => store.getState().items[0].theme === 'Wishes')
    expect([...phone.disk.keys()]).toEqual(['Files/Wishes/Happy New Year.jpg'])
    await until(() => store.getState().moved?.name === 'Wishes')
    // Undo means that the user wants it in Other: it is never moved again.
    await store.undoMoved()
    await store.sortAll()
    expect(store.getState().items[0]).toMatchObject({ theme: 'Other', placed: true })
    await store.removeTheme('Wishes')
  })
  it('that an earlier version left there are looked at once, not again and again', async () => {
    await greet('w2')
    const [item] = store.getState().items
    delete (item as { judged?: string }).judged
    await store.sortAll()
    expect(asked()).toBe(1)
    await store.sortAll()
    await store.sortAll()
    expect(asked()).toBe(1)
  })
  it('stay there when they are private or the user put them there', async () => {
    await greet('w3')
    const [item] = store.getState().items
    await store.setPrivate(item.id, true)
    await store.addTheme('Wishes')
    await store.sortAll()
    expect(phone.sent).toHaveLength(0)
    await store.setTheme(item.id, 'Other')
    await store.setPrivate(item.id, false)
    await store.sortAll()
    expect(phone.sent).toHaveLength(0)
    await store.removeTheme('Wishes')
  })
  it('tells Gemini which themes are the user’s own', async () => {
    await store.addTheme('Wishes')
    await store.addOwn(own('Diwali.mp4', 'w4'))
    await settled()
    expect(phone.sent.some((b) => /The owner made these themes: [^.]*Wishes/.test(b))).toBe(true)
    await store.removeTheme('Wishes')
  })
})

describe('favourites', () => {
  it('only point to a file: nothing is moved, and the star stays with it', async () => {
    await store.addOwn(own('Cake.mp4', 'fav'))
    await settled()
    const { id } = store.getState().items[0]
    const before = [...phone.disk.keys()]
    await store.setStarred(id, true)
    expect([...phone.disk.keys()]).toEqual(before)
    await store.setTheme(id, 'Travel')
    await store.rename(id, 'Wedding cake')
    expect(store.itemOf(id)).toMatchObject({ starred: true, theme: 'Travel' })
    await store.setStarred(id, false)
    expect(store.itemOf(id)?.starred).toBeUndefined()
    expect(await store.addTheme('favourites')).toMatch(/already/)
  })
})

describe('songs', () => {
  const song = (id: string, theme: string, more = {}) => ({ id, key: `spotify:${id}`, folder: 'Spotify', theme, title: `Artist - ${id}`, kind: 'audio', summary: 'Song by Artist.', tags: [], notes: [], status: 'ready', added: 1, files: [{ path: `Spotify/${theme}/Artist - ${id}.m4a`, mime: 'audio/mp4', size: 1, hash: id }], ...more })
  const begin = async (...all: ReturnType<typeof song>[]) => {
    for (const i of all) { phone.stores.get('items')!.set(i.id, i); phone.disk.set(i.files[0].path, i.id) }
    vi.stubGlobal('addEventListener', () => {}); vi.stubGlobal('setInterval', () => 0)
    try { await store.start() } finally { vi.unstubAllGlobals() }
  }
  it('get a type of their own, all in one request, and never a general theme', async () => {
    phone.sent.length = 0
    phone.answers.push({ places: [{ file: 1, theme: 'Love Songs' }, { file: 2, theme: 'Motivational Songs' }, { file: 3, theme: 'Food' }] })
    await begin(song('a', 'Unsorted', { added: 3 }), song('b', 'Music', { added: 2 }), song('c', 'Unsorted', { added: 1 }), song('d', 'Music', { added: 0, placed: true }))
    await until(() => store.itemOf('c')?.theme === 'Other')
    expect([...phone.disk.keys()].sort()).toEqual(['Spotify/Love Songs/Artist - a.m4a', 'Spotify/Motivational Songs/Artist - b.m4a', 'Spotify/Music/Artist - d.m4a', 'Spotify/Other/Artist - c.m4a'])
    await store.sortAll()
    expect(phone.sent).toHaveLength(1)
    expect(phone.sent[0]).toContain('Love Songs')
    expect(phone.sent[0]).not.toContain('Fashion & Beauty')
    // Out of Spotify, a song theme means nothing.
    await store.setFolder('a', 'Audio')
    expect(store.itemOf('a')).toMatchObject({ folder: 'Audio', theme: 'Other' })
  })
  it('have a list of themes the user can change without touching the other one', async () => {
    await begin(song('e', 'Love Songs'))
    const general = [...store.getState().themes]
    expect(await store.addTheme('Gym', true)).toBeUndefined()
    await until(() => /No saved file belongs in Gym/.test(store.getState().message?.text ?? ''))
    expect(store.getState().themes).toEqual(general)
    await store.renameTheme('Love Songs', 'Romantic', true)
    expect(store.itemOf('e')?.theme).toBe('Romantic')
    await store.renameTheme('Romantic', 'Love Songs', true)
    await store.removeTheme('Gym', true)
    await store.addOwn(own('Cake.mp4', 'cake'))
    await settled()
    expect(phone.sent.at(-1)).not.toContain('Love Songs')
  })
})

describe('own level-one folders', () => {
  it('come after the main ones, which are there from the start', async () => {
    const main = ['YouTube', 'YouTube Shorts', 'Instagram Reels', 'Instagram Posts', 'Spotify', 'Audio', 'Files']
    expect(store.allFolders()).toEqual(main)
    expect(await store.addFolder('youtube')).toMatch(/already/)
    await store.addFolder('College')
    await store.addOwn(own('Notes.pdf', 'pdf', 'application/pdf'))
    await settled()
    expect(store.allFolders()).toEqual([...main, 'College'])
    await store.removeFolder('College')
  })
  it('moves what an earlier version kept elsewhere to Spotify and Files', async () => {
    const song = { theme: 'Music', kind: 'audio', summary: '', tags: [], notes: [], status: 'ready', added: 1 }
    const file = (n: string) => [{ path: `Audio/Music/${n}.m4a`, mime: 'audio/mp4', size: 1, hash: n }]
    const items = phone.stores.get('items')!
    items.set('s1', { ...song, id: 's1', key: 'spotify:1', folder: 'Audio', title: 'One', files: file('One') })
    items.set('s2', { ...song, id: 's2', key: 'https://soundcloud.com/a', folder: 'Audio', title: 'Two', files: file('Two') })
    items.set('s3', { ...song, id: 's3', key: 'spotify:3', folder: 'Audio', title: 'Three', files: file('Three'), placed: true })
    items.set('d1', { ...song, id: 'd1', key: 'own:1', folder: 'Documents', theme: 'Education', title: 'Notes', files: [{ path: 'Documents/Education/Notes.pdf', mime: 'application/pdf', size: 1, hash: 'd1' }] })
    items.set('d2', { ...song, id: 'd2', key: 'own:2', folder: 'My Videos', title: 'Goa', files: [{ path: 'linked:/DCIM/Goa.mp4', mime: 'video/mp4', size: 1, hash: 'd2' }], placed: true })
    phone.disk.set('Documents/Education/Notes.pdf', 'd1')
    for (const n of ['One', 'Two', 'Three']) phone.disk.set(`Audio/Music/${n}.m4a`, n)
    vi.stubGlobal('addEventListener', () => {}); vi.stubGlobal('setInterval', () => 0)
    try { await store.start() } finally { vi.unstubAllGlobals() }
    expect([...phone.disk.keys()].sort()).toEqual(['Audio/Music/Three.m4a', 'Audio/Music/Two.m4a', 'Files/Education/Notes.pdf', 'Spotify/Music/One.m4a'])
    expect(store.itemOf('d2')).toMatchObject({ folder: 'Files', files: [{ path: 'linked:/DCIM/Goa.mp4' }] })
  })
  it('can be made, filled, renamed, and only removed when empty', async () => {
    await store.addOwn(own('Dosa recipe.mp4', 'f1'))
    await settled()
    const { id } = store.getState().items[0]
    expect(await store.addFolder('files')).toMatch(/already/)
    expect(await store.addFolder('College')).toBeUndefined()
    expect(store.allFolders()).toContain('College')
    await store.setFolder(id, 'College')
    expect([...phone.disk.keys()]).toEqual(['College/Food/Dosa recipe.mp4'])
    await store.removeFolder('College')
    expect(store.allFolders()).toContain('College')
    expect(await store.renameFolder('College', 'Campus')).toBeUndefined()
    expect([...phone.disk.keys()]).toEqual(['Campus/Food/Dosa recipe.mp4'])
    await store.remove(id)
    await store.removeFolder('Campus')
    expect(store.allFolders()).not.toContain('Campus')
  })
})

describe('a new folder or theme fills itself', () => {
  const two = async () => {
    await store.addOwn(own('Dosa recipe.mp4', 'n1'))
    await settled()
    await store.addOwn(own('Goa beach walk.mp4', 'n2'))
    await settled()
    phone.sent.length = 0
  }
  const idOf = (title: string) => store.getState().items.find((i) => i.title === title)!.id
  it('moves what fits, and can undo it for good', async () => {
    await two()
    phone.answers.push({ files: [1, 77] })
    await store.addFolder('Trips')
    await until(() => !!store.getState().moved)
    expect([...phone.disk.keys()].sort()).toEqual(['Files/Food/Dosa recipe.mp4', 'Trips/Food/Goa beach walk.mp4'])
    await store.undoMoved()
    expect([...phone.disk.keys()].sort()).toEqual(['Files/Food/Dosa recipe.mp4', 'Files/Food/Goa beach walk.mp4'])
    await store.removeFolder('Trips')
    phone.answers.push({ files: [1] })
    await store.addTheme('Beaches')
    await until(() => !!store.getState().moved)
    // The walk was put back by hand, so only the other file was offered.
    expect(phone.sent.at(-1)).not.toContain('Goa beach walk')
    await store.closeMoved()
    await store.removeTheme('Beaches')
  })
  it('leaves private files and files placed by hand alone', async () => {
    await two()
    await store.setPrivate(idOf('Goa beach walk'), true)
    await store.setTheme(idOf('Dosa recipe'), 'Travel')
    await store.addTheme('Cooking')
    await until(() => /No saved file/.test(store.getState().message?.text ?? ''))
    expect(phone.sent).toHaveLength(0)
    await store.removeTheme('Cooking')
  })
  it('waits when Gemini cannot be used, then does it', async () => {
    await two()
    phone.key = false
    await store.addFolder('Kitchen')
    await until(() => /when Gemini works again/.test(store.getState().message?.text ?? ''))
    phone.key = true
    phone.answers.push({ files: [2] })
    await store.sortAll(true)
    await until(() => !!store.getState().moved)
    expect([...phone.disk.keys()]).toContain('Kitchen/Food/Dosa recipe.mp4')
    await store.closeMoved()
  })
  it('sends a later file straight to a folder it clearly fits', async () => {
    phone.reading.folder = 'Kitchen'
    await store.addOwn(own('Idli batter.mp4', 'n5'))
    await settled()
    expect([...phone.disk.keys()]).toEqual(['Kitchen/Food/Idli batter.mp4'])
    phone.reading.folder = 'none of these'
    await store.addOwn(own('Vada batter.mp4', 'n6'))
    await settled()
    expect([...phone.disk.keys()]).toContain('Files/Food/Vada batter.mp4')
  })
})

describe('chat', () => {
  it('shows the files Gemini chose, and changes nothing without a yes', async () => {
    await store.addOwn(own('Dosa recipe.mp4', 'd3'))
    await settled()
    const id = store.getState().items[0].id
    phone.answers.push({ words: ['dosa', 'தோசை'] }, { text: 'I suggest moving it.', files: [1, 99], changes: [{ type: 'theme', file: 1, value: 'travel' }, { type: 'theme', file: 1, value: 'Nonsense' }] })
    const thread = await chat.send('move the dosa video to travel')
    await until(() => phone.answers.length === 0 && (phone.stores.get('threads')?.get(thread) as { messages: unknown[] }).messages.length === 2)
    const { messages } = phone.stores.get('threads')!.get(thread) as { messages: { at: number; items: string[]; proposals: unknown[] }[] }
    expect(messages[1].items).toEqual([id])
    expect(messages[1].proposals).toHaveLength(1)
    expect(store.getState().items[0].theme).toBe('Food')
    await chat.decide(thread, messages[1].at, 0, true)
    expect([...phone.disk.keys()]).toEqual(['Files/Travel/Dosa recipe.mp4'])
  })
  it('falls back to words when the limit is reached', async () => {
    await store.addOwn(own('Dosa recipe.mp4', 'd4'))
    await settled()
    phone.status = 429
    const got = await chat.answer([{ role: 'user', text: 'find dosa' }])
    expect(got.items).toHaveLength(1)
    expect(got.text).toMatch(/limit|so many questions a minute/)
  })
})
