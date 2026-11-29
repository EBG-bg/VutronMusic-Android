<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAndroidShellStore } from '../stores/androidShell'
import type { VutronRadio, VutronRadioListKind, VutronRadioProgram } from '../platform/radioTypes'
import { openAddToMixedPlaylist } from '../composables/mixedPlaylistActions'
import { localizeRadioError } from '../platform/featureErrors'
import { formatTime } from '../utils/formatting'
import CoverImage from './CoverImage.vue'
import OriginalIcon from './OriginalIcon.vue'

const emit = defineEmits<{ back: [] }>()
const store = useAndroidShellStore()
const { t } = useI18n()

const activeKind = ref<VutronRadioListKind>('subscribed')
const searchKeywords = ref('')
const submittedKeywords = ref('')
const oldestFirst = ref(false)

const localizedError = computed(() => store.radioError ? localizeRadioError(store.radioError) : '')
const isDetail = computed(() => Boolean(store.selectedRadio))

async function loadDirectory(kind: VutronRadioListKind = activeKind.value) {
  activeKind.value = kind
  if (!store.onlineAvailable) return
  if (kind === 'search') {
    const q = submittedKeywords.value.trim()
    if (!q) { store.radios = []; store.radiosHasMore = false; store.radioTotal = 0; return }
    try { await store.loadNeteaseRadios('search', q) } catch { /* radioError exposed */ }
    return
  }
  try { await store.loadNeteaseRadios(kind) } catch { /* radioError exposed */ }
}

async function submitSearch() {
  submittedKeywords.value = searchKeywords.value.trim()
  if (!submittedKeywords.value) return
  await loadDirectory('search')
}

async function openRadio(radio: VutronRadio) {
  try { await store.openNeteaseRadio(radio.id, oldestFirst.value) } catch { /* radioError exposed */ }
}

async function toggleOrder() {
  const radio = store.selectedRadio
  if (!radio || store.radioProgramsLoading) return
  oldestFirst.value = !oldestFirst.value
  try { await store.openNeteaseRadio(radio.id, oldestFirst.value) } catch { /* radioError exposed */ }
}

async function toggleSubscription(radio: VutronRadio) {
  try { await store.setNeteaseRadioSubscription(radio.id, !radio.subscribed) } catch { /* radioError exposed */ }
}

async function refreshListAfterSync() {
  try { await store.loadNeteaseRadios(activeKind.value, submittedKeywords.value) } catch { /* radioError exposed */ }
}

async function playProgram(program: VutronRadioProgram) {
  if (!program.track || !program.canAttemptPlayback) return
  try { await store.playNeteaseProgram(program) } catch { /* radioError exposed */ }
}

async function queueProgram(program: VutronRadioProgram, action: 'next' | 'append') {
  if (!program.track || !program.canAttemptPlayback) return
  await store.queueTracks([program.track], action)
}

function addProgramToMixed(program: VutronRadioProgram) {
  if (!program.track || !program.canAttemptPlayback) return
  void openAddToMixedPlaylist([{ kind: 'track', track: program.track }], program.name)
}

function handleBack(): boolean {
  if (store.selectedRadio) {
    store.selectedRadio = undefined
    store.radioPrograms = []
    store.radioProgramsHasMore = false
    store.radioProgramsTotal = 0
    store.radioError = ''
    return true
  }
  return false
}

async function refresh() {
  if (store.selectedRadio) {
    try { await store.openNeteaseRadio(store.selectedRadio.id, oldestFirst.value) } catch { /* radioError exposed */ }
  } else {
    await loadDirectory(activeKind.value)
  }
}

defineExpose({ handleBack, refresh })

watch(() => store.onlineAvailable, online => {
  if (online && !store.radios.length && !store.radiosLoading) {
    void loadDirectory(activeKind.value)
  }
})

onMounted(() => {
  if (store.onlineAvailable && !store.selectedRadio && !store.radios.length) {
    void loadDirectory(activeKind.value)
  }
})

const emptyMessage = computed(() => {
  if (activeKind.value === 'subscribed') return t('mobile.radio.emptySubscribed')
  if (activeKind.value === 'recommended') return t('mobile.radio.emptyRecommended')
  return t('mobile.radio.emptySearch')
})
</script>

