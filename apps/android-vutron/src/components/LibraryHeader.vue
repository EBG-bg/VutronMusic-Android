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
  </div>
  <p v-if="store.localOnly" class="library-mode-description" role="status">{{ $t(store.manualLocalOnly ? 'mobile.network.manualHint' : !store.networkConnected ? (store.networkReason === 'unreachable' ? 'mobile.network.unreachableHint' : 'mobile.network.automaticHint') : 'mobile.network.guestHint') }} <button v-if="store.manualLocalOnly" class="text-button" type="button" :disabled="store.localModeLoading" @click="store.useAutomaticMode">{{ $t('mobile.network.useAutomatic') }}</button><button v-else-if="!store.networkConnected" class="text-button" type="button" :disabled="store.connectivityRetrying" :aria-busy="store.connectivityRetrying" @click="store.retryConnectivity()">{{ $t(store.connectivityRetrying ? 'mobile.network.checkingConnectivity' : 'mobile.network.retryConnectivity') }}</button></p>
  <p v-if="store.localOnly && !store.manualLocalOnly && !store.networkConnected && store.connectivityError" class="inline-error" role="alert">{{ store.connectivityError }}</p>
  <div ref="navigation" class="segmented-control navigation-tabs" :data-swiping="swiping ? '' : undefined" role="tablist">
    <span class="navigation-tab-indicator" :style="indicator" aria-hidden="true"></span>
    <button v-if="store.onlineAvailable" type="button" role="tab" :aria-selected="libraryMode === 'playlists'" :class="{ selected: libraryMode === 'playlists' }" @click="emit('navigate', 'playlists')">{{ $t('mobile.offline.onlinePlaylists') }}</button>
    <button v-if="mixedSupported" type="button" role="tab" :aria-selected="libraryMode === 'mixed'" :class="{ selected: libraryMode === 'mixed' }" @click="emit('navigate', 'mixed')">{{ $t('mobile.mixed.title') }}</button>
    <button type="button" role="tab" :aria-selected="libraryMode === 'local'" :class="{ selected: libraryMode === 'local' }" @click="emit('navigate', 'local')">{{ $t('mobile.offline.deviceMusic') }}</button>
    <button type="button" role="tab" :aria-selected="libraryMode === 'offline'" :class="{ selected: libraryMode === 'offline' }" @click="emit('navigate', 'offline')">{{ $t('mobile.offline.library') }}</button>
  </div>
</template>

<style scoped>
.library-heading {
  align-items: center;
  margin-bottom: 8px;
}
.library-radio-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 34px;
  padding: 5px 11px;
  border-radius: 10px;
  font-size: calc(12px * var(--ui-font-scale, 1));
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}
@media (max-width: 340px) {
  .library-heading {
    flex-wrap: wrap;
    align-items: flex-start;
  }
  .library-heading > div {
    flex: 1 1 100%;
  }
  .library-heading h2 {
    white-space: nowrap;
  }
}
</style>
