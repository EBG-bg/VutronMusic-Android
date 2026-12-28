import { computed, nextTick, onBeforeUnmount, ref, watch, type CSSProperties, type ObjectDirective, type Ref } from 'vue'

/** Move only the mounted surface on each drag frame. Leave transitions own the outgoing element. */
export function bindSwipeStyle(read: () => CSSProperties, active?: (element: HTMLElement) => boolean): ObjectDirective<HTMLElement> {
  const stops = new WeakMap<HTMLElement, () => void>()
  return {
    beforeMount(element) {
      stops.set(element, watch(() => !active || active(element) ? read() : undefined, (next, previous) => {
        if (!next) return
        for (const name in previous) if (!(name in next)) element.style.removeProperty(name)
        for (const [name, value] of Object.entries(next)) {
          if (value !== previous?.[name as keyof CSSProperties]) element.style.setProperty(name, value)
        }
      }, { immediate: true, flush: 'post' }))
    },
    beforeUnmount(element) {
      stops.get(element)?.()
      stops.delete(element)
    },
  }
}

export interface HorizontalDrag {
  move(distance: number): void
  release(distance: number, velocity: number): void
  cancel(): void
}

interface TabScrub<T> {
  move(tab: T): void
  finish(): void
  cancel(): void
}

interface Gesture {
  kind: 'touch' | 'pointer'
  id: number
  x: number
  y: number
  target: Element
  drag?: HorizontalDrag
  samples: { x: number; time: number }[]
  searchPressAt?: number
  strip?: { left: number; right: number }
}

// Keep a sample before the velocity window for sparse WebView touch events.
const strokeWindow = 140
// CSS px/ms. Include the pause before lift and ignore small changes of direction.
function releaseVelocity(samples: Gesture['samples'], x: number, time: number) {
  let anchor = { x, time }
  for (let i = samples.length - 1; i >= 0; i--) {
    const point = samples[i]!
    if (anchor.time - point.time > 100) break
    const direction = Math.abs(x - anchor.x) > 4 ? Math.sign(x - anchor.x) : 0
    if (direction * (point.x - anchor.x) > 4) break
    if (direction * (point.x - anchor.x) <= 0) anchor = point
    if (time - point.time >= strokeWindow) break
  }
  const elapsed = time - anchor.time
  return elapsed > 0 && Math.abs(x - anchor.x) >= 12 ? (x - anchor.x) / Math.max(16, elapsed) : 0
}

