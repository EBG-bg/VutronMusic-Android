<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAndroidShellStore } from '../stores/androidShell'
import type { VutronRadio, VutronRadioListKind, VutronRadioProgram } from '../platform/radioTypes'
import { openAddToMixedPlaylist } from '../composables/mixedPlaylistActions'
import { localizeRadioError } from '../platform/featureErrors'
import { actionDialog } from '../platform/actionDialog'
import { useModalFocus } from '../composables/modalFocus'
import { useModalIsolation } from '../composables/modalIsolation'
import { useSheetDrag } from '../composables/sheetDrag'
import { formatTime } from '../utils/formatting'
import CoverImage from './CoverImage.vue'
import OriginalIcon from './OriginalIcon.vue'
import SheetDragHandle from './SheetDragHandle.vue'
import TrackMenuButton from './TrackMenuButton.vue'

const emit = defineEmits<{ back: [] }>()
const store = useAndroidShellStore()
const { t } = useI18n()

const searchPanelOpen = ref(false)
const searchKeywords = ref('')
const activeKind = computed<VutronRadioListKind>(() => searchPanelOpen.value ? 'search' : store.radioListKind)
const oldestFirst = computed(() => store.radioAscending)
const visibleRadios = computed(() => searchPanelOpen.value && store.radioListKind !== 'search' ? [] : store.radios)
const visibleHasMore = computed(() => searchPanelOpen.value && store.radioListKind !== 'search' ? false : store.radiosHasMore)
const descExpanded = ref(false)
const menuProgram = ref<VutronRadioProgram>()
const menuPanel = ref<HTMLElement>()

const localizedError = computed(() => store.radioError ? localizeRadioError(store.radioError) : '')
const isDetail = computed(() => Boolean(store.selectedRadio))
const firstPlayableProgram = computed(() => store.radioPrograms.find(program => Boolean(program.track && program.canAttemptPlayback)))
const menuOpen = () => Boolean(menuProgram.value)
const longDescription = computed(() => (store.selectedRadio?.description?.length ?? 0) > 85)

useModalIsolation(menuPanel, menuOpen)
useModalFocus(menuPanel, { close: closeMenu, open: menuOpen, enabled: () => !actionDialog.value })
useSheetDrag(menuPanel, { close: closeMenu, enabled: () => menuOpen() && !actionDialog.value })

function closeMenu() { menuProgram.value = undefined }

async function loadDirectory(kind: VutronRadioListKind = activeKind.value) {
  if (kind === 'search') {
    searchPanelOpen.value = true
    const q = searchKeywords.value.trim() || store.radioKeywords.trim()
    if (!q || !store.onlineAvailable) return
    searchKeywords.value = q
    try { await store.loadNeteaseRadios('search', q) } catch { /* radioError exposed */ }
    return
  }
  searchPanelOpen.value = false
  if (!store.onlineAvailable) return
  try { await store.loadNeteaseRadios(kind) } catch { /* radioError exposed */ }
}

async function submitSearch() {
  const q = searchKeywords.value.trim()
  if (!q || !store.onlineAvailable) return
  searchPanelOpen.value = true
  try { await store.loadNeteaseRadios('search', q) } catch { /* radioError exposed */ }
}

const directoryScroll = defineModel<number>('directoryScroll', { default: 0 })
let enteringDetail = false
watch(isDetail, detail => {
  if (!detail || !enteringDetail) return
  enteringDetail = false
  window.scrollTo({ top: 0, behavior: 'instant' })
}, { flush: 'post' })
async function openRadio(radio: VutronRadio) {
  directoryScroll.value = window.scrollY
  enteringDetail = true
  descExpanded.value = false
  try { await store.openNeteaseRadio(radio.id, store.radioAscending) } catch { /* radioError exposed */ }
}

async function toggleOrder() {
  const radio = store.selectedRadio
  if (!radio || store.radioProgramsLoading) return
  try { await store.openNeteaseRadio(radio.id, !store.radioAscending) } catch { /* radioError exposed */ }
}

async function toggleSubscription(radio: VutronRadio) {
  try { await store.setNeteaseRadioSubscription(radio.id, !radio.subscribed) } catch { /* radioError exposed */ }
}

async function refreshListAfterSync() {
  try { await store.loadNeteaseRadios(store.radioListKind, store.radioKeywords) } catch { /* radioError exposed */ }
}

async function playProgram(program: VutronRadioProgram) {
  if (!program.track || !program.canAttemptPlayback) return
  closeMenu()
  try { await store.playNeteaseProgram(program) } catch { /* radioError exposed */ }
}

async function queueProgram(program: VutronRadioProgram, action: 'next' | 'append') {
  if (!program.track || !program.canAttemptPlayback) return
  closeMenu()
  await store.queueTracks([program.track], action)
}

