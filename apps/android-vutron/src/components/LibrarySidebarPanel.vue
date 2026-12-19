<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { actionDialog } from '../platform/actionDialog'
import { reducedMotion } from '../platform/motion'
import { shouldCommitSwipe, useHorizontalDrag, type HorizontalDrag } from '../composables/mainNavigationSwipe'
import { useModalFocus } from '../composables/modalFocus'
import { useModalIsolation } from '../composables/modalIsolation'

const props = defineProps<{ open: boolean; returnFocus?: HTMLElement }>()
const emit = defineEmits<{ open: []; close: [] }>()
const layer = ref<HTMLElement>()
const panel = ref<HTMLElement>()
const progress = ref<number>()
const dragging = computed(() => progress.value !== undefined)
const mounted = ref(false)
const requested = computed(() => props.open || dragging.value)
const isOpen = () => props.open
useModalIsolation(panel, isOpen)
useModalFocus(panel, { open: isOpen, close: () => emit('close'), enabled: () => !actionDialog.value, returnFocus: () => props.returnFocus })

// Update just the transform and scrim while dragging. A template binding to
// progress would render the entire library slot for every pointer movement.
watch([layer, progress], ([element, value]) => {
  element?.style.setProperty('--sidebar-progress', value?.toString() ?? '')
}, { flush: 'sync' })

// Keep the same DOM through the entire drag and settle. Only the transform
// owns the lifetime of the panel, including a reversal before it finishes.
watch(requested, async visible => {
  if (visible) {
    if (!mounted.value && props.open && !reducedMotion.value) panel.value?.getBoundingClientRect()
    mounted.value = true
    return
  }
  const transitions = panel.value?.getAnimations() ?? []
  if (transitions.length) await Promise.allSettled(transitions.map(animation => animation.finished))
  if (!requested.value) mounted.value = false
}, { flush: 'post' })

function drag(opening: boolean): HorizontalDrag {
  const rect = panel.value?.getBoundingClientRect()
  // On the first move the lazy panel has not been inserted yet.
  const width = rect?.width || Math.min(innerWidth * .82, 304)
  const start = rect?.right ?? 0
  function cancel() { progress.value = undefined }
  return {
    move(dx) { progress.value = Math.max(0, Math.min(1, (start + dx) / width)) },
    release(dx, velocity) {
      const direction = opening ? 1 : -1
      if (dx * direction > 0 && shouldCommitSwipe(dx, velocity, width / 2)) {
        if (opening) emit('open')
        else emit('close')
      }
      cancel()
    },
    cancel,
  }
}
const closing = useHorizontalDrag(() => props.open && !actionDialog.value, () => drag(false))
defineExpose({ startOpening: () => drag(true), dragging })
</script>

<template>
  <div v-if="requested || mounted" ref="layer" class="sidebar-layer" :inert="Boolean(actionDialog)"
    :data-open="open && mounted ? '' : undefined" :data-dragging="dragging ? '' : undefined"
    @pointerdown="closing.pointerStart" @touchstart.passive="closing.start" @touchmove="closing.move"
    @touchend="closing.end" @touchcancel="closing.cancel" @click.capture="closing.click" @dragstart.capture="closing.dragStart"
    @click.self="emit('close')">
    <aside ref="panel" class="library-sidebar" :inert="!open" role="dialog" aria-modal="true" :aria-label="$t('mobile.library.sidebar')" tabindex="-1"><slot /></aside>
  </div>
</template>