<template>
  <section class="page radio-page">
    <div class="section-heading">
      <div><div class="eyebrow">NETEASE RADIO</div><h2>{{ $t('mobile.radio.title') }}</h2></div>
      <button type="button" class="icon-button" :aria-label="$t('mobile.common.back')" @click="handleBack() || emit('back')"><OriginalIcon name="back" /></button>
    </div>

    <p v-if="!store.onlineAvailable" class="library-mode-description" role="status">{{ $t('mobile.radio.loginRequired') }}</p>
    <p v-if="localizedError" class="inline-error" role="alert">
      {{ localizedError }}
      <button type="button" class="text-button" :disabled="store.radiosLoading || store.radioProgramsLoading" @click="refresh">{{ $t('mobile.radio.retry') }}</button>
    </p>

    <div v-if="store.radioRefreshRequired" class="library-mode-description radio-refresh-banner" role="status">
      <span>{{ $t('mobile.radio.refreshRequired') }}</span>
      <button type="button" class="text-button" :disabled="store.radiosLoading" @click="refreshListAfterSync">{{ $t('mobile.radio.refreshList') }}</button>
    </div>

    <!-- Detail View -->
    <template v-if="isDetail && store.selectedRadio">
      <div class="playlist-hero radio-hero">
        <CoverImage v-if="store.selectedRadio.picLocalUri || store.selectedRadio.picUrl" :src="store.selectedRadio.picLocalUri || store.selectedRadio.picUrl" :remote-src="store.selectedRadio.picUrl" alt="" />
        <span v-else class="cover-fallback"><OriginalIcon name="library" /></span>
        <div class="radio-hero-copy">
          <h2>{{ store.selectedRadio.name }}</h2>
          <p>
            {{ store.selectedRadio.creator?.nickname || store.selectedRadio.category }}
            · {{ $t('mobile.radio.programsCount', { count: store.radioProgramsTotal || store.selectedRadio.programCount }) }}
            <span v-if="store.selectedRadio.price > 0" class="radio-badge">{{ $t('mobile.radio.paidBadge') }}</span>
          </p>
        </div>
      </div>
      <p v-if="store.selectedRadio.description" class="setting-note radio-desc">{{ store.selectedRadio.description }}</p>

      <div class="radio-detail-actions">
        <button type="button" class="secondary-button" :disabled="store.radioMutationBusy || !store.onlineAvailable" @click="toggleSubscription(store.selectedRadio)">
          {{ $t(store.selectedRadio.subscribed ? 'mobile.radio.unsubscribe' : 'mobile.radio.subscribe') }}
        </button>
        <button type="button" class="text-button" :disabled="store.radioProgramsLoading || !store.onlineAvailable" @click="toggleOrder">
          <OriginalIcon name="sort" />{{ $t(oldestFirst ? 'mobile.radio.sortOldest' : 'mobile.radio.sortNewest') }}
        </button>
      </div>

      <p v-if="store.radioProgramsLoading && !store.radioPrograms.length" class="setting-note" role="status">{{ $t('mobile.plugins.loading') }}</p>
      <div v-if="store.radioPrograms.length" class="track-list">
        <div v-for="(program, index) in store.radioPrograms" :key="program.id" class="track-row radio-program-row" :class="{ disabled: !program.track || !program.canAttemptPlayback }">
          <button type="button" class="radio-program-main" :disabled="!program.track || !program.canAttemptPlayback || store.radioPlaybackBusy" @click="playProgram(program)">
            <span class="track-index">{{ String(program.serialNum || index + 1).padStart(2, '0') }}</span>
            <span class="track-copy">
              <b>{{ program.name }}</b>
              <small v-if="!program.track || !program.canAttemptPlayback">{{ program.reason || $t('mobile.radio.unavailableProgram') }}</small>
              <small v-else>{{ formatTime(program.duration) }}<template v-if="program.listenerCount"> · {{ $t('mobile.radio.listenerCount', { count: program.listenerCount }) }}</template></small>
            </span>
          </button>
          <details v-if="program.track && program.canAttemptPlayback" class="radio-program-more">
            <summary :aria-label="$t('mobile.plugins.trackActions', { name: program.name })"><OriginalIcon name="more" /></summary>
            <div>
              <button type="button" class="text-button" @click="queueProgram(program, 'next')">{{ $t('mobile.radio.playNext') }}</button>
              <button type="button" class="text-button" @click="queueProgram(program, 'append')">{{ $t('mobile.radio.appendQueue') }}</button>
              <button type="button" class="text-button" @click="addProgramToMixed(program)">{{ $t('mobile.radio.addToMixed') }}</button>
            </div>
          </details>
        </div>
      </div>
      <div v-else-if="!store.radioProgramsLoading && !localizedError" class="empty-state">{{ $t('mobile.radio.emptyPrograms') }}</div>
      <button v-if="store.radioProgramsHasMore" type="button" class="load-more-button" :disabled="store.radioProgramsLoading" @click="store.loadMoreNeteasePrograms()">{{ store.radioProgramsLoading ? $t('mobile.plugins.loading') : $t('mobile.radio.loadMore') }}</button>
    </template>

    <!-- Directory View -->
    <template v-else-if="store.onlineAvailable">
      <div class="search-categories radio-tabs" role="tablist">
        <button type="button" role="tab" :aria-selected="activeKind === 'subscribed'" :class="{ selected: activeKind === 'subscribed' }" @click="loadDirectory('subscribed')">{{ $t('mobile.radio.tabSubscribed') }}</button>
        <button type="button" role="tab" :aria-selected="activeKind === 'recommended'" :class="{ selected: activeKind === 'recommended' }" @click="loadDirectory('recommended')">{{ $t('mobile.radio.tabRecommended') }}</button>
        <button type="button" role="tab" :aria-selected="activeKind === 'search'" :class="{ selected: activeKind === 'search' }" @click="loadDirectory('search')">{{ $t('mobile.radio.tabSearch') }}</button>
      </div>

      <form v-if="activeKind === 'search'" class="remote-search-box radio-search-box" @submit.prevent="submitSearch">
        <span><OriginalIcon name="search" /></span>
        <input v-model="searchKeywords" type="search" :placeholder="$t('mobile.radio.searchPlaceholder')" :aria-label="$t('mobile.radio.searchPlaceholder')" />
        <button type="submit" :disabled="store.radiosLoading || !searchKeywords.trim()">{{ $t('mobile.radio.searchButton') }}</button>
      </form>

      <p v-if="store.radiosLoading && !store.radios.length" class="setting-note" role="status">{{ $t('mobile.plugins.loading') }}</p>
      <div v-if="store.radios.length" class="playlist-grid radio-grid">
        <button v-for="radio in store.radios" :key="radio.id" type="button" class="playlist-card" @click="openRadio(radio)">
          <span class="cover-wrap"><CoverImage v-if="radio.picLocalUri || radio.picUrl" :src="radio.picLocalUri || radio.picUrl" :remote-src="radio.picUrl" alt="" /><span v-else class="cover-fallback"><OriginalIcon name="library" /></span></span>
          <span class="playlist-copy">
            <b>{{ radio.name }}</b>
            <small>{{ radio.creator?.nickname || radio.category }} · {{ $t('mobile.radio.programsCount', { count: radio.programCount }) }}<template v-if="radio.subscribed"> · {{ $t('mobile.radio.subscribed') }}</template></small>
          </span>
        </button>
      </div>
      <div v-else-if="!store.radiosLoading && !localizedError" class="empty-state">{{ emptyMessage }}</div>
      <button v-if="store.radiosHasMore" type="button" class="load-more-button" :disabled="store.radiosLoading" @click="store.loadMoreNeteaseRadios()">{{ store.radiosLoading ? $t('mobile.plugins.loading') : $t('mobile.radio.loadMore') }}</button>
    </template>
  </section>
</template>

<style scoped>
.radio-tabs { margin: 10px 0 12px; }
.radio-search-box { margin-bottom: 14px; }
.radio-refresh-banner { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.radio-hero { gap: 14px; }
.radio-hero-copy { min-width: 0; }
.radio-desc { margin: 8px 2px 12px; max-height: 90px; overflow: auto; }
.radio-detail-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 10px 0 14px; }
.radio-detail-actions .text-button { display: inline-flex; align-items: center; gap: 6px; }
.radio-badge { display: inline-flex; padding: 2px 6px; border-radius: 6px; background: var(--surface); border: 1px solid var(--line); font-size: calc(10px * var(--ui-font-scale, 1)); }
.radio-program-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.radio-program-row.disabled { opacity: .55; }
.radio-program-main { flex: 1 1 180px; min-width: 0; display: flex; align-items: center; gap: 10px; border: 0; background: transparent; color: inherit; text-align: left; padding: 6px 2px; font: inherit; }
.radio-program-more summary { list-style: none; cursor: pointer; display: grid; place-items: center; min-width: 40px; min-height: 40px; }
.radio-program-more summary::-webkit-details-marker { display: none; }
.radio-program-more[open] > div { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 0; }
.radio-grid .playlist-card { width: 100%; }
</style>
