import { computed, nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'

interface Gesture {
  kind: 'touch' | 'pointer'
  id: number
  x: number
  y: number
  target: Element
  current: string
  claimed: boolean
  travel: number
  base: number
  searchPressAt?: number
  strip?: { left: number; right: number }
}

/** Set one frame of explicit positioning before Vue puts on its leave classes. */
export function prepareNavigationSwipeLeave(element: Element, distance: number, width?: number, direction = Math.sign(distance)) {
  element.removeAttribute('data-swiping')
  if (!(element instanceof HTMLElement)) return
  if (width && direction) {
    element.setAttribute('data-swipe-commit', '')
    element.style.setProperty('--page-leave-start', distance + 'px')
    element.style.setProperty('--page-leave-end', direction * width + 'px')
    return
  }
  if (!distance) return
  element.style.setProperty('--page-leave-start', distance + 'px')
  element.style.setProperty('--page-leave-end', distance + Math.sign(distance) * 48 + 'px')
  element.style.translate = 'none'
  element.style.transform = `translateX(${distance}px)`
  element.style.transition = 'none'
  element.getBoundingClientRect()
  queueMicrotask(() => { element.style.removeProperty('transform'); element.style.removeProperty('transition') })
}

export function prepareNavigationSwipeEnter(element: Element, distance: number, width: number, direction: number) {
  if (!(element instanceof HTMLElement) || !direction) return
  element.setAttribute('data-swipe-commit', '')
  element.style.setProperty('--page-enter-start', distance - direction * width + 'px')
}

export function finishNavigationSwipeEnter(element: Element) {
  element.removeAttribute('data-swipe-commit')
  element.removeAttribute('data-swipe-interrupted')
  if (element instanceof HTMLElement) element.style.removeProperty('--page-enter-start')
}

// Nested listeners see the same DOM event even when the WebView makes it non-cancelable.
const consumedMoves = new WeakSet<Event>()

/** Taps and vertical scrolling stay with the surface; only a clear horizontal drag changes its tabs. */
export function useMainNavigationSwipe<T extends string>(
  tabs: Readonly<Ref<readonly T[]>>,
  current: Readonly<Ref<string>>,
  enabled: () => boolean,
  navigate: (tab: T) => void,
  options: {
    allowLyrics?: () => boolean; yieldAtBoundary?: () => boolean; viewport?: () => HTMLElement | undefined
    previewTop?: (tab: T) => number
  } = {},
) {
  const offset = ref(0), holding = ref(false), position = ref<number>(), releasedOffset = ref(0)
  const neighbor = ref<T>(), travel = ref(1), releasedDirection = ref(0), peekTop = ref(0)
  let gesture: Gesture | undefined
  let suppressClick = false
  let releaseRevision = 0
  let releasedTo: T | undefined
  const style = computed(() => ({ '--page-swipe-x': offset.value ? `${offset.value}px 0` : 'none' }))
  const peekStyle = computed(() => {
    const rest = (offset.value < 0 ? 1 : -1) * travel.value
    const top = neighbor.value && options.previewTop ? options.previewTop(neighbor.value) : peekTop.value
    return {
      '--swipe-peek-rest': rest + 'px',
      '--swipe-peek-x': (offset.value + rest) + 'px',
      '--swipe-peek-y': top + 'px',
      top: top + 'px',
    }
  })
  function hideCommittedPeek(element: Element) {
    element.setAttribute(current.value === releasedTo ? 'data-peek-replaced' : 'data-peek-retract', '')
  }
  function prepareEnter(element: Element) {
    if (options.viewport && current.value === releasedTo) prepareNavigationSwipeEnter(element, releasedOffset.value, travel.value, releasedDirection.value)
  }
  function prepareLeave(element: Element) {
    element.removeAttribute('data-slide-active')
    element.setAttribute('data-slide-leaving', '')
    element.setAttribute('inert', '')
    if (current.value === releasedTo) prepareNavigationSwipeLeave(element, releasedOffset.value, options.viewport ? travel.value : undefined, releasedDirection.value)
  }
  // Preserve the position sampled above when a new swipe takes over a settle.
  function takeOver(element: HTMLElement, viewport: HTMLElement) {
    if (element.hasAttribute('data-swipe-commit')) {
      finishNavigationSwipeEnter(element)
      element.setAttribute('data-swipe-interrupted', '')
    }
    for (const leaving of viewport.querySelectorAll(':scope > [data-slide-leaving], :scope > [data-peek-retract]'))
      leaving.setAttribute('data-peek-replaced', '')
  }


  function detach() {
    document.removeEventListener('pointermove', pointerMove)
    document.removeEventListener('pointerup', pointerEnd)
    document.removeEventListener('pointercancel', cancel)
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('blur', cancel)
    window.removeEventListener('resize', cancel)
  }
  function reset() { gesture = undefined; offset.value = 0; holding.value = false; position.value = undefined; neighbor.value = undefined; detach() }
  function cancel() { if (gesture?.claimed) suppressClick = true; reset() }
  function visibility() { if (document.visibilityState !== 'visible') cancel() }
  function begin(kind: Gesture['kind'], id: number, x: number, y: number, event: Event) {
    cancel(); suppressClick = false; releasedOffset.value = 0; releasedDirection.value = 0; releasedTo = undefined
    if (!enabled() || event.defaultPrevented || !tabs.value.includes(current.value as T)) return
    const target = event.target as Element | null
    if (!target?.closest || target.closest('[inert],textarea,select,[contenteditable]:not([contenteditable=false]),[role=slider],[role=textbox],video,.thumb-range,.lyric-offset-control,.offset-slider,.arc-wheel-control,.hero-carousel,.plugin-result-strip,.plugin-banners,.sort-handle,.playlist-drag-handle,.plugin-order-handle,.plugin-priority-handle,.custom-playlists,[data-sheet-drag-handle],[data-no-page-swipe],[draggable=true]')) return
    // Touch taps focus on release. Keep that native path, and reserve an already
    // focused field, mouse/pen input and long presses for editing and selection.
    const field = target.closest('input')
    if (field && (kind !== 'touch' || field === document.activeElement || field.disabled || field.readOnly
      || !field.matches('input[type=search]') || !field.closest('.search-box,.remote-search-box,.bili-uid-form'))) return
    if (!options.allowLyrics?.() && target.closest('.original-lyrics-view')) return
    let strip: Gesture['strip']
    for (let node: Element | null = target; node && !node.classList.contains('page-stage'); node = node.parentElement) {
      if (node === field || node.scrollWidth <= node.clientWidth + 2 || !/auto|scroll/.test(getComputedStyle(node).overflowX)) continue
      if (!node.matches('.search-categories.navigation-tabs')) return
      strip = { left: node.scrollLeft, right: node.scrollWidth - node.clientWidth - node.scrollLeft }
    }
    const viewport = options.viewport?.()
    // Geometry is captured once per gesture; don't cause layout on touchmove.
    travel.value = viewport?.clientWidth || innerWidth
    gesture = { kind, id, x, y, target, current: current.value, claimed: false, travel: travel.value, base: 0,
      searchPressAt: field ? event.timeStamp : undefined, strip }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('blur', cancel)
    window.addEventListener('resize', cancel)
    if (kind === 'pointer') {
      document.addEventListener('pointermove', pointerMove, { passive: false })
      document.addEventListener('pointerup', pointerEnd)
      document.addEventListener('pointercancel', cancel)
    }
  }
  function start(event: TouchEvent) {
    if (event.touches.length !== 1) { cancel(); return }
    const touch = event.touches[0]!
    begin('touch', touch.identifier, touch.clientX, touch.clientY, event)
  }
  function pointerStart(event: PointerEvent) {
    if (event.pointerType === 'touch') return
    if (!event.isPrimary || event.button !== 0) { cancel(); return }
    begin('pointer', event.pointerId, event.clientX, event.clientY, event)
  }
  function update(x: number, y: number, event: Event) {
    const active = gesture
    if (!active) return
    if (consumedMoves.has(event) || !enabled() || current.value !== active.current || active.target.closest('[inert],[data-no-page-swipe],[data-range-selecting]') || event.defaultPrevented) { cancel(); return }
    const dx = x - active.x, dy = y - active.y
    if (!active.claimed) {
      if (active.searchPressAt !== undefined && (document.activeElement === active.target || event.timeStamp - active.searchPressAt >= 420)) {
        reset(); return
      }
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 12) return
      if (Math.abs(dx) < Math.abs(dy) * 1.35) { reset(); return }
      // A wide category strip scrolls natively. Only an outward drag that
      // started at its edge can be handed to the page.
      if (active.strip && (dx > 0 ? active.strip.left : active.strip.right) > 2) { reset(); return }
      const next = tabs.value.indexOf(active.current as T) + (dx < 0 ? 1 : -1)
      // A nested surface owns its interior pages. At its outer edge leave this
      // same event untouched so the surrounding primary navigation can claim it.
      const viewport = options.viewport?.()
      const settling = viewport?.querySelector(':scope > [data-swipe-commit]')
      const readingLyrics = active.target.closest('.player-lyrics-content,.original-lyrics-view')
      if (!tabs.value[next] && options.yieldAtBoundary?.() && !settling && !readingLyrics) { reset(); return }
      const pane = viewport?.querySelector<HTMLElement>(':scope > [data-slide-active]')
      active.base = pane ? parseFloat(getComputedStyle(pane).translate) || 0 : 0
      if (pane && viewport) takeOver(pane, viewport)
      peekTop.value = viewport && !options.yieldAtBoundary ? Math.max(0, -viewport.getBoundingClientRect().top) : 0
      active.claimed = true; suppressClick = true; holding.value = true
      // A coalesced mouse move may leave its row before the local long-press handler runs.
      active.target.dispatchEvent(new Event('vutron-navigation-swipe', { bubbles: true }))
    }
    consumedMoves.add(event)
    if (event.cancelable) event.preventDefault()
    const index = tabs.value.indexOf(active.current as T), next = index + (dx < 0 ? 1 : -1)
    const available = Boolean(tabs.value[next])
    if (options.viewport) {
      // Continue from an interrupted settle and keep the incoming page exactly
      // one pane-width from the outgoing page. Resist only an actual edge.
      const distance = active.base + dx
      const following = dx && available ? distance : active.base + dx * .12
      offset.value = Math.max(-active.travel, Math.min(active.travel, following))
      // An immediately reversed drag may still be on the other side of center.
      // Display the page at that edge until the finger actually crosses it.
      neighbor.value = offset.value ? tabs.value[index + (offset.value < 0 ? 1 : -1)] : undefined
      position.value = Math.max(0, Math.min(tabs.value.length - 1, index - offset.value / Math.max(1, active.travel)))
    } else {
      offset.value = Math.max(-innerWidth * .42, Math.min(innerWidth * .42, dx * (available ? .7 : .12)))
      position.value = Math.max(0, Math.min(tabs.value.length - 1, index - dx / Math.max(1, innerWidth * .65)))
    }
  }
  function move(event: TouchEvent) {
    if (!gesture || gesture.kind !== 'touch') return
    if (event.touches.length !== 1 || event.touches[0]!.identifier !== gesture.id) { cancel(); return }
    const touch = event.touches[0]!
    update(touch.clientX, touch.clientY, event)
  }
  function pointerMove(event: PointerEvent) {
    if (gesture?.kind === 'pointer' && event.pointerId === gesture.id) update(event.clientX, event.clientY, event)
  }
  function finish(x: number, y: number, event: Event) {
    const active = gesture
    if (!active) return
    if (active.claimed) update(x, y, event)
    const distance = x - active.x
    const next = gesture?.claimed && enabled() && Math.abs(distance) >= Math.min(80, active.travel * .2)
      ? tabs.value[tabs.value.indexOf(active.current as T) + (distance < 0 ? 1 : -1)] : undefined
    const revision = ++releaseRevision
    releasedOffset.value = next ? offset.value : 0
    releasedDirection.value = next ? Math.sign(distance) : 0
    releasedTo = next
    reset()
    if (next) {
      navigate(next)
      void nextTick(() => { if (revision === releaseRevision) { releasedOffset.value = 0; releasedDirection.value = 0; releasedTo = undefined } })
    }
  }
  function end(event: TouchEvent) {
    if (gesture?.kind !== 'touch') return
    const touch = [...event.changedTouches].find(touch => touch.identifier === gesture!.id)
    if (touch) finish(touch.clientX, touch.clientY, event)
    else cancel()
  }
  function pointerEnd(event: PointerEvent) {
    if (gesture?.kind === 'pointer' && event.pointerId === gesture.id) finish(event.clientX, event.clientY, event)
  }
  function click(event: MouseEvent) {
    if (!suppressClick || event.detail === 0) return
    suppressClick = false; event.preventDefault(); event.stopImmediatePropagation()
  }
  function dragStart(event: DragEvent) { if (gesture && (event.target as Element)?.closest('img')) event.preventDefault() }
  watch([current, () => tabs.value.join('\0'), enabled], cancel, { flush: 'sync' })
  onBeforeUnmount(() => { reset(); suppressClick = false })
  return { style, holding, position, releasedOffset, releasedDirection, offset, neighbor, travel, peekTop, peekStyle, hideCommittedPeek, prepareEnter, prepareLeave, start, move, end, pointerStart, pointerMove, pointerEnd, cancel, click, dragStart }
}