function addProgramToMixed(program: VutronRadioProgram) {
  if (!program.track || !program.canAttemptPlayback) return
  closeMenu()
  void openAddToMixedPlaylist([{ kind: 'track', track: program.track }], program.name)
}

function handleBack(): boolean {
  if (menuProgram.value) { closeMenu(); return true }
  if (store.selectedRadio || store.radioProgramsLoading) {
    enteringDetail = false
    store.closeNeteaseRadio()
    store.radioError = ''
    descExpanded.value = false
    void nextTick(() => window.scrollTo({ top: directoryScroll.value, behavior: 'instant' }))
    return true
  }
  if (searchPanelOpen.value && store.radioListKind !== 'search') {
    searchPanelOpen.value = false
    return true
  }
  return false
}

async function refresh() {
  if (store.selectedRadio) {
    try { await store.openNeteaseRadio(store.selectedRadio.id, store.radioAscending) } catch { /* radioError exposed */ }
  } else if (activeKind.value === 'search') {
    await submitSearch()
  } else {
    await loadDirectory(activeKind.value)
  }
}

defineExpose({ handleBack, refresh })

watch(() => store.onlineAvailable, online => {
  if (online && !store.radios.length && !store.radiosLoading && activeKind.value !== 'search') {
    void loadDirectory(activeKind.value)
  }
})

onMounted(() => {
  searchKeywords.value = store.radioKeywords
  if (store.radioListKind === 'search') searchPanelOpen.value = true
  if (store.onlineAvailable && !store.selectedRadio && !store.radios.length && store.radioListKind !== 'search') {
    void loadDirectory(store.radioListKind)
  }
})

onUnmounted(() => {
  store.suspendNeteaseRadioRequests()
})

const emptyMessage = computed(() => {
  if (activeKind.value === 'subscribed') return t('mobile.radio.emptySubscribed')
  if (activeKind.value === 'recommended') return t('mobile.radio.emptyRecommended')
  return t('mobile.radio.emptySearch')
})
</script>

