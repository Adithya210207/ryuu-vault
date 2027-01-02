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

const { native } = await import('../src/lib/native')
const store = await import('../src/lib/store')
const chat = await import('../src/lib/chat')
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
  it('adds only the missing skill when it asks once more, and nothing a second time in other words', async () => {
    phone.info.description = 'A new skill for your AI assistant'
    const tools = [{ text: 'Cutter', does: 'trims the video', unsure: false }]
    phone.answers.push(heard, { ...read, onScreen: 'Plan my day', making: true, prompts: [{ text: 'Plan my whole day around the garden', unsure: false }], tools, skills: [] },
      { files: [{ file: 1, prompts: [{ text: 'Around the garden, plan the whole of my day', unsure: false }], tools: [{ text: 'Photo Album', unsure: false }], skills: [{ text: 'Word Garden', use: 'Turns lists into plants', unsure: false }] }] })
    await store.save('https://www.instagram.com/reel/KKK/')
    await until(() => !!store.getState().items[0]?.noted)
    expect(store.getState().items[0].notes.map((n) => n.text)).toEqual(['Plan my whole day around the garden', 'Cutter', 'Cutter: trims the video', 'Word Garden'])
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
    // The same text, but its end is there after all.
    phone.answers.push(heard, begun, { text: 'Cut the pauses. Add captions and', whole: true })
    await store.readAgain(store.getState().items[0].id)
    await until(() => store.getState().items[0].again === undefined)
    expect(store.getState().items[0].notes[0].unsure).toBe(false)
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
      phone.answers.push(heard, { ...read, skills: [], prompts: [{ text: 'A forest.' }], keywords: [{ word: 'forest', to: 'grow trees' }], making, theme })
      await store.save(`https://www.instagram.com/reel/OOO${n}/`)
      await until(() => store.getState().items.some((i) => i.url?.includes(`OOO${n}`) && i.status === 'ready'))
      expect(store.getState().items.find((i) => i.url?.includes(`OOO${n}`))?.theme).toBe(wanted)
    }
    await store.removeTheme('Anime')
    await store.removeTheme('Video editing')
  }, 15_000)
  it('keeps the words to use in a prompt, and not the prompt that is made fun of', async () => {
    phone.info.description = 'Comment LEAVES and I’ll send you all 12 prompts'
    phone.answers.push(heard, { ...read, title: 'Three words for a better forest', skills: [], onScreen: undefined, shown: [{ seconds: 1, text: 'Make it scary.' }, { seconds: 2, text: 'Make it scary.' }, {}], addresses: ['github.com/a/b', 'scary'], prompts: [{ text: 'Make it scary.', good: false }, { text: 'A forest at dawn.', good: true }], keywords: [{ word: '“Translucency”', to: 'To let sunlight through the leaves.', seconds: 9 }, { word: 'L-systems', to: '' }] })
    await store.save('https://www.instagram.com/reel/PPP/')
    await until(() => store.getState().items[0]?.status === 'ready')
    const item = store.getState().items[0]
    expect(item.title).toBe('Three words for a better forest')
    expect(item.notes.filter((n) => n.kind === 'prompt').map((n) => n.text)).toEqual(['A forest at dawn.', 'Use the word “Translucency” to let sunlight through the leaves.', 'Use the word “L-systems”.'])
    expect(item.notes[1].at).toBe(9)
    expect(await db.get('texts', item.id)).toMatchObject({ onScreen: 'Make it scary.\ngithub.com/a/b' })
  })
  it('drops vague prompts next to the right words, and words that are only the name of a tool', async () => {
    phone.info.description = 'Ten words for a better forest with AI'
    const keywords = ['Translucency', 'L-systems', 'Fog', 'Decals', 'Bloom', 'Cutter', 'GPT 6.3'].map((word) => ({ word, to: 'make it better' }))
    phone.answers.push(heard, { ...read, skills: [], onScreen: '', tools: [{ text: 'Cutter' }], keywords, prompts: ['go back', 'PLEASE', 'A forest at dawn with fog between the trees and light from behind.'].map((text) => ({ text, good: true })) })
    await store.save('https://www.instagram.com/reel/RRR/')
    await until(() => store.getState().items[0]?.status === 'ready')
    const prompts = store.getState().items[0].notes.filter((n) => n.kind === 'prompt').map((n) => n.text)
    expect(prompts).toHaveLength(6)
    expect(prompts[0]).toMatch(/^A forest at dawn/)
    expect(prompts.join()).not.toMatch(/go back|PLEASE|Cutter|GPT/)
  })
  it('asks for the words alone when a list is announced and they came mixed up with the jokes', async () => {
    phone.info.description = 'Ask for these five things instead'
    const five = ['Translucency', 'L-systems', 'Fog', 'Decals', 'Bloom']
    phone.answers.push(heard, { ...read, skills: [], onScreen: '', making: true, keywords: [], prompts: [...five.map((w) => `${w} turns the plain green forest into a better one`), 'go back', 'please'].map((text) => ({ text, good: true })) },
      { steps: '', keywords: five.map((word) => ({ word, to: 'makes the forest better' })) })
    await store.save('https://www.instagram.com/reel/SSS/')
    await until(() => store.getState().items[0]?.status === 'ready')
    expect(phone.sent).toHaveLength(3)
    expect(store.getState().items[0].notes.map((n) => n.text)).toEqual(five.map((w) => `Use the word “${w}” to make the forest better.`))
  })
  it('keeps the answer of Gemini as it came, and says when an announced list is missing', async () => {
    phone.info.description = 'These 12 magic keywords make a better forest'
    phone.answers.push(heard, { ...read, making: true, prompts: [{ text: 'A forest at dawn with fog between the trees.', good: true }], keywords: [] }, { keywords: [{ word: 'Fog', to: 'fill the valley' }], steps: '' })
    await store.save('https://www.instagram.com/reel/TTT/')
    await until(() => store.getState().items[0]?.status === 'ready')
    const { id, check } = store.getState().items[0]
    expect(check).toBe('It names 12 keywords to use, but they are not in Prompts yet.')
    const raw = JSON.parse((await db.get<{ raw: string }>('texts', id))!.raw)
    expect([raw.prompts[0].text, raw.second.keywords[0].word, raw.summary]).toEqual(['A forest at dawn with fog between the trees.', 'Fog', read.summary])
    await store.checked(id)
    expect(store.getState().items[0].check).toBeUndefined()
  })
  it('does not save a file half when the second question cannot be asked', async () => {
    phone.info.description = 'These 12 magic keywords make a better forest'
    phone.answers.push(heard, { ...read, making: true, keywords: [] })
    Object.assign(phone, { left: 2, said: '{"error":{"message":"Rate limit exceeded for model x (limit: 500 requests per day on Free Tier). Please retry in 19h36m46s"}}' })
    await store.save('https://www.instagram.com/reel/UUU/')
    await until(() => !!store.getState().items[0]?.problem)
    expect(store.getState().items[0]).toMatchObject({ status: 'unsorted', notes: [] })
  })
  it('has a copy of all notes from before its rules changed, and can put them back exactly', async () => {
    const id = await saved()
    const before = structuredClone(store.getState().items[0].notes)
    await db.put('misc', 'notesBefore', { rules: 0, at: 1, notes: {} })
    await db.put('misc', 'copied', 0)
    await db.put('texts', id, { id, caption: 'These 12 keywords', transcript: '', onScreen: '' })
    await store.sortAll(true)
    await until(() => phone.stores.get('misc')!.get('copied') === 1)
    expect(await db.get('misc', 'notesBefore')).toMatchObject({ rules: 1, notes: { [id]: before } })
    await until(() => !!store.getState().items[0].check)
    const asked = phone.sent.length
    await store.checked(id)
    await store.sortAll(true)
    // Looked at once, without Gemini, and not again after the user has seen it.
    expect([store.getState().items[0].check, phone.sent.length]).toEqual([undefined, asked])
    await store.moveNote(id, store.getState().items[0].notes[0])
    expect(store.getState().items[0].notes).not.toEqual(before)
    await store.restoreNotes()
    expect(store.getState().items[0].notes).toEqual(before)
  })
  it('reads every picture and every video of a post, and looks for lists in the pictures too', async () => {
    const file = (n: number, mime: string) => ({ path: `p${n}`, mime, size: 1, hash: `p${n}` })
    const files = [...Array.from({ length: 12 }, (_, n) => file(n, 'image/jpeg')), file(12, 'video/mp4'), file(13, 'video/mp4')]
    phone.answers.push({ transcript: 'First video speaks.' }, { transcript: 'Second video speaks.' }, { ...read, making: true, skills: [], onScreen: undefined, shown: [{ text: 'These 12 keywords make a better forest' }], prompts: [{ text: 'A forest at dawn with fog between the trees.', good: true }], keywords: [] }, { keywords: [], steps: '' })
    await store.takeBack([{ id: 'post', key: 'post', folder: 'Instagram Posts', theme: UNSORTED, kind: 'photo', title: 'A post', summary: '', tags: [], notes: [], files, status: 'unsorted', added: 1 }], [], {})
    await store.sortAll(true)
    await until(() => store.getState().items[0]?.status === 'ready')
    const sent = JSON.parse(phone.sent[2]).input as { type: string; text?: string }[]
    expect(sent.filter((p) => /^Picture \d+ of 12/.test(p.text ?? ''))).toHaveLength(12)
    expect(sent.some((p) => p.text?.startsWith('Pictures of video 2'))).toBe(true)
    expect(sent[0].text).toContain('First video speaks.\nSecond video speaks.')
    expect((await db.get<{ transcript: string }>('texts', 'post'))!.transcript).toBe('First video speaks.\nSecond video speaks.')
    // The list stands only in a picture: it is asked for once more, and the line says that it is missing.
    expect(JSON.parse(phone.sent[3]).input[0].text).toContain('These 12 keywords')
  })
  it('sorts a file from a backup that was never sorted, though the phone called it ready, and leaves a sorted one as it was', async () => {
    const one = (id: string, more: object) => ({ id, key: id, folder: 'Instagram Posts', theme: 'Food', kind: 'photo' as const, title: id, summary: 'Old.', tags: [], notes: [], files: [{ path: id, mime: 'image/jpeg', size: 1, hash: id }], status: 'ready' as const, added: 1, ...more })
    // Nothing about assistants, which would be looked at a second time.
    phone.answers.push({ ...read, title: 'Plants', summary: 'How plants grow.', skills: [], onScreen: '' })
    await store.takeBack([one('open', { theme: UNSORTED, summary: '' }), one('done', {})], [], {})
    await store.sortAll(true)
    await until(() => store.itemOf('open')?.theme === 'Education')
    expect(store.itemOf('done')).toMatchObject({ theme: 'Food', summary: 'Old.' })
    expect(phone.sent).toHaveLength(1)
  })
  it('says so when a list in the pictures of a post is missing', async () => {
    phone.answers.push({ ...read, making: true, skills: [], onScreen: undefined, shown: [{ text: 'These 12 keywords make a better forest' }], prompts: [], keywords: [], steps: 'Plant trees.' }, { keywords: [], steps: '' })
    await store.takeBack([{ id: 'post', key: 'post', folder: 'Instagram Posts', theme: UNSORTED, kind: 'photo', title: 'A post', summary: '', tags: [], notes: [], files: [{ path: 'q', mime: 'image/jpeg', size: 1, hash: 'q' }], status: 'unsorted', added: 1 }], [], {})
    await store.sortAll(true)
    await until(() => store.getState().items[0]?.status === 'ready')
    expect(store.getState().items[0].check).toContain('12 keywords')
  })
  it('asks for the recipe on its own when a file shows how something is made and none came', async () => {
    phone.info.description = 'How I made this forest'
    phone.answers.push(heard, { ...read, skills: [], onScreen: '', making: true }, { keywords: [], steps: '1. Soft light. 2. Shadows.' })
    await store.save('https://www.instagram.com/reel/QQQ/')
    await until(() => store.getState().items[0]?.status === 'ready')
    expect(phone.sent).toHaveLength(3)
    expect(JSON.parse(phone.sent[2]).input.map((i: { type: string }) => i.type)).toEqual(['text'])
    expect(store.getState().items[0].notes).toMatchObject([{ kind: 'prompt', text: '1. Soft light. 2. Shadows.' }])
  })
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
  it('keeps what a tool does with it when the user makes it a skill, and when they change their mind', async () => {
    phone.info.description = 'Made with AI.'
    phone.answers.push(heard, { ...read, onScreen: '', skills: [], tools: [{ text: 'Cutter', does: 'cuts pauses', unsure: false }] })
    await store.save('https://www.instagram.com/reel/PPP/')
    await until(() => store.getState().items[0]?.status === 'ready')
    const { id } = store.getState().items[0]
    const cutter = () => store.itemOf(id)!.notes.filter((n) => n.text.startsWith('Cutter'))
    expect(cutter().map((n) => n.kind)).toEqual(['tool', 'feature'])
    await store.moveNote(id, cutter()[0], 'skill')
    expect(cutter()).toMatchObject([{ kind: 'skill', text: 'Cutter', use: 'Cuts pauses' }])
    await store.moveNote(id, cutter()[0], 'tool')
    expect(cutter().map((n) => `${n.kind} ${n.text}`)).toEqual(['tool Cutter', 'feature Cutter: Cuts pauses'])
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

describe('reading one file again', () => {
  it('copes with an answer that leaves things out', async () => {
    phone.answers.push({}, { summary: 'Only this.', theme: 'Food' })
    await store.addOwn(own('Sparse answer.mp4', 'w0'))
    await settled()
    const item = store.getState().items[0]
    expect(item).toMatchObject({ status: 'ready', summary: 'Only this.', theme: 'Food', tags: [], notes: [] })
    expect(await db.get('texts', item.id)).toMatchObject({ transcript: '', onScreen: '' })
  })
  it('is planned to go on by itself before it starts, in case the app is swiped away', async () => {
    await store.addOwn(own('Swiped.mp4', 'w1'))
    await settled()
    await vi.waitFor(() => expect(store.getState().items[0].noted).toBeTruthy())
    phone.wake = 0
    let planned = 0
    const reading = phone.reading
    Object.defineProperty(phone, 'reading', { configurable: true, get: () => { planned ||= phone.wake; return reading }, set: () => {} })
    const { id } = store.getState().items[0]
    await store.readAgain(id)
    await until(() => store.itemOf(id)?.again === undefined)
    Object.defineProperty(phone, 'reading', { configurable: true, writable: true, value: reading })
    expect(planned).toBeGreaterThan(Date.now())
  })
})

describe('when the Gemini limit is reached', () => {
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
  it('waits out a limit of a few moments without giving up', async () => {
    Object.assign(phone, { left: 0, said: 'Please retry in 0.05s.' })
    await store.addOwn(own('Short wait.mp4', 'q4'))
    await until(() => phone.sent.length >= 2)
    phone.left = Infinity
    await until(() => store.getState().items[0].status === 'ready')
  })
  it('does not wait for tomorrow when one model is out for the day and the other only busy for a moment', async () => {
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

describe('folders inside a theme', () => {
  const ANIME = 'Comedy & Entertainment', HERE = ['Files', ANIME]
  const mine = (i: { title: string }) => store.getState().items.find((n) => n.title === i.title)!
  const at = (title: string) => mine({ title }).sub
  beforeEach(async () => {
    for (const p of [...store.getState().inside]) await store.removeInside(p)
    phone.reading = { ...phone.reading, theme: ANIME }
  })
  const add = async (...titles: string[]) => { for (const t of titles) await store.addOwn([{ ...own(`${t}.mp4`, t)[0] }]); await settled() }

  it('belong to one theme in one folder, two deep at most, and are real folders', async () => {
    await add('Clip one')
    expect(await store.addInside(HERE, 'Five Sisters')).toBeUndefined()
    expect(await store.addInside([...HERE, 'Five Sisters'], 'Mika')).toBeUndefined()
    expect(await store.addInside([...HERE, 'Five Sisters', 'Mika'], 'Deeper')).toMatch(/No folder/)
    expect(await store.addInside(HERE, 'five sisters')).toMatch(/already/)
    expect(await store.addInside(['Files', UNSORTED], 'X')).toMatch(/No folder/)
    await store.setInside(mine({ title: 'Clip one' }).id, ['Five Sisters', 'Mika'])
    expect([...phone.disk.keys()]).toEqual([`Files/${ANIME}/Five Sisters/Mika/Clip one.mp4`])
    expect(store.insideAll()).toEqual([[...HERE, 'Five Sisters'], [...HERE, 'Five Sisters', 'Mika']])
    await store.setInside(mine({ title: 'Clip one' }).id, [])
    expect([...phone.disk.keys()]).toEqual([`Files/${ANIME}/Clip one.mp4`])
  })

  it('get a new file in the same reading, and never ask anything extra', async () => {
    await store.addInside(HERE, 'Five Sisters')
    await store.addInside([...HERE, 'Five Sisters'], 'Mika')
    phone.reading = { ...phone.reading, inside: `${ANIME} / Five Sisters / Mika` }
    phone.sent.length = 0
    await add('New clip')
    await store.runChecks()
    const withFolders = phone.sent.length
    expect([...phone.disk.keys()]).toEqual([`Files/${ANIME}/Five Sisters/Mika/New clip.mp4`])
    for (const p of [...store.getState().inside]) await store.removeInside(p)
    phone.reading = { ...phone.reading, inside: undefined }
    phone.sent.length = 0
    await add('Same without folders')
    await store.runChecks()
    expect(phone.sent.length).toBe(withFolders)
    // Without such folders they are not even mentioned.
    expect(phone.sent.join('')).not.toContain('folders inside themes')
  })

  it('do not send or move what was saved before', async () => {
    await add('Old clip')
    phone.sent.length = 0
    await store.addInside(HERE, 'Five Sisters')
    await store.runChecks()
    await store.sortAll(true)
    expect(phone.sent).toHaveLength(0)
    expect(at('Old clip')).toBeUndefined()
    expect(store.getState().message?.text).toMatch(/Older ones you can move there/)
  })

  it('are only used with the theme and the folder the file really goes to', async () => {
    await store.addInside(HERE, 'Five Sisters')
    await store.addInside(['YouTube', ANIME], 'Elsewhere')
    phone.reading = { ...phone.reading, theme: 'Food', inside: `${ANIME} / Five Sisters` }
    await add('Dinner scene')
    expect([...phone.disk.keys()]).toEqual(['Files/Food/Dinner scene.mp4'])
    expect(phone.sent.join('')).not.toContain('Elsewhere')
  })

  it('work in a level-one folder of the user as well', async () => {
    await store.addFolder('Collection')
    await store.addInside(['Collection', ANIME], 'Five Sisters')
    phone.reading = { ...phone.reading, folder: 'Collection', inside: `Collection / ${ANIME} / Five Sisters` }
    await add('Far clip')
    expect([...phone.disk.keys()]).toEqual([`Collection/${ANIME}/Five Sisters/Far clip.mp4`])
    await store.remove(mine({ title: 'Far clip' }).id)
    await store.removeFolder('Collection')
    expect(store.insideAll()).toEqual([])
  })

  it('leave a file alone that the user put in its place, also when it is read again', async () => {
    await add('By hand')
    await store.addInside(HERE, 'Five Sisters')
    const { id } = mine({ title: 'By hand' })
    await store.setInside(id, ['Five Sisters'])
    await store.setInside(id, [])
    phone.reading = { ...phone.reading, inside: `${ANIME} / Five Sisters` }
    await store.readAgain(id)
    await until(() => store.itemOf(id)?.again === undefined)
    expect(at('By hand')).toBeUndefined()
  })

  it('take a new song in the question that picks its theme', async () => {
    await store.addInside(['Spotify', 'Love Songs'], 'Slow ones')
    phone.reading = { places: [{ file: 1, theme: 'Love Songs / Slow ones' }] }
    phone.sent.length = 0
    await store.takeBack([{ id: 'song1', key: 'spotify:abc', folder: 'Spotify', theme: UNSORTED, kind: 'audio', title: 'Band - Window', summary: 'Song by Band.', tags: [], notes: [], status: 'ready', added: 1, files: [{ path: `Spotify/${UNSORTED}/Band - Window.m4a`, mime: 'audio/mp4', size: 1, hash: 'sng' }] }], [], {})
    phone.disk.set(`Spotify/${UNSORTED}/Band - Window.m4a`, 't')
    await store.runChecks()
    expect(phone.sent).toHaveLength(1)
    expect([...phone.disk.keys()]).toEqual(['Spotify/Love Songs/Slow ones/Band - Window.m4a'])
  })

  it('keep their files when renamed, and give them back when removed', async () => {
    await add('Clip c', 'Clip d')
    await store.addInside(HERE, 'Five Sisters')
    await store.addInside([...HERE, 'Five Sisters'], 'Mika')
    await store.setInside(mine({ title: 'Clip c' }).id, ['Five Sisters', 'Mika'])
    await store.setInside(mine({ title: 'Clip d' }).id, ['Five Sisters'])
    await store.renameInside([...HERE, 'Five Sisters'], 'Quints')
    expect([...phone.disk.keys()].sort()).toEqual([`Files/${ANIME}/Quints/Clip d.mp4`, `Files/${ANIME}/Quints/Mika/Clip c.mp4`])
    // Only other capitals: the same folder for the device, and no second copy of a name.
    await store.renameInside([...HERE, 'Quints', 'Mika'], 'MIKA')
    expect(at('Clip c')).toEqual(['Quints', 'MIKA'])
    expect([...phone.disk.keys()].some((p) => p.includes('[2]'))).toBe(false)
    await store.renameTheme(ANIME, 'Shows')
    expect(at('Clip c')).toEqual(['Quints', 'MIKA'])
    expect(store.insideAll()).toEqual([['Files', 'Shows', 'Quints'], ['Files', 'Shows', 'Quints', 'MIKA']])
    await store.removeInside(['Files', 'Shows', 'Quints'])
    expect([...phone.disk.keys()].sort()).toEqual(['Files/Shows/Clip c.mp4', 'Files/Shows/Clip d.mp4'])
    expect(store.insideAll()).toEqual([])
    await store.renameTheme('Shows', ANIME)
  })

  it('are left behind when a file goes to another theme or folder', async () => {
    await add('Clip e')
    await store.addInside(HERE, 'Five Sisters')
    const { id } = mine({ title: 'Clip e' })
    await store.setInside(id, ['Five Sisters'])
    await store.setTheme(id, 'Music')
    expect([...phone.disk.keys()]).toEqual(['Files/Music/Clip e.mp4'])
    expect(store.itemOf(id)).toMatchObject({ sub: undefined, kept: undefined })
    expect(store.insideAll()).toEqual([[...HERE, 'Five Sisters']])
  })

  it('come back with a backup', async () => {
    await store.takeBack([], [], { inside: [[...HERE, 'Five Sisters', 'Mika']] })
    expect(store.insideAll()).toHaveLength(2)
  })
})