export function shouldCommitSwipe(distance: number, velocity: number, threshold: number) {
  const speed = Math.sign(distance) * velocity
  if (speed <= -.45) return false
  return Math.abs(distance) >= threshold || (Math.abs(distance) >= 40 && speed >= .45)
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
    previewTop?: (tab: T, scrubbing: boolean) => number
    startEdge?: () => HorizontalDrag | undefined
    startScrub?: () => TabScrub<T> | undefined
  } = {},
) {
  const offset = ref(0), holding = ref(false), position = ref<number>(), releasedOffset = ref(0)
  const neighbor = ref<T>(), travel = ref(1), releasedDirection = ref(0), peekTop = ref(0)
  let releaseRevision = 0
  let releasedTo: T | undefined
  const style = computed(() => ({ '--page-swipe-x': offset.value ? `${offset.value}px 0` : 'none' }))
  const peekStyle = computed(() => {
    const rest = (offset.value < 0 ? 1 : -1) * travel.value
    const top = neighbor.value && options.previewTop ? options.previewTop(neighbor.value, scrubbing.value) : peekTop.value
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

  const scrubbing = ref(false)
  let scrub: TabScrub<T> | undefined
  function clearRelease() { releasedOffset.value = 0; releasedDirection.value = 0; releasedTo = undefined }
  function reset(clearReleased = true) {
    offset.value = 0; holding.value = false; position.value = undefined; neighbor.value = undefined
    if (clearReleased) { releaseRevision++; clearRelease() }
  }
  const input = useHorizontalDrag(() => enabled() && tabs.value.includes(current.value as T), (dx, target) => {
    const index = tabs.value.indexOf(current.value as T)
    const next = index + (dx < 0 ? 1 : -1)
    if (next < 0) {
      const edge = options.startEdge?.()
      if (edge) return edge
    }
    // Inner panes get first refusal, then leave the same event for the parent.
    const viewport = options.viewport?.()
    const settling = viewport?.querySelector(':scope > [data-swipe-commit]')
    const readingLyrics = target.closest('.player-lyrics-content,.original-lyrics-view')
    if (!tabs.value[next] && options.yieldAtBoundary?.() && !settling && !readingLyrics) return
    const pane = viewport?.querySelector<HTMLElement>(':scope > [data-slide-active]')
    const base = pane ? parseFloat(getComputedStyle(pane).translate) || 0 : 0
    if (pane && viewport) takeOver(pane, viewport)
    travel.value = viewport?.clientWidth || innerWidth
    peekTop.value = viewport && !options.yieldAtBoundary ? Math.max(0, -viewport.getBoundingClientRect().top) : 0
    holding.value = true
    return { move: distance => update(index, base, distance), release: finish, cancel: () => reset() }
  }, options.allowLyrics, () => { releaseRevision++; clearRelease() })

  function update(index: number, base: number, dx: number) {
    const width = travel.value
    const available = Boolean(tabs.value[index + (dx < 0 ? 1 : -1)])
    if (options.viewport) {
      // Continue an interrupted settle at the sampled offset and keep the
      // preview exactly one width away until the finger crosses the seam.
      const distance = base + dx * (available ? 1 : .12)
      offset.value = Math.max(-width, Math.min(width, distance))
      neighbor.value = offset.value ? tabs.value[index + (offset.value < 0 ? 1 : -1)] : undefined
      position.value = Math.max(0, Math.min(tabs.value.length - 1, index - offset.value / width))
    } else {
      offset.value = Math.max(-width * .42, Math.min(width * .42, dx * (available ? .7 : .12)))
      position.value = Math.max(0, Math.min(tabs.value.length - 1, index - dx / (width * .65)))
    }
  }
  function finish(distance: number, velocity: number) {
    const next = shouldCommitSwipe(distance, velocity, Math.min(88, travel.value * .24))
      ? tabs.value[tabs.value.indexOf(current.value as T) + (distance < 0 ? 1 : -1)] : undefined
    const revision = ++releaseRevision
    releasedOffset.value = next ? offset.value : 0
    releasedDirection.value = next ? Math.sign(distance) : 0
    releasedTo = next
    reset(false)
    if (next) {
      navigate(next)
      void nextTick(() => { if (revision === releaseRevision) { releasedOffset.value = 0; releasedDirection.value = 0; releasedTo = undefined } })
    }
  }
  function beginProgrammatic(index: number) {
    if (holding.value || !tabs.value[index]) return false
    scrub = options.startScrub?.()
    if (!scrub) return false
    input.cancel()
    const viewport = options.viewport?.()
    const pane = viewport?.querySelector<HTMLElement>(':scope > [data-slide-active]')
    if (pane && viewport) takeOver(pane, viewport)
    travel.value = viewport?.clientWidth || innerWidth
    scrubbing.value = true
    holding.value = true; position.value = index; offset.value = 0; neighbor.value = undefined
    releaseRevision++; clearRelease()
    return true
  }
  function moveProgrammatic(value: number) {
    if (!scrub) return
    const index = Math.round(value)
    const previous = Math.round(position.value!)
    position.value = value
    offset.value = (index - value) * travel.value
    neighbor.value = offset.value ? tabs.value[index - Math.sign(offset.value)] : undefined
    if (index !== previous) scrub.move(tabs.value[index]!)
  }
  function finishProgrammatic(cancelled = false) {
    const active = scrub
    if (!active) return
    scrub = undefined
    if (cancelled) active.cancel()
    else active.finish()
    reset()
    if (!cancelled) { scrubbing.value = false; return }
    // Cancellation removes the preview immediately. Commit the reset with transitions
    // still off, or a short drag can animate back across an already empty slot.
    void nextTick(() => {
      if (scrub) return
      const pane = options.viewport?.()?.querySelector<HTMLElement>(':scope > [data-slide-active]')
      if (pane) void getComputedStyle(pane).translate
      scrubbing.value = false
    })
  }
  watch([current, () => tabs.value.join('\0')], input.cancel, { flush: 'sync' })
  return { style, holding, position, releasedOffset, releasedDirection, offset, neighbor, travel, peekTop, peekStyle, hideCommittedPeek, prepareEnter, prepareLeave, scrubbing, beginProgrammatic, moveProgrammatic, finishProgrammatic, ...input }
}

/** Arbitrate one horizontal drag across native scrolling, child panes and the drawer. */
export function useHorizontalDrag(enabled: () => boolean, claim: (dx: number, target: Element) => HorizontalDrag | undefined, allowLyrics?: () => boolean, onBegin?: () => void) {
  let gesture: Gesture | undefined
  let suppressClick = false
  function detach() {
    document.removeEventListener('pointermove', pointerMove)
    document.removeEventListener('pointerup', pointerEnd)
    document.removeEventListener('pointercancel', cancel)
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('blur', cancel)
    window.removeEventListener('resize', cancel)
  }
  function reset() { gesture = undefined; detach() }
  function cancel() { const drag = gesture?.drag; reset(); drag?.cancel() }
  function visibility() { if (document.visibilityState !== 'visible') cancel() }
  function begin(kind: Gesture['kind'], id: number, x: number, y: number, event: Event) {
    cancel(); suppressClick = false; onBegin?.()
    if (!enabled() || event.defaultPrevented) return
    const target = event.target as Element | null
    if (!target?.closest || target.closest('[inert],textarea,select,[contenteditable]:not([contenteditable=false]),[role=slider],[role=textbox],video,.thumb-range,.lyric-offset-control,.offset-slider,.arc-wheel-control,.hero-carousel,.plugin-result-strip,.plugin-banners,.sort-handle,.playlist-drag-handle,.plugin-order-handle,.plugin-priority-handle,.custom-playlists,[data-sheet-drag-handle],[data-no-page-swipe],[draggable=true]')) return
    // Touch taps focus on release. Keep that native path, and reserve an already
    // focused field, mouse/pen input and long presses for editing and selection.
    const field = target.closest('input')
    if (field && (kind !== 'touch' || field === document.activeElement || field.disabled || field.readOnly
      || !field.matches('input[type=search]') || !field.closest('.search-box,.remote-search-box,.bili-uid-form'))) return
    if (!allowLyrics?.() && target.closest('.original-lyrics-view')) return
    let strip: Gesture['strip']
    for (let node: Element | null = target; node && !node.classList.contains('page-stage'); node = node.parentElement) {
      if (node === field || node.scrollWidth <= node.clientWidth + 2 || !/auto|scroll/.test(getComputedStyle(node).overflowX)) continue
      if (!node.matches('.search-categories.navigation-tabs')) return
      strip = { left: node.scrollLeft, right: node.scrollWidth - node.clientWidth - node.scrollLeft }
    }
    gesture = { kind, id, x, y, target, samples: [{ x, time: event.timeStamp }],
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
    if (consumedMoves.has(event) || !enabled() || active.target.closest('[inert],[data-no-page-swipe],[data-range-selecting]') || event.defaultPrevented) { cancel(); return }
    const dx = x - active.x, dy = y - active.y
    if (!active.drag) {
      if (active.searchPressAt !== undefined && (document.activeElement === active.target || event.timeStamp - active.searchPressAt >= 420)) {
        reset(); return
      }
      const horizontal = Math.abs(dx), vertical = Math.abs(dy)
      if (Math.max(horizontal, vertical) < 10) return
      if (vertical >= horizontal) { reset(); return }
      if (horizontal < vertical * 1.35) {
        // Let a short diagonal start resolve before locking the axis.
        if (horizontal >= 20) reset()
        return
      }
      // A wide category strip scrolls natively. Only an outward drag that
      // started at its edge can be handed to the page.
      if (active.strip && (dx > 0 ? active.strip.left : active.strip.right) > 2) { reset(); return }
      active.drag = claim(dx, active.target)
      if (!active.drag) { reset(); return }
      suppressClick = true
      // A coalesced mouse move may leave its row before the local long-press handler runs.
      active.target.dispatchEvent(new Event('vutron-navigation-swipe', { bubbles: true }))
    }
    consumedMoves.add(event)
    if (event.cancelable) event.preventDefault()
    while (active.samples.length > 1 && event.timeStamp - active.samples[1]!.time >= strokeWindow) active.samples.shift()
    active.samples.push({ x, time: event.timeStamp })
    active.drag.move(dx)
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
    if (active.drag) update(x, y, event)
    const drag = gesture?.drag
    reset()
    drag?.release(x - active.x, releaseVelocity(active.samples, x, event.timeStamp))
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
  watch(enabled, cancel, { flush: 'sync' })
  onBeforeUnmount(cancel)
  return { start, move, end, pointerStart, pointerMove, pointerEnd, cancel, click, dragStart }
}
