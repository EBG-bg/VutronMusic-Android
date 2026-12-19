<script setup lang="ts">
import { computed, inject, ref, useId } from 'vue'
import { CornerDownLeft, History, Music2, Search } from '@lucide/vue'
import { navigationPreviewKey } from '../composables/navigationPreview'
import { useSearchSuggestions, type SearchSeed } from '../composables/searchSuggestions'
import OriginalIcon from './OriginalIcon.vue'

const props = defineProps<{
  modelValue: string
  scopeKey: string
  items: readonly SearchSeed[]
  placeholder: string
  busy?: boolean
  netease?: boolean
  offline?: boolean
  plugin?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [string]; submit: [] }>()
const preview = inject(navigationPreviewKey, false)
const { suggestions, edit, dismiss } = useSearchSuggestions(props)
const listId = useId()
const icons = { search: Search, history: History, music: Music2 }
const composing = ref(false)
// Vue's text v-model commits an IME draft on compositionend.
const text = computed({
  get: () => props.modelValue,
  set(value: string) {
    if (preview) return
    edit(value)
    emit('update:modelValue', value)
  },
})
function submit(term?: string) {
  if (preview || composing.value || props.busy || !(term ?? text.value).trim()) return
  dismiss()
  if (term) emit('update:modelValue', term)
  emit('submit')
}
</script>

<template>
  <form class="remote-search-box" :class="{ 'plugin-search': plugin }" @submit.prevent="submit()">
    <span><OriginalIcon name="search" /></span>
    <input v-model="text" type="search" enterkeyhint="search" autocomplete="off" :placeholder="placeholder"
      :aria-label="plugin || offline ? placeholder : $t('mobile.shellUi.searchMusic')" :aria-controls="suggestions.length ? listId : undefined"
      @compositionstart="composing = true; dismiss()" @compositionend="composing = false" @keydown.esc="dismiss" />
    <button type="submit" :disabled="busy || !text.trim()">{{ $t(plugin ? 'mobile.plugins.search' : 'nav.search') }}</button>
  </form>
  <slot />
  <ul v-if="suggestions.length" :id="listId" class="search-hints" :aria-label="$t('mobile.searchPlatforms.suggestions')">
    <li v-for="row in suggestions" :key="row.term">
      <button type="button" :disabled="busy" :aria-label="$t('mobile.mobile150.searchTerm', { term: row.term })" @click="submit(row.term)">
        <component :is="icons[row.kind]" class="hint-icon" aria-hidden="true" />
        <span>{{ row.before }}<mark v-if="row.match">{{ row.match }}</mark>{{ row.after }}</span>
        <CornerDownLeft class="hint-action" aria-hidden="true" />
      </button>
    </li>
  </ul>
</template>

<style scoped>
.plugin-search { display: flex; margin: 4px 0 12px; }
.remote-search-box button { color: var(--on-accent); }
.remote-search-box button:disabled { opacity: 1; background: transparent; color: var(--muted); }
.search-hints { min-width: 0; margin: 6px 0 0; padding: 0; list-style: none; }
.search-hints button {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 46px;
  gap: 11px;
  padding: 8px 14px;
  border: 0;
  border-radius: var(--radius-control);
  color: var(--ink);
  background: transparent;
  text-align: start;
  font-size: .9375rem;
  font-weight: 450;
  line-height: 1.45;
}
.search-hints button:is(:active, :focus-visible, [data-original-feedback]) { background: var(--accent-soft); }
.search-hints span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.search-hints mark { color: var(--accent-ink); background: transparent; font-weight: 700; }
.hint-icon, .hint-action { flex: none; color: var(--muted); stroke-width: 1.8; }
.hint-icon { width: 19px; height: 19px; }
.hint-action { width: 16px; height: 16px; }
</style>