<template>
  <section class="page radio-page">
    <div v-if="!isDetail" class="section-heading">
      <div>
        <div class="eyebrow">NETEASE RADIO</div>
        <h2>{{ $t('mobile.radio.title') }}</h2>
      </div>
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
      <button type="button" class="text-button radio-breadcrumb" @click="handleBack">
        <OriginalIcon name="back" /><span>{{ $t('mobile.radio.backToList') }}</span>
      </button>
      <div class="playlist-hero radio-hero">
        <CoverImage v-if="store.selectedRadio.picLocalUri || store.selectedRadio.picUrl" :src="store.selectedRadio.picLocalUri || store.selectedRadio.picUrl" :remote-src="store.selectedRadio.picUrl" alt="" />
        <span v-else class="cover-fallback"><OriginalIcon name="explore" /></span>
        <div class="radio-hero-copy">
          <h2>{{ store.selectedRadio.name }}</h2>
          <p>
            {{ store.selectedRadio.creator?.nickname || store.selectedRadio.category }}
            · {{ $t('mobile.radio.programsCount', { count: store.radioProgramsTotal || store.selectedRadio.programCount }) }}
            <span v-if="store.selectedRadio.price > 0" class="radio-badge">{{ $t('mobile.radio.paidBadge') }}</span>
          </p>
        </div>
      </div>

      <div v-if="store.selectedRadio.description" class="radio-desc-wrap">
        <p class="setting-note radio-desc" :class="{ collapsed: longDescription && !descExpanded }">{{ store.selectedRadio.description }}</p>
        <button v-if="longDescription" type="button" class="text-button radio-desc-toggle" @click="descExpanded = !descExpanded">
          {{ $t(descExpanded ? 'mobile.radio.hideDesc' : 'mobile.radio.showDesc') }}
        </button>
      </div>

      <div class="radio-detail-actions">
        <button v-if="firstPlayableProgram" type="button" class="primary-button radio-play-first" :disabled="store.radioPlaybackBusy || !store.onlineAvailable" @click="playProgram(firstPlayableProgram)">
          <OriginalIcon name="play" /><span>{{ $t('mobile.radio.playFirst') }}</span>
        </button>
        <button type="button" class="secondary-button" :disabled="store.radioMutationBusy || !store.onlineAvailable" @click="toggleSubscription(store.selectedRadio)">
          {{ $t(store.selectedRadio.subscribed ? 'mobile.radio.unsubscribe' : 'mobile.radio.subscribe') }}
        </button>
        <button type="button" class="text-button radio-sort-btn" :disabled="store.radioProgramsLoading || !store.onlineAvailable" @click="toggleOrder">
          <OriginalIcon name="sort" /><span>{{ $t(oldestFirst ? 'mobile.radio.sortOldest' : 'mobile.radio.sortNewest') }}</span>
        </button>
      </div>

      <p v-if="store.radioProgramsLoading && !store.radioPrograms.length" class="setting-note" role="status">{{ $t('mobile.plugins.loading') }}</p>
      <div v-if="store.radioPrograms.length" class="track-list">
        <div
          v-for="(program, index) in store.radioPrograms"
          :key="program.id"
          class="track-row radio-program-row"
          :class="{
            disabled: !program.track || !program.canAttemptPlayback,
            'track-current': store.playback.track?.radioProgramId === program.id
          }"
          :aria-current="store.playback.track?.radioProgramId === program.id ? 'true' : undefined"
        >
          <button type="button" class="radio-program-main" :disabled="!program.track || !program.canAttemptPlayback || store.radioPlaybackBusy" @click="playProgram(program)">
            <span class="track-index">{{ String(program.serialNum || index + 1).padStart(2, '0') }}</span>
            <span class="track-copy">
              <b>{{ program.name }}</b>
              <small v-if="!program.track || !program.canAttemptPlayback">{{ program.reason || $t('mobile.radio.unavailableProgram') }}</small>
              <small v-else>{{ formatTime(program.duration) }}<template v-if="program.listenerCount"> · {{ $t('mobile.radio.listenerCount', { count: program.listenerCount }) }}</template></small>
            </span>
          </button>
          <TrackMenuButton v-if="program.track && program.canAttemptPlayback" :name="program.name" @open="menuProgram = program" />
        </div>
      </div>
      <div v-else-if="!store.radioProgramsLoading && !localizedError" class="empty-state">{{ $t('mobile.radio.emptyPrograms') }}</div>
      <button v-if="store.radioProgramsHasMore" type="button" class="load-more-button" :disabled="store.radioProgramsLoading" @click="store.loadMoreNeteasePrograms()">{{ store.radioProgramsLoading ? $t('mobile.plugins.loading') : $t('mobile.radio.loadMore') }}</button>
    </template>

    <!-- Directory View -->
    <template v-else-if="store.onlineAvailable">
      <div class="segmented-control radio-tabs" role="tablist">
        <button type="button" role="tab" :aria-selected="activeKind === 'subscribed'" :class="{ selected: activeKind === 'subscribed' }" @click="loadDirectory('subscribed')">{{ $t('mobile.radio.tabSubscribed') }}</button>
        <button type="button" role="tab" :aria-selected="activeKind === 'recommended'" :class="{ selected: activeKind === 'recommended' }" @click="loadDirectory('recommended')">{{ $t('mobile.radio.tabRecommended') }}</button>
        <button type="button" role="tab" :aria-selected="activeKind === 'search'" :class="{ selected: activeKind === 'search' }" @click="loadDirectory('search')">{{ $t('mobile.radio.tabSearch') }}</button>
      </div>

      <form v-if="activeKind === 'search'" class="remote-search-box radio-search-box" @submit.prevent="submitSearch">
        <span><OriginalIcon name="search" /></span>
        <input v-model="searchKeywords" type="search" :placeholder="$t('mobile.radio.searchPlaceholder')" :aria-label="$t('mobile.radio.searchPlaceholder')" />
        <button type="submit" :disabled="store.radiosLoading || !searchKeywords.trim()">{{ $t('mobile.radio.searchButton') }}</button>
      </form>

      <p v-if="store.radiosLoading && !visibleRadios.length" class="setting-note" role="status">{{ $t('mobile.plugins.loading') }}</p>
      <div v-if="visibleRadios.length" class="playlist-grid radio-grid">
        <button v-for="radio in visibleRadios" :key="radio.id" type="button" class="playlist-card" @click="openRadio(radio)">
          <span class="cover-wrap"><CoverImage v-if="radio.picLocalUri || radio.picUrl" :src="radio.picLocalUri || radio.picUrl" :remote-src="radio.picUrl" alt="" /><span v-else class="cover-fallback"><OriginalIcon name="explore" /></span></span>
          <span class="playlist-copy">
            <b>{{ radio.name }}</b>
            <small>{{ radio.creator?.nickname || radio.category }} · {{ $t('mobile.radio.programsCount', { count: radio.programCount }) }}<template v-if="radio.subscribed"> · {{ $t('mobile.radio.subscribed') }}</template></small>
          </span>
        </button>
      </div>
      <div v-else-if="!store.radiosLoading && !localizedError" class="empty-state">{{ emptyMessage }}</div>
      <button v-if="visibleHasMore" type="button" class="load-more-button" :disabled="store.radiosLoading" @click="store.loadMoreNeteaseRadios()">{{ store.radiosLoading ? $t('mobile.plugins.loading') : $t('mobile.radio.loadMore') }}</button>
    </template>

    <!-- Program Action Sheet -->
    <Teleport to="body">
      <Transition name="online-dialog">
        <div v-if="menuProgram" class="radio-sheet-layer" :inert="Boolean(actionDialog)" @click.self="closeMenu">
          <section ref="menuPanel" class="radio-action-sheet" role="dialog" aria-modal="true" :aria-label="menuProgram.name" tabindex="-1">
            <SheetDragHandle @close="closeMenu" />
            <header class="radio-sheet-header">
              <div>
                <h3>{{ menuProgram.name }}</h3>
                <p class="setting-note">{{ formatTime(menuProgram.duration) }}<template v-if="menuProgram.serialNum"> · {{ $t('mobile.radio.programSerial', { num: menuProgram.serialNum }) }}</template></p>
              </div>
              <button type="button" class="icon-button" :aria-label="$t('mobile.common.close')" @click="closeMenu"><OriginalIcon name="close" /></button>
            </header>
            <div class="radio-sheet-actions">
              <button type="button" class="radio-sheet-item" :disabled="store.radioPlaybackBusy" @click="playProgram(menuProgram)">
                <OriginalIcon name="play" /><span>{{ $t('mobile.radio.playNow') }}</span>
              </button>
              <button type="button" class="radio-sheet-item" @click="queueProgram(menuProgram, 'next')">
                <OriginalIcon name="next" /><span>{{ $t('mobile.radio.playNext') }}</span>
              </button>
              <button type="button" class="radio-sheet-item" @click="queueProgram(menuProgram, 'append')">
                <OriginalIcon name="list" /><span>{{ $t('mobile.radio.appendQueue') }}</span>
              </button>
              <button type="button" class="radio-sheet-item" @click="addProgramToMixed(menuProgram)">
                <OriginalIcon name="plus" /><span>{{ $t('mobile.radio.addToMixed') }}</span>
              </button>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>
  </section>
