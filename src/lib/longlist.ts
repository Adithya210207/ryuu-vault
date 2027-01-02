/**
 * The player Spotify offers to other websites stops after 100 songs. Its normal public page shows all of them to
 * everyone, but only draws the rows that are on the screen, so the page is scrolled from top to bottom and read.
 */
import { native } from './native'
import type { Track } from './engine'

/** Without a new row for this long, what was read so far has to do. */
const STUCK = 20_000

/** Runs again and again inside the page: reads the rows on the screen and scrolls on. Gives its text once it is done. */
const STEP = `(() => {
  const now = Date.now()
  const s = window.ryuuRows ??= { rows: {}, empty: {}, total: 0, last: now }
  const grid = [...document.querySelectorAll('main [role="grid"][aria-rowcount]')].find((g) => g.querySelector('a[href*="/track/"]'))
  const drawn = []
  if (grid) {
    s.total = Number(grid.getAttribute('aria-rowcount')) - 1
    for (const row of grid.querySelectorAll('[role="row"][aria-rowindex]')) {
      const at = Number(row.getAttribute('aria-rowindex')) - 2
      if (at < 0) continue
      drawn.push([at, row])
      if (s.rows[at] || s.rows[at] === 0) continue
      const song = row.querySelector('a[href*="/track/"]')
      const other = !song && !!row.querySelector('a[href*="/episode/"]')
      // A row that stays empty for ten seconds counts as missing (null), but is still taken if it fills in later.
      if (!song && !other && (at in s.rows || (s.empty[at] = (s.empty[at] ?? 0) + 1) < 40)) continue
      s.rows[at] = song ? [
        song.getAttribute('href').split('/track/')[1].split(/[?/#]/)[0],
        song.textContent,
        [...new Set([...row.querySelectorAll('a[href*="/artist/"]')].map((a) => a.textContent))].join(', '),
        (row.innerText.match(/\\d+(:\\d\\d)+/g) ?? []).pop() ?? '',
      ] : other ? 0 : null
      s.last = now
    }
  }
  let next = 0
  while (next in s.rows) next++
  if ((s.total > 0 && next >= s.total) || now - s.last > ${STUCK}) return JSON.stringify({ total: s.total, rows: Object.keys(s.rows).map(Number).sort((a, b) => a - b).map((at) => s.rows[at]) })
  drawn.sort((a, b) => a[0] - b[0])
  if (drawn.length && drawn[0][0] > next) drawn[0][1].scrollIntoView({ block: 'end' })
  else if (drawn.length && drawn[drawn.length - 1][0] < next) drawn[drawn.length - 1][1].scrollIntoView({ block: 'start' })
  return null
})()`

/** What the page gave: its songs in their order, and how many rows of the list it did not show. */
export function readRows(text: string): { tracks: Track[]; missing: number } {
  const { total, rows } = JSON.parse(text) as { total: number; rows: ([string, string, string, string] | 0 | null)[] }
  const tracks = rows.flatMap((row): Track[] => {
    if (!row || !/^[A-Za-z\d]+$/.test(row[0]) || !row[1]) return []
    return [{ id: row[0], title: row[1].trim(), artist: row[2].replace(/\u00a0/g, ' ').trim(), seconds: row[3].split(':').reduce((sum, part) => sum * 60 + Number(part), 0) }]
  })
  return { tracks, missing: Math.max(0, total - tracks.length - rows.filter((row) => row === 0).length) }
}

export const readLongList = async (url: string) => readRows((await native.readPage({ url, script: STEP })).text)
