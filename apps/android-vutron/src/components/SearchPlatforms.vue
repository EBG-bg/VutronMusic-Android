<script setup lang="ts">
import { computed, inject, nextTick, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PlatformSearch, PlatformSearchSort } from '../composables/platformSearch'
import { navigationPreviewKey } from '../composables/navigationPreview'
import { vRangeSelect, type RangeSelection } from '../composables/rangeSelect'
import AppSelect from './AppSelect.vue'
import OriginalIcon from './OriginalIcon.vue'

const props = defineProps<{ search: PlatformSearch }>()
defineEmits<{ manage: [] }>()
const { t } = useI18n()
const preview = inject(navigationPreviewKey, false)
const expanded = ref(false)
const panelId = useId()
const toggleButton = ref<HTMLButtonElement>()
const names = computed(() => props.search.sources.filter(source => props.search.selected.includes(source.id)).map(source => source.name))
watch(() => props.search.sources.length, count => { if (!count) expanded.value = false })
const sortOptions = computed(() => (['platform', 'title', 'artist', 'duration'] as const)
  .map(value => ({ value, label: t('mobile.searchPlatforms.' + value) })))
const selection: RangeSelection = {
  order: () => props.search.sources.map(source => source.id),
  selected: () => new Set(props.search.selected),
  apply(keys) {
    if (!keys.size || preview) return
    // Add first, so a change of selection never drops the last active source.
    for (const id of keys) if (!props.search.selected.includes(id)) props.search.toggle(id)
    for (const id of props.search.selected) if (!keys.has(id)) props.search.toggle(id)
  },
}
function move(event: MouseEvent, id: string, delta: -1 | 1) {
  if (preview) return
  const control = event.currentTarget as HTMLButtonElement
  const row = control.parentElement
  const keyboard = event.detail === 0
  props.search.move(id, delta)
  if (keyboard) void nextTick(() => {
    const target = control.disabled ? row?.querySelector<HTMLButtonElement>('button[role="checkbox"]') : control
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
  })
}
function sort(value: PlatformSearchSort) {
  if (!preview) props.search.setSort(value)
}
function collapse() {
  expanded.value = false
  toggleButton.value?.focus({ preventScroll: true })
}
</script>

<template>
  <section v-if="!search.offline" class="search-platforms" data-search-platforms :inert="preview" :aria-label="$t('mobile.searchPlatforms.choose')">
    <div class="platform-toolbar">
      <button v-if="names.length" ref="toggleButton" type="button" class="platform-toggle" data-platform-toggle :aria-controls="panelId"
        :aria-expanded="expanded" :aria-label="$t('mobile.searchPlatforms.choose') + ' · ' + names.join(' / ')" @click="expanded = !expanded">
        <span class="platform-label">{{ $t('mobile.searchPlatforms.label') }}</span>
        <b>{{ names[0] }}</b>
        <span v-if="names.length > 1" class="platform-count">+{{ names.length - 1 }}</span>
        <OriginalIcon name="down" />
      </button>
      <span v-else class="platform-empty">{{ $t('mobile.searchPlatforms.noSources') }}</span>
      <AppSelect v-if="search.aggregate && names.length" :model-value="search.sort" :options="sortOptions"
        :label="$t('mobile.searchPlatforms.sort')" @update:model-value="sort" />
      <button class="icon-button platform-manage" type="button" :aria-label="$t('mobile.plugins.manageSources')" @click="$emit('manage')">
        <OriginalIcon name="settings" />
      </button>
    </div>
    <Transition name="platform-options">
      <div v-if="expanded" :id="panelId" class="platform-options" @keydown.esc.prevent.stop="collapse">
        <div class="platform-clip">
          <div class="platform-list" v-range-select="preview ? undefined : selection" role="group" :aria-label="$t('mobile.searchPlatforms.choose')">
            <div v-for="(source, index) in search.sources" :key="source.id" class="platform-row" :data-range-key="source.id">
              <button type="button" role="checkbox" class="platform-choice" :data-platform-id="source.id" data-range-handle
                :aria-checked="search.selected.includes(source.id)" :aria-disabled="names.length === 1 && search.selected[0] === source.id"
                @click="!preview && search.toggle(source.id)">
                <span class="platform-check" aria-hidden="true"><OriginalIcon v-if="search.selected.includes(source.id)" name="check" /></span>
                <span class="platform-copy">{{ source.name }}<small v-if="source.subtitle">{{ source.subtitle }}</small></span>
              </button>
              <span class="platform-order-actions">
                <button class="icon-button" type="button" :aria-label="$t('mobile.plugins.moveSourceUp', { name: source.name })"
                  :data-platform-up="source.id" :disabled="index === 0" @click="move($event, source.id, -1)"><OriginalIcon name="up" /></button>
                <button class="icon-button" type="button" :aria-label="$t('mobile.plugins.moveSourceDown', { name: source.name })"
                  :data-platform-down="source.id" :disabled="index === search.sources.length - 1" @click="move($event, source.id, 1)"><OriginalIcon name="down" /></button>
              </span>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.search-platforms { min-width: 0; margin-bottom: 8px; container: search-platforms / inline-size; }
