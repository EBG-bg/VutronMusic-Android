<script setup lang="ts">
import { computed, ref } from 'vue'
import { useAndroidShellStore } from '../stores/androidShell'
import { useNavigationIndicator } from '../composables/navigationIndicator'
import type { LibraryMode } from '../composables/navigationPreview'
import OriginalIcon from './OriginalIcon.vue'

const props = defineProps<{ libraryMode: LibraryMode; swiping?: boolean; position?: number; mixedSupported?: boolean; manageSources?: boolean }>()
const emit = defineEmits<{ navigate: [mode: LibraryMode]; openRadio: []; manage: [] }>()
const store = useAndroidShellStore()
const navigation = ref<HTMLElement>()
const labels = {
  playlists: 'mobile.offline.onlinePlaylists',
  mixed: 'mobile.mixed.title',
  local: 'mobile.offline.deviceMusic',
  offline: 'mobile.offline.library',
} as const
const modes = computed<LibraryMode[]>(() => {
  const list: LibraryMode[] = []
  if (store.onlineAvailable) list.push('playlists')
  if (props.mixedSupported) list.push('mixed')
  list.push('local', 'offline')
  return list
})
const indicator = useNavigationIndicator(navigation, computed(() => props.position ?? modes.value.indexOf(props.libraryMode)), computed(() => modes.value.length))
</script>

<template>
  <div class="section-heading library-heading">
    <div><h2>{{ $t('nav.library') }}</h2></div>
    <button
      v-if="store.onlineAvailable"
      type="button"
      class="secondary-button library-radio-chip"
      @click="emit('openRadio')"
    >
      <OriginalIcon name="explore" /><span>{{ $t('mobile.radio.entry') }}</span>
    </button>
    <button v-if="manageSources" type="button" class="icon-button library-manage"
      :aria-label="$t('mobile.plugins.manageSources')" :title="$t('mobile.plugins.manageSources')" @click="emit('manage')">
      <OriginalIcon name="settings" />
    </button>
  </div>
  <slot />
  <p v-if="store.localOnly" class="library-mode-description" role="status">{{ $t(store.manualLocalOnly ? 'mobile.network.manualHint' : !store.networkConnected ? (store.networkReason === 'unreachable' ? 'mobile.network.unreachableHint' : 'mobile.network.automaticHint') : 'mobile.network.guestHint') }} <button v-if="store.manualLocalOnly" class="text-button" type="button" :disabled="store.localModeLoading" @click="store.useAutomaticMode">{{ $t('mobile.network.useAutomatic') }}</button><button v-else-if="!store.networkConnected" class="text-button" type="button" :disabled="store.connectivityRetrying" :aria-busy="store.connectivityRetrying" @click="store.retryConnectivity()">{{ $t(store.connectivityRetrying ? 'mobile.network.checkingConnectivity' : 'mobile.network.retryConnectivity') }}</button></p>
  <p v-if="store.localOnly && !store.manualLocalOnly && !store.networkConnected && store.connectivityError" class="inline-error" role="alert">{{ store.connectivityError }}</p>
  <div ref="navigation" class="segmented-control navigation-tabs library-categories" :data-swiping="swiping ? '' : undefined" role="tablist">
    <span class="navigation-tab-indicator" :style="indicator" aria-hidden="true"></span>
    <button
      v-for="mode in modes" :key="mode" type="button" role="tab"
      :aria-selected="libraryMode === mode" :class="{ selected: libraryMode === mode }"
      :aria-label="$t(labels[mode])" :data-short-label="$t('mobile.refinements.libraryTabs.' + mode)"
      @click="emit('navigate', mode)"
    ><span>{{ $t(labels[mode]) }}</span></button>
  </div>
</template>

<style scoped>
.library-heading {
  align-items: center;
  margin: 0 0 4px;
  gap: 4px;
}
.library-manage { color: var(--accent-ink); }
@media (max-width: 440px) {
  .library-heading:lang(en) .library-radio-chip { max-width: 43%; padding-inline: 4px; gap: 3px; }
  .library-heading:lang(en) .library-radio-chip .original-icon { display: none; }
}
.library-radio-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 40px;
  padding: 4px 10px;
  border: 0;
  background: transparent;
  color: var(--accent-ink);
  font-size: .8125rem;
  font-weight: 600;
  max-width: 54%;
  white-space: normal;
  overflow-wrap: anywhere;
}
.library-radio-chip .original-icon { font-size: 22px; }
.library-categories {
  container: library-tabs / inline-size;
  gap: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: none;
}
.library-categories button { min-height: 44px; font-size: .8125rem; padding-inline: 3px; }
@container library-tabs (max-width: 18rem) {
  .library-categories button > span { display: none; }
  .library-categories button::after { content: attr(data-short-label); }
}
@container library-tabs (max-width: 32rem) {
  .library-categories:lang(en) button > span { display: none; }
  .library-categories:lang(en) button::after { content: attr(data-short-label); }
}
@container library-tabs (max-width: 14rem) {
  .library-categories:lang(en) button { padding-inline: 1px; font-size: .75rem; }
}
.library-categories.navigation-tabs > .navigation-tab-indicator {
  background: transparent;
  border: 0;
  box-shadow: none;
}
.library-categories .navigation-tab-indicator::after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  width: 24px;
  height: 3px;
  border-radius: 2px;
  margin: auto;
  background: var(--control-accent);
}
</style>
