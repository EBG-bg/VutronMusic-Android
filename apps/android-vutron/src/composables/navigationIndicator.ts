import { computed, nextTick, onActivated, onBeforeUnmount, shallowRef, watch, type Ref } from 'vue'

/** Measure on layout changes, then interpolate cached button geometry during a drag. */
export function useNavigationIndicator(root: Readonly<Ref<HTMLElement | undefined>>, position: Readonly<Ref<number>>, count: Readonly<Ref<number>>) {
  const geometry = shallowRef<{ x: number; y: number; width: number; height: number }[]>([])
  let observer: ResizeObserver | undefined
  let disposed = false
  function measure() {
    // A parked preview has zero-sized buttons. Keep the last real geometry.
    if (!root.value?.isConnected || !root.value.clientWidth) return
    geometry.value = [...root.value.querySelectorAll<HTMLElement>(':scope > button')]
      .map(button => ({ x: button.offsetLeft, y: button.offsetTop, width: button.offsetWidth, height: button.offsetHeight }))
  }
  // A large font can turn a tab strip into a scroller. Move only the strip,
  // never the document, and leave intermediate swipe positions under the finger.
  function revealSelection() {
    const strip = root.value
    if (!strip || !Number.isInteger(position.value) || strip.scrollWidth <= strip.clientWidth + 1) return
    const button = strip.querySelectorAll<HTMLElement>(':scope > button')[position.value]
    if (!button) return
    const left = button.offsetLeft, right = left + button.offsetWidth
    if (left < strip.scrollLeft) strip.scrollLeft = left
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth
  }
  watch([position, geometry], revealSelection, { flush: 'post' })
  watch([root, count], async () => {
    await nextTick()
    if (disposed) return
    observer?.disconnect()
    if (!root.value) { geometry.value = []; return }
    observer ??= new ResizeObserver(measure)
    observer.observe(root.value)
    root.value.querySelectorAll(':scope > button').forEach(button => observer!.observe(button))
    measure()
  }, { flush: 'post', immediate: true })
  const style = computed(() => {
    const rows = geometry.value
    // A newly mounted strip should paint directly at its measured button.
    // Transitioning from a zero-size box would sweep through the label.
    if (!rows.length) return { display: 'none' }
    const value = Math.max(0, Math.min(rows.length - 1, position.value))
    const before = rows[Math.floor(value)]!, after = rows[Math.ceil(value)]!, part = value % 1
    const lerp = (key: keyof typeof before) => before[key] + (after[key] - before[key]) * part
    return { width: `${lerp('width')}px`, height: `${lerp('height')}px`, transform: `translate3d(${lerp('x')}px,${lerp('y')}px,0)` }
  })
  onActivated(measure)
  onBeforeUnmount(() => { disposed = true; observer?.disconnect() })
  return style
}