</template>

<style scoped>
.radio-tabs { margin: 4px 0 14px; }
.radio-search-box { margin-bottom: 14px; }
.radio-refresh-banner { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.radio-breadcrumb { display: inline-flex; align-items: center; gap: 6px; margin-bottom: 6px; padding-left: 2px; }
.radio-hero { gap: 14px; }
.radio-hero-copy { min-width: 0; }
.radio-desc-wrap { margin: 8px 2px 10px; }
.radio-desc { margin: 0; line-height: 1.55; }
.radio-desc.collapsed { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.radio-desc-toggle { min-height: 32px; padding: 4px 0; font-size: calc(12px * var(--ui-font-scale, 1)); }
.radio-detail-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 10px 0 14px; }
.radio-play-first { display: inline-flex; align-items: center; gap: 7px; min-height: 44px; padding-inline: 18px; }
.radio-sort-btn { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; }
.radio-badge { display: inline-flex; align-items: center; padding: 2px 6px; border-radius: 6px; background: var(--surface); border: 1px solid var(--line); font-size: calc(10px * var(--ui-font-scale, 1)); white-space: nowrap; flex-shrink: 0; }
.radio-program-row { display: flex; align-items: center; gap: 6px; }
.radio-program-row.disabled { opacity: .55; }
.radio-program-main { flex: 1 1 0; min-width: 0; display: flex; align-items: center; gap: 10px; border: 0; background: transparent; color: inherit; text-align: left; padding: 6px 2px; font: inherit; }
.radio-grid .playlist-card { width: 100%; }
.radio-sheet-layer { position: fixed; inset: 0; z-index: 440; display: flex; align-items: flex-end; justify-content: center; padding-top: max(12px, env(safe-area-inset-top)); background: var(--scrim); backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px); }
.radio-action-sheet { width: min(100%, 540px); max-height: 82dvh; overflow: auto; padding: 14px 16px max(18px, env(safe-area-inset-bottom)); border: 1px solid var(--line); border-bottom: 0; border-radius: var(--radius-sheet) var(--radius-sheet) 0 0; background: var(--color-body-bg); color: var(--ink); box-shadow: var(--shadow-sheet); }
.radio-sheet-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; padding-bottom: 10px; margin-bottom: 10px; border-bottom: 1px solid var(--line); }
.radio-sheet-header h3 { margin: 0; font-size: calc(15px * var(--ui-font-scale, 1)); font-weight: 700; overflow-wrap: anywhere; }
.radio-sheet-header p { margin: 4px 0 0; }
.radio-sheet-actions { display: grid; gap: 4px; }
.radio-sheet-item { width: 100%; min-height: 46px; display: flex; align-items: center; gap: 12px; padding: 10px 12px; border: 0; border-radius: 12px; background: transparent; color: var(--ink); font: inherit; font-size: calc(14px * var(--ui-font-scale, 1)); font-weight: 600; text-align: left; transition: background-color .15s ease; }
.radio-sheet-item:active { background: var(--accent-soft); }
@media (hover: hover) { .radio-sheet-item:hover { background: var(--surface); } }
</style>
