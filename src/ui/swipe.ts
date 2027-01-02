import { useEffect, useLayoutEffect, useRef } from 'react'
import { swiped } from '../lib/order'

const still = matchMedia('(prefers-reduced-motion: reduce)')
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'

/** Something below the finger that moves sideways itself, such as the photos of a post. It comes first until its end is reached. */
function sideways(from: Element, page: Element): { left: boolean; right: boolean } {
  for (let e: Element | null = from; e && e !== page; e = e.parentElement) {
    // A video of a post that fills the screen covers the others, so nothing below it can be seen moving.
    if (e === document.fullscreenElement) break
    if (e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX)) return { left: e.scrollLeft < 2, right: e.scrollLeft + e.clientWidth > e.scrollWidth - 2 }
  }
  return { left: true, right: true }
}
/** Places where a finger means something else: typing, sliders, and the time bar of a video. */
function taken(e: Element, y: number): boolean {
  if (e.closest('input, select, textarea, dialog')) return true
  const video = e.closest('video')
  const box = video?.getBoundingClientRect()
  return !!box && y > box.bottom - Math.min(84, box.height * 0.3)
}

type Way = 1 | -1
/**
 * Goes to what lies beside with a finger, a touchpad, a mouse or the arrow keys. `shown` says what is on the page now, so that the new one comes in from the right side.
 * `moving` is the part that goes along with the finger, `mouse` the part that can be dragged with a mouse.
 */
