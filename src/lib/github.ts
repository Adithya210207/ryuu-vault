/** How many stars a project has on GitHub. Asked only for links that lead there, and remembered for a day. */
import { useEffect, useState } from 'react'
import { db } from './db'

/** `stars` is undefined when GitHub does not know the project: the link was misread, or it is gone. */
type Known = { stars?: number; at: number }
let known: Record<string, Known> | undefined
const asking = new Map<string, Promise<Known | undefined>>()
const DAY = 24 * 60 * 60_000

/** "owner/project", whatever page of it the link leads to. */
export function repoOf(link?: string): string | undefined {
  const found = /^https:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)/i.exec(link ?? '')
  return found && !/^(topics|search|orgs|features|marketplace|sponsors|collections)$/i.test(found[1]) ? `${found[1]}/${found[2].replace(/\.git$/, '')}` : undefined
}

async function ask(repo: string): Promise<Known | undefined> {
  known ??= (await db.get<Record<string, Known>>('misc', 'github')) ?? {}
  const old = known[repo]
  if (old && Date.now() - old.at < DAY) return old
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}`, { headers: { Accept: 'application/vnd.github+json' } })
    // Too many questions in an hour, or no connection: yesterday's number is better than none.
    if (!res.ok && res.status !== 404) return old
    const now: Known = { stars: res.ok ? ((await res.json()) as { stargazers_count: number }).stargazers_count : undefined, at: Date.now() }
    known = { ...known, [repo]: now }
    await db.put('misc', 'github', known)
    return now
  } catch { return old }
}

/** 950, 12.4k, 1.2m */
export const shortNumber = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}m` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)).replace('.0', '')

export function useStars(link?: string): { stars?: number; missing?: boolean } {
  const repo = repoOf(link)
  const [got, setGot] = useState<Known>()
  useEffect(() => {
    setGot(undefined)
    if (!repo) return
    let live = true
    if (!asking.has(repo)) asking.set(repo, ask(repo).finally(() => asking.delete(repo)))
    void asking.get(repo)!.then((k) => { if (live) setGot(k) })
    return () => { live = false }
  }, [repo])
  return { stars: got?.stars, missing: !!got && got.stars === undefined }
}

// ---- finding a project by its name

/** What was found for a name, or undefined for "nothing that is certainly it". Asked again after a month. */
type Found = Record<string, { link?: string; at: number }>
const MONTH = 30 * DAY
const bare = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
type Repo = { full_name: string; name: string; stargazers_count: number; description?: string | null; topics?: string[]; archived?: boolean }

/** The one project that a name can only mean: called exactly that, made for AI assistants, known, and far ahead of any other of that name. */
export function theOne(name: string, repos: Repo[]): Repo | undefined {
  const wanted = bare(name)
  const same = repos.filter((r) => [wanted, `${wanted}skill`, `${wanted}skills`].includes(bare(r.name)) && /skill|claude|agent|codex|plugin/i.test(`${r.name} ${r.description ?? ''} ${(r.topics ?? []).join(' ')}`))
    .sort((a, b) => b.stargazers_count - a.stargazers_count)
  const [first, second] = same
  return first && first.stargazers_count >= 100 && first.stargazers_count >= 5 * (second?.stargazers_count ?? 0) ? first : undefined
}

const json = async (path: string) => {
  const res = await fetch(`https://api.github.com/${path}`, { headers: { Accept: 'application/vnd.github+json' } })
  if (!res.ok) throw new Error(String(res.status))
  return res.json() as Promise<unknown>
}
/** The link of a skill that a file only names. Throws when GitHub cannot be asked now. */
export async function findProject(name: string): Promise<string | undefined> {
  const key = bare(name)
  if (key.length < 3) return undefined
  const all = (await db.get<Found>('misc', 'projects')) ?? {}
  const old = all[key]
  if (old && Date.now() - old.at < MONTH) return old.link
  // Anthropic keeps its own skills together in one project, each in a folder of that name.
  const shelf = await db.get<{ names: string[]; at: number }>('misc', 'shelf')
  let names = shelf?.names
  if (!shelf || Date.now() - shelf.at > MONTH) {
    names = ((await json('repos/anthropics/skills/contents/skills')) as { name: string; type: string }[]).filter((f) => f.type === 'dir').map((f) => f.name)
    await db.put('misc', 'shelf', { names, at: Date.now() })
  }
  const folder = names!.find((n) => bare(n) === key)
  const one = folder ? undefined : theOne(name, ((await json(`search/repositories?q=${encodeURIComponent(`${name} in:name`)}&sort=stars&per_page=20`)) as { items: Repo[] }).items)
  const link = folder ? `https://github.com/anthropics/skills/tree/main/skills/${folder}` : one && `https://github.com/${one.full_name}`
  await db.put('misc', 'projects', { ...((await db.get<Found>('misc', 'projects')) ?? {}), [key]: { link, at: Date.now() } })
  return link
}
