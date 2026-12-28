import { reducedMotion } from '../platform/motion'

export interface ScrollBookmark { top: number; atEnd: boolean; readonly moving: boolean }
// A panel can contain both the inserted tracks and the playlist. Each list
// contributes its own measured height changes to the same return position.
export const scrollBookmarks = new WeakMap<Window | HTMLElement, ScrollBookmark>()

/** Keep the destination live while virtual rows replace their estimated heights. */
export function createScrollMotion() {
  let frame = 0, finish: ((completed: boolean) => void) | undefined
  function cancel() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    finish?.(false)
    finish = undefined
  }
  async function start(from: number, destination: () => number, apply: (top: number) => void) {
    cancel()
    if (reducedMotion.value) { apply(destination()); return true }
    const at = performance.now()
    return new Promise<boolean>(resolve => {
      finish = resolve
      const step = (now: number) => {
        const progress = reducedMotion.value ? 1 : Math.max(0, Math.min(1, (now - at) / 320))
        apply(from + (destination() - from) * (1 - (1 - progress) ** 3))
        if (progress < 1) frame = requestAnimationFrame(step)
        else { frame = 0; finish = undefined; resolve(true) }
      }
      frame = requestAnimationFrame(step)
    })
  }
  return { start, cancel, get active() { return Boolean(frame) } }
}
