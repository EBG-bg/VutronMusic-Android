<script setup lang="ts">
import { computed, ref } from 'vue'
import { useAndroidShellStore } from '../stores/androidShell'
import { useNavigationIndicator } from '../composables/navigationIndicator'
import type { LibraryMode } from '../composables/navigationPreview'
import OriginalIcon from './OriginalIcon.vue'

const props = defineProps<{ libraryMode: LibraryMode; swiping?: boolean; position?: number; mixedSupported?: boolean }>()
const emit = defineEmits<{ navigate: [mode: LibraryMode]; openRadio: [] }>()
const store = useAndroidShellStore()
const navigation = ref<HTMLElement>()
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
  <div class="section-heading"><div><h2>{{ $t('nav.library') }}</h2></div></div>
  <p v-if="store.localOnly" class="library-mode-description" role="status">{{ $t(store.manualLocalOnly ? 'mobile.network.manualHint' : !store.networkConnected ? (store.networkReason === 'unreachable' ? 'mobile.network.unreachableHint' : 'mobile.network.automaticHint') : 'mobile.network.guestHint') }} <button v-if="store.manualLocalOnly" class="text-button" type="button" :disabled="store.localModeLoading" @click="store.useAutomaticMode">{{ $t('mobile.network.useAutomatic') }}</button><button v-else-if="!store.networkConnected" class="text-button" type="button" :disabled="store.connectivityRetrying" :aria-busy="store.connectivityRetrying" @click="store.retryConnectivity()">{{ $t(store.connectivityRetrying ? 'mobile.network.checkingConnectivity' : 'mobile.network.retryConnectivity') }}</button></p>
  <p v-if="store.localOnly && !store.manualLocalOnly && !store.networkConnected && store.connectivityError" class="inline-error" role="alert">{{ store.connectivityError }}</p>
  <div class="library-shortcuts">
    <button v-if="store.onlineAvailable" class="shortcut-card favorite-shortcut" :class="{ active: libraryMode === 'playlists' }" type="button" @click="emit('navigate', 'playlists')">
      <span class="shortcut-icon"><OriginalIcon name="library" /></span><span><b>{{ $t('mobile.library.myPlaylists') }}</b><small>{{ $t('mobile.shellUi.playlists', { count: store.playlists.length }) }}</small></span>
    </button>
    <button v-if="mixedSupported" class="shortcut-card mixed-shortcut" :class="{ active: libraryMode === 'mixed' }" type="button" @click="emit('navigate', 'mixed')">
      <span class="shortcut-icon"><OriginalIcon name="list" /></span><span><b>{{ $t('mobile.mixed.title') }}</b><small>{{ store.mixedPlaylists.length ? $t('mobile.shellUi.playlists', { count: store.mixedPlaylists.length }) : $t('mobile.mixed.quickSubtitle') }}</small></span>
    </button>
    <button class="shortcut-card local-shortcut" :class="{ active: libraryMode === 'local' }" type="button" @click="emit('navigate', 'local')">
      <span class="shortcut-icon"><OriginalIcon name="local" /></span><span><b>{{ $t('mobile.offline.deviceMusic') }}</b><small>{{ $t('mobile.offline.deviceSummary', { count: store.localTracks.length, playlists: store.localLibrary.playlists.length }) }}</small></span>
    </button>
    <button v-if="store.onlineAvailable" class="shortcut-card radio-shortcut" type="button" @click="emit('openRadio')">
      <span class="shortcut-icon"><OriginalIcon name="explore" /></span><span><b>{{ $t('mobile.radio.entry') }}</b><small>{{ $t('mobile.radio.quickSubtitle') }}</small></span>
    </button>
  </div>
  <div ref="navigation" class="segmented-control navigation-tabs" :data-swiping="swiping ? '' : undefined" role="tablist">
    <span class="navigation-tab-indicator" :style="indicator" aria-hidden="true"></span>
    <button v-if="store.onlineAvailable" type="button" role="tab" :aria-selected="libraryMode === 'playlists'" :class="{ selected: libraryMode === 'playlists' }" @click="emit('navigate', 'playlists')">{{ $t('mobile.offline.onlinePlaylists') }}</button>
    <button v-if="mixedSupported" type="button" role="tab" :aria-selected="libraryMode === 'mixed'" :class="{ selected: libraryMode === 'mixed' }" @click="emit('navigate', 'mixed')">{{ $t('mobile.mixed.title') }}</button>
    <button type="button" role="tab" :aria-selected="libraryMode === 'local'" :class="{ selected: libraryMode === 'local' }" @click="emit('navigate', 'local')">{{ $t('mobile.offline.deviceMusic') }}</button>
    <button type="button" role="tab" :aria-selected="libraryMode === 'offline'" :class="{ selected: libraryMode === 'offline' }" @click="emit('navigate', 'offline')">{{ $t('mobile.offline.library') }}</button>
  </div>
</template>

<style scoped>
.shortcut-card.active {
  border-color: var(--accent-border, color-mix(in srgb, var(--accent) 45%, var(--line)));
  background: color-mix(in srgb, var(--accent-soft) 55%, var(--surface-card));
}
.mixed-shortcut .shortcut-icon {
  color: var(--accent-ink);
  background: color-mix(in srgb, var(--accent) 16%, var(--surface));
}
.radio-shortcut .shortcut-icon {
  color: var(--ink);
  background: color-mix(in srgb, var(--accent) 10%, var(--surface));
}
</style>
