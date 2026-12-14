import { onMounted, onBeforeUnmount, ref } from 'vue'

// Android keyboards can shrink the visual viewport without resizing the WebView.
export function useCommentViewport() {
  const style = ref<{ bottom: string; height: string }>()
  const viewport = window.visualViewport
  function measure() {
    if (!viewport || viewport.scale !== 1) { style.value = undefined; return }
    const bottom = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
    style.value = { bottom: bottom + 'px', height: viewport.height + 'px' }
  }
  onMounted(() => {
    measure()
    viewport?.addEventListener('resize', measure)
    viewport?.addEventListener('scroll', measure)
  })
  onBeforeUnmount(() => {
    viewport?.removeEventListener('resize', measure)
    viewport?.removeEventListener('scroll', measure)
  })
  return style
}
