<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch, type CSSProperties, type Ref } from 'vue'
import { reducedMotion } from '../platform/motion'
import { bindSwipeStyle } from '../composables/mainNavigationSwipe'
import { playlistViewportKey, type PlaylistViewport } from '../composables/navigationPreview'
import NavigationPeek from './NavigationPeek.vue'
import NavigationStage from './NavigationStage.vue'

const props = defineProps<{
  enabled: boolean
  scope: string
  current: string
  pageKey: string
  stageKey: string
  transitionName: string
  tabs: readonly string[]
  swipe: {
    holding: Readonly<Ref<boolean>>
    style: Readonly<Ref<CSSProperties>>
    neighbor: Readonly<Ref<string | undefined>>
    scrubbing: Readonly<Ref<boolean>>
    peekStyle: Readonly<Ref<CSSProperties>>
    hideCommittedPeek: (element: Element) => void
  }
}>()
const emit = defineEmits<{
  beforeLeave: [element: Element]
  beforeEnter: [element: Element]
  enter: [element: Element]
  afterEnter: [element: Element]
}>()
const neighbor = computed(() => props.swipe.neighbor.value)
const playlistViewport = shallowRef<PlaylistViewport>()
provide(playlistViewportKey, playlistViewport)
const scrubbing = computed(() => props.swipe.scrubbing.value)
const retain = ref(false), preparing = ref<string>(), warming = ref(false)
const tab = computed(() => neighbor.value || preparing.value)
const vPeekPosition = bindSwipeStyle(() => props.swipe.peekStyle.value,
  element => element.dataset.peekTab === neighbor.value)
const vPagePosition = bindSwipeStyle(() => props.swipe.style.value,
  element => element.dataset.pageKey === props.pageKey)
// Keep the interactive page intact for taps and short drags. After the first
// crossing, move only read-only panes until the selected tab takes over.
const crossed = ref(false)
const transient = computed(() => props.enabled && scrubbing.value && crossed.value && props.tabs.includes(props.current))
let idle: number | undefined, expiry: number | undefined
let settled = props.current, wasScrubbing = false
function cancelIdle() {
  if (idle !== undefined) window.cancelIdleCallback(idle)
  idle = undefined
}
function clear() {
  cancelIdle()
  window.clearTimeout(expiry)
  preparing.value = undefined
  warming.value = false
  wasScrubbing = false
  crossed.value = false
  retain.value = false
}
function releaseLater() {
  window.clearTimeout(expiry)
  // A quick second swipe reuses the same panes without leaving them running.
  expiry = window.setTimeout(clear, 2500)
}
function update() {
  cancelIdle()
  if (!props.enabled || document.hidden) { clear(); settled = props.current; return }
  if (scrubbing.value) {
    window.clearTimeout(expiry)
    if (props.current !== settled) crossed.value = true
    wasScrubbing = true
    retain.value = true
    return
  }
  // Ordinary content swipes keep their own edge category and scroll position.
  if (neighbor.value) { clear(); return }
  const previous = settled
  settled = props.current
  crossed.value = false
  if (retain.value) releaseLater()
  // The previous gesture has already prepared the most recent neighbors.
  if (wasScrubbing) { wasScrubbing = false; return }
  const index = props.tabs.indexOf(settled)
  if (index < 0 || !window.requestIdleCallback) return
  const nearby = props.tabs.indexOf(previous)
  const candidate = nearby >= 0 && Math.abs(nearby - index) === 1
    ? previous : props.tabs[index + 1] ?? props.tabs[index - 1]
  if (!candidate || !['home', 'library', 'search'].includes(candidate)) return
  // Prepare a single read-only neighbor before pointerdown. KeepAlive parks
  // it outside the document in the same tick, before the browser paints.
  idle = window.requestIdleCallback(deadline => {
    idle = undefined
    if (deadline.timeRemaining() < 8 || document.hidden || scrubbing.value || neighbor.value) return
    retain.value = true
    warming.value = true
    preparing.value = candidate
    void nextTick(async () => {
      preparing.value = undefined
      await nextTick()
      warming.value = false
    })
    releaseLater()
  })
}
function beforeEnter(element: Element) {
  element.removeAttribute('data-peek-replaced')
  element.removeAttribute('data-peek-retract')
}
function beforeLeave(element: Element) {
  if (!scrubbing.value && !element.hasAttribute('hidden')) props.swipe.hideCommittedPeek(element)
}

watch(() => props.scope, () => { playlistViewport.value = undefined; clear() })
watch([() => props.enabled, () => props.current, scrubbing, neighbor], update, { flush: 'pre' })
onMounted(() => {
  update()
  document.addEventListener('visibilitychange', update)
  window.addEventListener('resize', clear)
})
onBeforeUnmount(() => {
  clear()
  document.removeEventListener('visibilitychange', update)
  window.removeEventListener('resize', clear)
})
</script>

<template>
  <Transition name="swipe-peek" :css="!reducedMotion && !scrubbing && !warming"
    @before-enter="beforeEnter" @before-leave="beforeLeave">
    <KeepAlive :key="scope" :max="2" :include="retain ? 'NavigationPeek' : []">
      <NavigationPeek v-if="tab" :key="retain ? tab : 'direct'" v-peek-position :tab="tab" :data-peek-tab="tab"
        :hidden="!neighbor" v-slot="{ tab: visibleTab }">
        <slot name="preview" :tab="visibleTab" />
      </NavigationPeek>
    </KeepAlive>
  </Transition>
  <Transition :name="transitionName" :css="!reducedMotion && !scrubbing"
    @before-leave="emit('beforeLeave', $event)" @before-enter="emit('beforeEnter', $event)"
    @enter="emit('enter', $event)" @after-enter="emit('afterEnter', $event)">
    <KeepAlive :max="2" :include="transient ? 'NavigationStage' : []">
      <NavigationStage :key="stageKey" v-page-position :tab="current" :transient="transient"
        :data-page-key="pageKey" :data-swiping="swipe.holding.value || scrubbing ? '' : undefined">
        <template #preview="{ tab: active }"><slot name="preview" :tab="active" /></template>
        <slot />
      </NavigationStage>
    </KeepAlive>
  </Transition>
</template>
