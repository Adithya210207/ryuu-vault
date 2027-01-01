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
