import { isMotionReduced } from '../platform/motion'
import { prepareNavigationSwipeEnter, prepareNavigationSwipeLeave } from './mainNavigationSwipe'

interface SwipeHooks {
  scrubbing: { readonly value: boolean }
  prepareEnter(element: Element): void
  prepareLeave(element: Element): void
}

/** Keep taps and back navigation on the same track as a released drag. */
export function createPageTransition(swipe: SwipeHooks, reverse: () => boolean) {
  let pending: { distance: number; width: number; direction: number } | undefined
  function leave(element: Element) {
    pending = undefined
    if (swipe.scrubbing.value) return
    const deck = element.parentElement
    const interrupted = element.hasAttribute('data-swipe-commit')
    const distance = interrupted ? parseFloat(getComputedStyle(element).translate) || 0 : 0
    swipe.prepareLeave(element)
    if (!deck || isMotionReduced() || !interrupted && element.hasAttribute('data-swipe-commit')) return
    const width = deck.clientWidth
    if (!width) return
    const direction = reverse() ? 1 : -1
    // A reversal replaces the old outgoing page at its current position.
    // Continuing forward keeps its trailing edge until it clears the viewport.
    for (const previous of deck.querySelectorAll<HTMLElement>(':scope > [data-slide-leaving], :scope > [data-peek-retract]')) {
      if (previous === element || previous.hasAttribute('data-peek-replaced')) continue
      if (distance * direction < 0 && !previous.hasAttribute('data-slide-tail')) {
        previous.style.setProperty('--page-leave-start', distance + direction * width + 'px')
        previous.style.setProperty('--page-leave-end', direction * width * 2 + 'px')
        previous.setAttribute('data-slide-tail', '')
      } else previous.setAttribute('data-peek-replaced', '')
    }
    prepareNavigationSwipeLeave(element, distance, width, direction)
    pending = { distance, width, direction }
  }
  function enter(element: Element) {
    if (swipe.scrubbing.value) return
    swipe.prepareEnter(element)
    const handoff = pending
    pending = undefined
    if (handoff && !element.hasAttribute('data-swipe-commit') && !isMotionReduced()) {
      prepareNavigationSwipeEnter(element, handoff.distance, handoff.width, handoff.direction)
    }
  }
  return { enter, leave }
}
