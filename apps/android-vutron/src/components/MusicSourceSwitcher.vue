<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { isMotionReduced } from '../platform/motion'
import { useI18n } from 'vue-i18n'
import type { MusicPlugin } from '../plugins/protocol'
import OriginalIcon from './OriginalIcon.vue'

const props = defineProps<{
  modelValue: string
  sources: MusicPlugin[]
  onlineAvailable: boolean
  discoverBilibili?: boolean
}>()

const emit = defineEmits<{ select: [value: string]; manage: [] }>()
const { t } = useI18n()

const options = computed(() => [
  {
    value: 'native:library',
    label: props.onlineAvailable ? t('mobile.shellUi.neteaseMusic') : t('nav.library'),
    disabled: false,
    discover: false,
  },
  ...props.sources.map(source => ({ value: 'plugin:' + source.id, label: source.name, disabled: false, discover: false })),
  ...(props.discoverBilibili ? [{ value: 'discover:bilibili', label: t('mobile.bilibili.title'), disabled: false, discover: true }] : []),
])

const strip = ref<HTMLElement>()
function revealSelected(animate: boolean) {
  const row = strip.value, selected = row?.querySelector('button.selected')
  if (!row || !selected) return
  const box = row.getBoundingClientRect(), item = selected.getBoundingClientRect()
  if (item.left >= box.left && item.right <= box.right) return
  row.scrollBy({ left: item.left - box.left - (box.width - item.width) / 2, behavior: animate && !isMotionReduced() ? 'smooth' : 'instant' })
}
onMounted(() => revealSelected(false))
watch(() => props.modelValue, () => revealSelected(true), { flush: 'post' })

function isSelected(value: string): boolean {
  if (value === 'native:library') return props.modelValue.startsWith('native:')
  return value === props.modelValue
}
</script>

<template>
  <section class="music-source-switcher" data-music-source-switcher>
    <div class="source-row">
      <div ref="strip" class="source-strip" role="group" :aria-label="$t('mobile.plugins.sourceSelector')">
        <button
          v-for="option in options"
          :key="option.value"
          type="button"
          :class="{ selected: isSelected(option.value), discover: option.discover }"
          :aria-pressed="isSelected(option.value)"
          :disabled="option.disabled"
          @click="emit('select', option.value)"
        >
          <OriginalIcon v-if="option.discover" name="plus" class="discover-icon" />{{ option.label }}
        </button>
      </div>
      <button
        class="icon-button source-manage-btn"
        type="button"
        :aria-label="$t('mobile.plugins.manageSources')"
        :title="$t('mobile.plugins.manageSources')"
        @click="emit('manage')"
      >
        <OriginalIcon name="settings" />
      </button>
    </div>
  </section>
</template>

<style scoped>
.music-source-switcher {
  --source-accent-ink: color-mix(in srgb, var(--accent) 45%, var(--ink));
  --source-muted: color-mix(in srgb, var(--muted) 75%, var(--ink));
  margin: 0 0 2px;
}
.source-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.source-strip {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  gap: 6px;
  padding: 2px 1px;
  overflow-x: auto;
  scrollbar-width: none;
  overscroll-behavior-x: contain;
  scroll-snap-type: x proximity;
}
.source-strip::-webkit-scrollbar { display: none; }
.source-strip button {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 38px;
  padding: 5px 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  color: var(--source-muted);
  background: var(--surface-card);
  font: inherit;
  font-size: calc(12px * var(--ui-font-scale, 1));
  line-height: 1.3;
  font-weight: 600;
  white-space: nowrap;
  scroll-snap-align: start;
  transition: color var(--motion-feedback), background-color var(--motion-feedback), border-color var(--motion-feedback), transform var(--motion-feedback);
}
.source-strip button.discover { border-style: dashed; color: var(--source-accent-ink); }
.source-strip button .discover-icon { font-size: 13px; }
.source-strip button.selected {
  color: var(--source-accent-ink);
  border-color: var(--accent-border, color-mix(in srgb, var(--accent) 35%, var(--line)));
  background: var(--accent-soft);
  font-weight: 750;
}
.source-strip button:active { transform: scale(.97); }
.source-strip button:disabled { opacity: .45; }
.source-manage-btn {
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  color: var(--source-accent-ink);
}
@media (hover: hover) {
  .source-strip button:enabled:hover {
    color: var(--source-accent-ink);
    background: var(--accent-soft);
    border-color: color-mix(in srgb, var(--accent) 25%, var(--line));
  }
}
html[data-motion='reduced'] .source-strip button { transition: none; }
html[data-motion='reduced'] .source-strip button:active { transform: none; }
</style>
