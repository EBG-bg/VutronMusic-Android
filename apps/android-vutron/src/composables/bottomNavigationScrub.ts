import { onBeforeUnmount, ref, shallowRef, watch, type CSSProperties, type Ref } from 'vue'

interface IndicatorStyle extends CSSProperties { width: string; height: string; transform: string }
interface ButtonGeometry { left: number; top: number; width: number; height: number; center: number }
interface Gesture<T> {
  pointer: number
  x: number
  y: number
  root: HTMLElement
  rootLeft: number
  buttons: ButtonGeometry[]
  tabs: readonly T[]
  live?: SeamlessSwipe
}
interface SeamlessSwipe {
  beginProgrammatic(startIndex: number): boolean
  moveProgrammatic(position: number): void
  finishProgrammatic(cancelled?: boolean): void
}

/** Horizontal scrubbing belongs to the whole navigation bar; ordinary taps keep their existing click path. */
export function useBottomNavigationScrub<T extends string>(
  root: Readonly<Ref<HTMLElement | undefined>>,
  tabs: Readonly<Ref<readonly T[]>>,
  current: Readonly<Ref<string>>,
  enabled: () => boolean,
  navigate: (tab: T) => void,
  seamless?: { enabled: () => boolean; swipe: SeamlessSwipe },
) {
  const dragging = ref(false), previewIndex = ref(-1), indicatorStyle = shallowRef<IndicatorStyle>()
  let gesture: Gesture<T> | undefined
  let suppressClick = false
  let previewFrame = 0, pendingX: number | undefined

  function cancelPreviewFrame() {
    if (previewFrame) cancelAnimationFrame(previewFrame)
    previewFrame = 0; pendingX = undefined
  }
  function flushPreview() {
    if (previewFrame) cancelAnimationFrame(previewFrame)
    previewFrame = 0
    const x = pendingX; pendingX = undefined
    if (x !== undefined) preview(x)
  }

  function detach() {
    document.removeEventListener('pointermove', move, true)
    document.removeEventListener('pointerup', end, true)
    document.removeEventListener('pointercancel', cancel, true)
    document.removeEventListener('touchcancel', cancel, true)
    document.removeEventListener('pointerdown', otherPointer, true)
    document.removeEventListener('lostpointercapture', lostCapture, true)
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('blur', cancel)
    window.removeEventListener('resize', cancel)
  }
  function reset() {
    const previous = gesture
    cancelPreviewFrame()
    gesture = undefined; dragging.value = false; previewIndex.value = -1; indicatorStyle.value = undefined
    detach()
    if (previous?.root.hasPointerCapture(previous.pointer)) previous.root.releasePointerCapture(previous.pointer)
  }
  function cancel() {
    if (!gesture) return
    suppressClick = true
    const live = gesture.live
    reset()
    live?.finishProgrammatic(true)
  }
  function otherPointer(event: PointerEvent) { if (gesture && event.pointerId !== gesture.pointer) cancel() }
  function lostCapture(event: PointerEvent) { if (gesture && event.pointerId === gesture.pointer && event.target === gesture.root) cancel() }
  function visibility() { if (document.visibilityState !== 'visible') cancel() }

  function start(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) { if (gesture) cancel(); return }
    if (gesture) cancel()
    suppressClick = false
    const element = root.value
    if (!element || !enabled() || !tabs.value.includes(current.value as T)) return
    const buttons = [...element.querySelectorAll<HTMLElement>(':scope > button')]
    if (!buttons.length || buttons.length !== tabs.value.length) return
    const rect = element.getBoundingClientRect()
    const rootLeft = rect.left + element.clientLeft, rootTop = rect.top + element.clientTop
    const geometry = buttons.map(button => {
      const { left, top, width, height } = button.getBoundingClientRect()
      return { left: left - rootLeft, top: top - rootTop, width, height, center: left - rootLeft + width / 2 }
    })
    // Landscape uses a vertical navigation rail; retain its normal clicks and scrolling.
    if (geometry.some((button, index) => button.width <= 0 || index > 0 && button.center <= geometry[index - 1]!.center)) return
    gesture = { pointer: event.pointerId, x: event.clientX, y: event.clientY, root: element,
      rootLeft, tabs: [...tabs.value], buttons: geometry }
    document.addEventListener('pointermove', move, { capture: true, passive: false })
    document.addEventListener('pointerup', end, true)
    document.addEventListener('pointercancel', cancel, true)
    document.addEventListener('touchcancel', cancel, true)
    document.addEventListener('pointerdown', otherPointer, true)
    document.addEventListener('lostpointercapture', lostCapture, true)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('blur', cancel)
    window.addEventListener('resize', cancel)
  }
  function preview(clientX: number) {
    if (!gesture) return
    const buttons = gesture.buttons, x = Math.max(buttons[0]!.center, Math.min(buttons.at(-1)!.center, clientX - gesture.rootLeft))
    let right = buttons.findIndex(button => button.center >= x)
    if (right < 0) right = buttons.length - 1
    const left = Math.max(0, right - 1), before = buttons[left]!, after = buttons[right]!
    const ratio = right === left ? 0 : (x - before.center) / (after.center - before.center)
    const interpolate = (field: 'left' | 'top' | 'width' | 'height') => before[field] + (after[field] - before[field]) * ratio
    const position = left + ratio
    previewIndex.value = Math.round(position)
    indicatorStyle.value = { width: `${interpolate('width')}px`, height: `${interpolate('height')}px`,
      transform: `translate3d(${interpolate('left')}px,${interpolate('top')}px,0)` }
    gesture.live?.moveProgrammatic(position)
  }
  function move(event: PointerEvent) {
    const active = gesture
    if (!active || event.pointerId !== active.pointer) return
    if (!enabled()) { cancel(); return }
    const x = Math.abs(event.clientX - active.x), y = Math.abs(event.clientY - active.y)
    if (!dragging.value) {
      if (Math.max(x, y) < 10) return
      if (x <= y * 1.25) { cancel(); return }
      if (seamless?.enabled() && seamless.swipe.beginProgrammatic(active.tabs.indexOf(current.value as T))) active.live = seamless.swipe
      dragging.value = true; suppressClick = true
      active.root.setPointerCapture(active.pointer)
    } else if (y > Math.max(28, active.buttons[0]!.height * .65) && y > x) { cancel(); return }
    if (event.cancelable) event.preventDefault()
    // Pointer events can arrive several times per display frame. Keep the
    // newest position and publish only one reactive page/indicator update.
    pendingX = event.clientX
    if (!previewFrame) previewFrame = requestAnimationFrame(() => flushPreview())
  }
  function end(event: PointerEvent) {
    const active = gesture
    if (!active || event.pointerId !== active.pointer) return
    // Apply the release coordinate even when the final pointermove was
    // coalesced by the browser, then settle the page under the finger.
    if (dragging.value) { move(event); flushPreview() }
    if (!gesture) return
    const target = dragging.value && enabled() ? active.tabs[previewIndex.value] : undefined
    reset()
    if (active.live) active.live.finishProgrammatic()
    else if (target && target !== current.value) navigate(target)
  }
  function click(event: MouseEvent) {
    if (!suppressClick || event.detail === 0) return
    suppressClick = false; event.preventDefault(); event.stopImmediatePropagation()
  }
  watch([root, () => tabs.value.join('\0'), enabled, () => seamless?.enabled()], cancel, { flush: 'sync' })
  watch(current, tab => {
    if (!gesture?.live || tab !== gesture.tabs[previewIndex.value]) cancel()
  }, { flush: 'sync' })
  onBeforeUnmount(cancel)
  return { dragging, previewIndex, indicatorStyle, start, move, end, cancel, click }
}
