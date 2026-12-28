<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { ArrowUpToLine, Undo2 } from '@lucide/vue'
import { createScrollMotion, scrollBookmarks, type ScrollBookmark } from '../composables/scrollMotion'

const props = defineProps<{ target?: HTMLElement; page?: boolean }>()
const emit = defineEmits<{ jump: [] }>()
const scroller = () => props.page ? document.scrollingElement : props.target
const scrollTarget = () => props.page && typeof window !== 'undefined' ? window : props.target
const motion = createScrollMotion()
const away = ref(false)
const bookmark = shallowRef<ScrollBookmark>()
const goingBack = computed(() => !away.value && bookmark.value !== undefined)
const label = computed(() => goingBack.value ? 'mobile.mobile150.back' : 'mobile.mobile150.top')

watch(scrollTarget, (target, _, onCleanup) => {
  bookmark.value = undefined
  if (!target) { away.value = false; return }
  function update() {
    const area = scroller()
    away.value = Boolean(area && area.scrollTop >= Math.max(180, area.clientHeight * .8))
  }
  update()
  target.addEventListener('scroll', update, { passive: true })
  const interrupts = ['wheel', 'pointerdown', 'touchstart', 'keydown']
  for (const event of interrupts) target.addEventListener(event, motion.cancel, { passive: true })
  window.addEventListener('resize', update)
  onCleanup(() => {
    motion.cancel()
    scrollBookmarks.delete(target)
    for (const event of interrupts) target.removeEventListener(event, motion.cancel)
    target.removeEventListener('scroll', update)
    window.removeEventListener('resize', update)
  })
}, { immediate: true, flush: 'post' })

async function jump() {
  const area = scroller(), target = scrollTarget()
  if (!area || !target) return
  const from = area.scrollTop, back = goingBack.value ? bookmark.value : undefined
  if (!back) {
    const mark = { top: from, atEnd: area.scrollHeight - area.clientHeight - from <= 1, get moving() { return motion.active } }
    bookmark.value = mark
    scrollBookmarks.set(target, mark)
  }
  emit('jump')
  const destination = () => back?.atEnd ? area.scrollHeight - area.clientHeight : back?.top ?? 0
  const completed = await motion.start(from, destination, top => area.scrollTo({ top, behavior: 'instant' }))
  if (completed && back && bookmark.value === back) {
    scrollBookmarks.delete(target)
    bookmark.value = undefined
  }
}
</script>
<template>
  <button v-if="away || goingBack" type="button" class="scroll-return" :class="{ 'page-return': page }"
    :title="$t(label)" :aria-label="$t(label)" @click="jump">
    <Undo2 v-if="goingBack" :size="19" aria-hidden="true" />
    <ArrowUpToLine v-else :size="19" aria-hidden="true" />
  </button>
</template>
<style scoped>
.scroll-return {
  display: grid;
  place-items: center;
  padding: 0;
  flex: 0 0 40px;
  width: 40px;
  height: 40px;
  color: var(--ink);
  background: var(--color-body-bg);
  border: 1px solid var(--line);
  border-radius: 50%;
  box-shadow: var(--shadow);
}
.page-return {
  position: fixed;
  z-index: 12;
  right: max(14px, env(safe-area-inset-right));
  bottom: calc(84px + env(safe-area-inset-bottom));
}
.page-return.above-player { bottom: calc(148px + env(safe-area-inset-bottom)); }
:global(.app-shell:has(.track-selection-bar, [data-range-selecting], .mixed-drag-handle) .page-return) { display: none; }
@media (orientation: landscape) and (min-width: 840px) {
  .page-return { bottom: max(12px, env(safe-area-inset-bottom)); }
  .page-return.above-player { bottom: calc(74px + env(safe-area-inset-bottom)); }
}
</style>
