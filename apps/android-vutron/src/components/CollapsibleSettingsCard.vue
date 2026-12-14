<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import OriginalIcon from './OriginalIcon.vue'
import { isMotionReduced, settingsMotionDuration } from '../platform/motion'

const props = withDefaults(defineProps<{
  sectionId: string
  title: string
  subtitle?: string
  remember?: boolean
  initiallyOpen?: boolean
  revealOnExpand?: boolean
}>(), { subtitle: '', remember: true, initiallyOpen: false })
const storageKey = 'vutron:settings-expanded:' + props.sectionId
const sectionIcon = computed(() => props.sectionId === 'appearance' ? 'palette' : props.sectionId === 'language' ? 'explore' : props.sectionId === 'directory-management' ? 'folder' : props.sectionId === 'user-backup' ? 'storage' : 'settings')
const expanded = ref(props.initiallyOpen || props.remember && localStorage.getItem(storageKey) === 'true')
const renderedOpen = ref(expanded.value)
const mountedContent = ref(expanded.value)
const closing = ref(false)
const content = ref<HTMLElement>()
const card = ref<HTMLDetailsElement>()
let animation: Animation | undefined
let cardAnimation: Animation | undefined
let revision = 0

async function setExpanded(open: boolean) {
  if (open === expanded.value && !animation) return
  const token = ++revision
  const startScroll = window.scrollY
  const previous = content.value
  const startHeight = previous?.getBoundingClientRect().height ?? 0
  const startOpacity = previous ? Number(getComputedStyle(previous).opacity) : 0
  const startCardHeight = card.value?.getBoundingClientRect().height ?? 0
  animation?.cancel()
  cardAnimation?.cancel()
  expanded.value = open
  closing.value = !open
  if (props.remember) localStorage.setItem(storageKey, String(open))
  renderedOpen.value = true
  mountedContent.value = true
  await nextTick()
  if (token !== revision || !content.value) return
  const el = content.value
  el.inert = !open
  const endHeight = open ? el.scrollHeight : 0
  const endCardHeight = (card.value?.getBoundingClientRect().height ?? 0) - el.getBoundingClientRect().height + endHeight
  const duration = settingsMotionDuration(Math.max(startHeight, endHeight), open)
  animation = el.animate([
    { height: startHeight + 'px', opacity: startOpacity },
    { height: endHeight + 'px', opacity: open ? 1 : 0 }
  ], { duration, easing: open ? 'cubic-bezier(.2,.75,.25,1)' : 'ease-in-out', fill: 'both' })
  cardAnimation = card.value?.animate([
    { height: startCardHeight + 'px' },
    { height: endCardHeight + 'px' }
  ], { duration, easing: open ? 'cubic-bezier(.2,.75,.25,1)' : 'ease-in-out', fill: 'both' })
  try { await animation.finished } catch { return }
  if (token !== revision) return
  animation.cancel()
  cardAnimation?.cancel()
  cardAnimation = undefined
  animation = undefined
  closing.value = false
  if (open && props.revealOnExpand && card.value && startScroll === window.scrollY) {
    const rect = card.value.getBoundingClientRect()
    const nav = document.querySelector('.bottom-nav')?.getBoundingClientRect()
    const limit = nav && nav.width > nav.height ? nav.top : window.innerHeight
    // Expose the controls without jumping over the heading or fighting a manual scroll.
    const delta = Math.min(rect.top - 12, rect.bottom + 12 - limit)
    if (delta > 0 && rect.top < limit) window.scrollBy({ top: delta, behavior: isMotionReduced() ? 'instant' : 'smooth' })
  }
  if (!open) {
    mountedContent.value = false
    renderedOpen.value = false
  }
}

function onToggle(event: Event) {
  const nativeOpen = (event.currentTarget as HTMLDetailsElement).open
  if (!animation && nativeOpen !== renderedOpen.value) void setExpanded(nativeOpen)
}
function close() { if (expanded.value) void setExpanded(false) }
function onOpenSection(event: Event) {
  const targetId = (event as CustomEvent<string>).detail
  if (targetId !== props.sectionId) return
  void setExpanded(true).then(() => {
    card.value?.scrollIntoView({ behavior: isMotionReduced() ? 'instant' : 'smooth', block: 'start' })
  })
}
onMounted(() => { window.addEventListener('vutron-open-settings-section', onOpenSection) })
onBeforeUnmount(() => {
  window.removeEventListener('vutron-open-settings-section', onOpenSection)
  ++revision; animation?.cancel(); cardAnimation?.cancel()
})
</script>

<template>
  <details ref="card" class="settings-card settings-collapse" :data-settings-section="sectionId" :data-closing="closing ? '' : undefined" :open="renderedOpen" @toggle="onToggle" @vutron-settings-close.stop="close">
    <summary :aria-controls="'settings-content-' + sectionId" :aria-expanded="expanded" @click.prevent="setExpanded(!expanded)">
      <div class="settings-title">
        <slot name="heading"><span class="settings-icon violet"><OriginalIcon :name="sectionIcon" /></span><div><h3>{{ title }}</h3><p v-if="subtitle">{{ subtitle }}</p></div></slot>
      </div>
      <OriginalIcon class="settings-chevron" name="down" />
    </summary>
    <div v-if="mountedContent" :id="'settings-content-' + sectionId" ref="content" class="settings-collapse-content" role="region" :aria-label="title" :aria-hidden="!expanded">
      <div class="settings-collapse-inner"><slot /></div>
    </div>
  </details>
</template>

<style scoped>
.settings-collapse { margin: 0; overflow: clip; overflow-anchor: none; }
.settings-collapse > summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 40px; margin: -4px; padding: 4px; list-style: none; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent; border-radius: 10px; transition: background-color .15s ease, color .15s ease; }
.settings-collapse > summary::-webkit-details-marker { display: none; }
.settings-collapse > summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.settings-collapse > summary .settings-title { flex: 1; min-width: 0; margin: 0; }
.settings-chevron { flex-shrink: 0; font-size: calc(15px * var(--ui-font-scale, 1)); color: var(--muted); transition: transform var(--motion-state, 220ms) ease; }
.settings-collapse > summary[aria-expanded='true'] .settings-chevron { transform: rotate(180deg); color: var(--accent-ink); }
.settings-collapse-content { overflow: hidden; }
.settings-collapse-inner { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); }
.settings-collapse .settings-collapse { background: var(--surface); border-color: var(--line); box-shadow: none; }
html[data-motion="reduced"] .settings-chevron { transition: none; }
</style>
