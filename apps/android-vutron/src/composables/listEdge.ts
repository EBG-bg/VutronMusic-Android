/** Visible part of the scrollport, excluding the controls under the active finger. */
export function listEdge(list: HTMLElement, scroll: Element, x: number, y: number, controls: Element[]) {
  const rect = list.getBoundingClientRect()
  const port = scroll === document.scrollingElement ? { top: 0, bottom: innerHeight } : scroll.getBoundingClientRect()
  let top = Math.max(rect.top, port.top, 0), bottom = Math.min(rect.bottom, port.bottom, innerHeight)
  for (const control of controls) {
    const r = control.getBoundingClientRect()
    if (x < r.left || x > r.right || !r.height) continue
    if (control.matches('.track-selection-bar')) top = Math.max(top, r.bottom)
    else if (r.top > port.top) bottom = Math.min(bottom, r.top)
  }
  if (x < rect.left || x > rect.right || bottom - top < 16) return
  const zone = Math.min(52, (bottom - top) / 5)
  const hitY = Math.min(bottom - 6, Math.max(top + 6, y))
  const depth = Math.min(1, Math.max(-1, y < top + zone ? (y - top - zone) / zone : y > bottom - zone ? (y - bottom + zone) / zone : 0))
  return { hitY, depth, nearEnd: depth > 0 && rect.bottom - bottom <= zone * 2 }
}

export function listScrollTarget(element: HTMLElement) {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) return node
  }
  return document.scrollingElement ?? document.documentElement
}

export function listControls(list: HTMLElement) {
  const scope = list.closest('.page') ?? list
  return [...document.querySelectorAll('.mini-player,.bottom-nav'), ...scope.querySelectorAll('.track-selection-bar')]
}