.platform-toolbar, .platform-toggle, .platform-row, .platform-choice { display: flex; align-items: center; min-width: 0; }
.platform-toolbar { gap: 6px; }
.platform-empty { flex: 1; font-size: .875rem; line-height: 1.5; color: var(--muted); }
.platform-toolbar .app-select { flex-shrink: 0; max-width: 43%; }
.platform-toggle, .platform-toolbar :deep(.app-select-trigger) {
  gap: 6px;
  min-height: 44px;
  border: 0;
  border-radius: var(--radius-control);
  background: var(--surface);
  color: var(--ink);
  font-size: .8125rem;
  font-weight: 600;
  padding: 6px 10px;
}
.platform-toggle { flex: 1; text-align: start; }
.platform-toggle b { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: 650; }
.platform-toggle .original-icon { font-size: 13px; transition: transform var(--motion-state) ease; }
.platform-toggle[aria-expanded="true"] .original-icon { transform: rotate(180deg); }
.platform-label { color: var(--muted); font-size: .75rem; font-weight: 500; }
.platform-count { color: var(--accent-ink); font-weight: 700; font-variant-numeric: tabular-nums; }
.platform-toggle[aria-expanded="true"] { background: var(--accent-soft); color: var(--accent-ink); }
.platform-manage { flex: 0 0 44px; color: var(--accent-ink); }
.platform-options { display: grid; grid-template-rows: 1fr; }
.platform-options-enter-active, .platform-options-leave-active { transition: grid-template-rows var(--motion-state) cubic-bezier(.2,.75,.25,1); }
.platform-options-enter-from, .platform-options-leave-to { grid-template-rows: 0fr; }
.platform-clip { min-height: 0; overflow: hidden; }
.platform-list {
  display: flex;
  gap: 8px;
  margin-top: 6px;
  padding: 4px;
  overflow-x: auto;
  touch-action: pan-x;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  border-radius: var(--radius-card);
  background: var(--surface);
  scroll-snap-type: x proximity;
}
.platform-list::-webkit-scrollbar { display: none; }
.platform-row {
  flex: 0 0 auto;
  gap: 2px;
  min-height: 48px;
  max-width: min(65vw, 220px);
  box-sizing: border-box;
  padding: 0 2px 0 0;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--color-body-bg);
  scroll-snap-align: start;
}
.platform-row .icon-button {
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  border-radius: 10px;
  font-size: 13px;
}
.platform-row .icon-button:disabled { opacity: .25; }
.platform-row .platform-order-actions { display: flex; align-items: center; }
.platform-choice {
  flex: 0 1 auto;
  gap: 8px;
  min-width: 0;
  min-height: 44px;
  padding: 7px 8px;
  text-align: start;
  border: 0;
  border-radius: 12px;
  background: transparent;
  font-size: .8125rem;
}
.platform-copy { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.platform-choice[aria-checked="true"] { color: var(--accent-ink); font-weight: 650; }
.platform-choice small { display: none; }
.platform-check { display: grid; flex: 0 0 19px; place-items: center; height: 19px; border: 1.5px solid var(--muted); border-radius: 6px; }
.platform-choice[aria-checked="true"] .platform-check { background: var(--control-accent); border-color: transparent; color: var(--color-body-bg); }
.platform-check .original-icon { font-size: 12px; }
.platform-choice:focus-visible { outline-offset: -2px; outline-color: var(--accent-ink); }
@container search-platforms (max-width: 19rem) {
  .platform-label { display: none; }
  .platform-toolbar, .platform-toggle { gap: 4px; }
  .platform-toggle, .platform-toolbar :deep(.app-select-trigger) { padding-inline: 7px; }
  .platform-row { max-width: min(80vw, 260px); }
}
</style>