export function useSwipe({ shown, can, go, first, moving, mouse }: { shown: string; can: (by: Way) => boolean; go: (by: Way) => void; /** What has to be asked for at the very moment the finger lifts. */ first?: () => Promise<unknown> | undefined; moving: () => HTMLElement | null | undefined; mouse: string }) {
  const page = useRef<HTMLDivElement>(null)
  const now = useRef({ can, go, first, moving })
  now.current = { can, go, first, moving }
  const came = useRef<Way | 0>(0)
  useLayoutEffect(() => {
    const [part, by] = [now.current.moving(), came.current]
    came.current = 0
    if (!part) return
    part.style.transform = part.style.opacity = ''
    if (by && !still.matches) part.animate([{ transform: `translateX(${by * 45}%)`, opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: EASE })
  }, [shown])
  useEffect(() => {
    const box = page.current
    if (!box) return
    let from: { x: number; y: number; at: number; free: { left: boolean; right: boolean }; on: boolean } | undefined
    let busy = false
    const back = () => {
      const part = now.current.moving()
      if (!part?.style.transform) return
      const was = part.style.transform
      part.style.transform = ''
      if (!still.matches) part.animate([{ transform: was }, { transform: 'none' }], { duration: 220, easing: EASE })
    }
    const leave = async (by: Way) => {
      const part = now.current.moving()
      busy = true
      const asked = Promise.resolve(now.current.first?.()).catch(() => undefined)
      if (part && !still.matches) {
        const end = { transform: `translateX(${-by * 60}%)`, opacity: 0 }
        const out = part.animate([{ transform: part.style.transform || 'none', opacity: 1 }, end], { duration: 130, easing: 'ease-in', fill: 'forwards' })
        // Its own end is not waited for: that comes late when little is being drawn.
        await new Promise((r) => setTimeout(r, 130))
        Object.assign(part.style, { transform: end.transform, opacity: '0' })
        out.cancel()
      }
      await Promise.race([asked, new Promise((r) => setTimeout(r, 1000))])
      busy = false
      // Back was pressed meanwhile: the next file must not take the place of the folder.
      if (!box.isConnected) return
      came.current = by
      now.current.go(by)
      // Should nothing have changed after all, the page comes back.
      setTimeout(() => { if (came.current) { came.current = 0; if (part) part.style.transform = part.style.opacity = '' } }, 400)
    }
    const start = (x: number, y: number, on: Element) => { from = busy || came.current || taken(on, y) || getSelection()?.type === 'Range' ? undefined : { x, y, at: Date.now(), free: sideways(on, box), on: false } }
    const move = (x: number, y: number) => {
      if (!from) return
      const [dx, dy] = [x - from.x, y - from.y]
      if (!from.on) {
        if (Math.hypot(dx, dy) < 10) return
        if (Math.abs(dx) < Math.abs(dy) * 1.2 || !(dx < 0 ? from.free.right : from.free.left)) { from = undefined; return }
        from.on = true
      }
      const part = now.current.moving()
      // At the last file the page gives way a little, and no more.
      if (part && !still.matches) part.style.transform = `translateX(${now.current.can(dx < 0 ? 1 : -1) ? dx : dx / 5}px)`
    }
    const end = (x: number, y: number) => {
      const was = from
      from = undefined
      if (!was?.on) return
      const by = swiped(x - was.x, y - was.y, Date.now() - was.at, box.clientWidth)
      if (by && now.current.can(by)) void leave(by); else back()
    }
    const stop = () => { from = undefined; back() }
    const touch = (e: TouchEvent) => (e.touches.length > 1 ? stop() : start(e.touches[0].clientX, e.touches[0].clientY, e.target as Element))
    const slide = (e: TouchEvent) => (e.touches.length > 1 ? stop() : move(e.touches[0].clientX, e.touches[0].clientY))
    const lift = (e: TouchEvent) => end(e.changedTouches[0].clientX, e.changedTouches[0].clientY)
    const press = (e: MouseEvent) => {
      const on = e.target as Element
      // The photos of a post are dragged by themselves.
      if (e.button || !on.closest(mouse) || on.closest('button, a, .track')) return
      start(e.clientX, e.clientY, on)
      const drag = (m: MouseEvent) => move(m.clientX, m.clientY)
      const up = (u: MouseEvent) => {
        removeEventListener('mousemove', drag); removeEventListener('mouseup', up)
        // A drag is no click, which would start or stop the video.
        if (from?.on) { const no = (c: Event) => { c.preventDefault(); c.stopPropagation() }; addEventListener('click', no, { capture: true, once: true }); setTimeout(() => removeEventListener('click', no, true), 50) }
        end(u.clientX, u.clientY)
      }
      addEventListener('mousemove', drag); addEventListener('mouseup', up)
    }
    // Two fingers on a touchpad. It rolls on for a while after the fingers are gone, so one movement counts once, until it has been quiet.
    let pad: { sum: number; free: { left: boolean; right: boolean }; done: boolean; quiet?: ReturnType<typeof setTimeout> } | undefined
    const roll = (e: WheelEvent) => {
      const on = e.target as Element
      if (!pad && (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) < Math.abs(e.deltaY) * 1.2 || on.closest('input, select, textarea, dialog'))) return
      pad ??= { sum: 0, free: sideways(on, box), done: false }
      const mine = pad
      clearTimeout(mine.quiet)
      mine.quiet = setTimeout(() => { pad = undefined; if (!mine.done) back() }, 160)
      if (Math.abs(e.deltaX) < Math.abs(e.deltaY)) return
      if (!(e.deltaX > 0 ? mine.free.right : mine.free.left)) return
      e.preventDefault()
      if (mine.done || busy || came.current) return
      mine.sum += e.deltaX
      const by = mine.sum > 0 ? 1 : -1
      const part = now.current.moving()
      if (now.current.can(by) && Math.abs(mine.sum) > 70) { mine.done = true; void leave(by) }
      else if (part && !still.matches) part.style.transform = `translateX(${now.current.can(by) ? -mine.sum : Math.max(-40, Math.min(40, -mine.sum / 5))}px)`
    }
    const noGhost = (e: Event) => { if ((e.target as Element).closest('img')) e.preventDefault() }
    const key = (e: KeyboardEvent) => {
      const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      // Otherwise the list that was used last would take the next choice, and the file would move.
      if (by && (e.target as Element).closest?.('select')) e.preventDefault()
      if (!by || busy || came.current || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || document.querySelector('dialog[open]') || (e.target as Element).closest?.('input, textarea, video, .track')) return
      if (now.current.can(by)) { e.preventDefault(); void leave(by) }
    }
    const calm = { passive: true }
    box.addEventListener('touchstart', touch, calm); box.addEventListener('touchmove', slide, calm); box.addEventListener('touchend', lift, calm); box.addEventListener('touchcancel', stop, calm)
    box.addEventListener('mousedown', press); box.addEventListener('wheel', roll, { passive: false }); box.addEventListener('dragstart', noGhost); addEventListener('keydown', key)
    return () => {
      box.removeEventListener('touchstart', touch); box.removeEventListener('touchmove', slide); box.removeEventListener('touchend', lift); box.removeEventListener('touchcancel', stop)
      clearTimeout(pad?.quiet); box.removeEventListener('mousedown', press); box.removeEventListener('wheel', roll); box.removeEventListener('dragstart', noGhost); removeEventListener('keydown', key)
    }
  }, [mouse, !!shown])
  return page
}
