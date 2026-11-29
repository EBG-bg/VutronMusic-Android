<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAndroidShellStore } from '../stores/androidShell'
import type { BilibiliVisibility } from '../stores/domains/bilibiliLibrary'
import type { PluginItem } from '../plugins/protocol'
import { openAddToMixedPlaylist } from '../composables/mixedPlaylistActions'
import { bilibiliQrStatusLabel, localizeBilibiliError } from '../platform/featureErrors'
import { formatTime } from '../utils/formatting'
import { actionDialog } from '../platform/actionDialog'
import { useModalFocus } from '../composables/modalFocus'
import { useModalIsolation } from '../composables/modalIsolation'
import { useSheetDrag } from '../composables/sheetDrag'
import OriginalIcon from './OriginalIcon.vue'
import PluginArtwork from './PluginArtwork.vue'
import SheetDragHandle from './SheetDragHandle.vue'

const props = withDefaults(defineProps<{
  integrated?: boolean
  section?: 'home' | 'library' | 'search'
  localOnly: boolean
}>(), { integrated: false, section: 'library' })

const emit = defineEmits<{ back: []; manage: []; viewState: [value: { isDetail: boolean; canGoBack: boolean; caption: string; loading: boolean }] }>()
const store = useAndroidShellStore()
const { t } = useI18n()

const visibility = ref<BilibiliVisibility>('all')
const customOwnerId = ref('')
const activeOwnerId = ref('')
const partsTrack = ref<PluginItem>()
const partsPanel = ref<HTMLElement>()
let mounted = true
let pollTimer: ReturnType<typeof setTimeout> | undefined
let polling = false

const enabled = computed(() => Boolean(store.bilibiliPlugin?.enabled))
const canNetwork = computed(() => enabled.value && !props.localOnly)
const isDetail = computed(() => Boolean(store.selectedBilibiliFavorite))
const partsOpen = () => Boolean(partsTrack.value)
const localizedError = computed(() => store.bilibiliError ? localizeBilibiliError(store.bilibiliError) : '')
const qrStatusText = computed(() => bilibiliQrStatusLabel(store.bilibiliQrStatus))
const visibilityOptions: readonly BilibiliVisibility[] = ['all', 'public', 'private']

useModalIsolation(partsPanel, partsOpen)
useModalFocus(partsPanel, { close: closeParts, open: partsOpen, enabled: () => !actionDialog.value })
useSheetDrag(partsPanel, { close: closeParts, enabled: () => partsOpen() && !actionDialog.value && !store.bilibiliPartsLoading })

function closeParts() { partsTrack.value = undefined }

function stopQrPolling() {
  if (pollTimer !== undefined) clearTimeout(pollTimer)
  pollTimer = undefined
}

function shouldPollQr() {
  return mounted
    && document.visibilityState === 'visible'
    && canNetwork.value
    && !store.bilibiliLoggedIn
    && Boolean(store.bilibiliQr?.qrcode)
    && (store.bilibiliQrStatus === undefined || store.bilibiliQrStatus === 801 || store.bilibiliQrStatus === 802)
}

function scheduleQrPoll(delay = 2400) {
  stopQrPolling()
  if (!shouldPollQr()) return
  pollTimer = setTimeout(() => { void runQrCheck() }, delay)
}

async function runQrCheck() {
  if (polling || !shouldPollQr()) return
  polling = true
  try {
    const code = await store.checkBilibiliQrLogin()
    if (!mounted) return
    if (code === 803) {
      stopQrPolling()
      store.cancelBilibiliQrLogin()
      try { await store.refreshBilibiliSession(true) } catch { /* keep loggedIn state, expose error */ }
      if (mounted && canNetwork.value) await loadFavorites()
      return
    }
  } catch { /* bilibiliError shows reason */ }
  finally { polling = false }
  scheduleQrPoll()
}

async function startQrLogin() {
  stopQrPolling()
  try {
    await store.createBilibiliQrLogin()
    scheduleQrPoll(1400)
  } catch { /* bilibiliError exposed */ }
}

function cancelQr() {
  stopQrPolling()
  store.cancelBilibiliQrLogin()
}

async function loadFavorites() {
  if (!canNetwork.value) return
  if (!activeOwnerId.value && !store.bilibiliLoggedIn) return
  try {
    await store.loadBilibiliFavorites({
      ...(activeOwnerId.value ? { ownerId: activeOwnerId.value, visibility: 'public' } : { visibility: visibility.value }),
    })
  } catch { /* bilibiliError exposed */ }
}

async function selectVisibility(next: BilibiliVisibility) {
  if (activeOwnerId.value && next === 'private') return
  visibility.value = next
  if (store.bilibiliLoggedIn && canNetwork.value) await loadFavorites()
}

async function inspectOwnerFavorites() {
  const uid = customOwnerId.value.trim()
  if (!uid) return
  activeOwnerId.value = uid
  visibility.value = 'public'
  store.selectedBilibiliFavorite = undefined
  store.bilibiliTracks = []
  await loadFavorites()
}

async function returnToOwnFavorites() {
  activeOwnerId.value = ''
  customOwnerId.value = ''
  store.selectedBilibiliFavorite = undefined
  store.bilibiliTracks = []
  await loadFavorites()
}

async function openFavorite(item: PluginItem) {
  try { await store.openBilibiliFavorite(item) } catch { /* bilibiliError exposed */ }
}

async function expandParts(track: PluginItem) {
  partsTrack.value = track
  try { await store.loadBilibiliVideoParts(track) } catch { /* bilibiliError exposed */ }
}

async function playTrack(track: PluginItem, queue: PluginItem[] = store.bilibiliTracks) {
  if (track.playable === false) return
  try { await store.playBilibiliTrack(track, queue) } catch { /* bilibiliError exposed */ }
}

async function queueTrack(track: PluginItem, action: 'next' | 'append') {
  if (track.playable === false) return
  try {
    await store.queueBilibiliTrack(track, action)
    store.queueNotice = action === 'next' ? t('mobile.runtimeText.queuedNext', { name: track.name }) : t('mobile.runtimeText.queuedAppend', { name: track.name })
  } catch { /* bilibiliError exposed */ }
}

function addTrackToMixed(track: PluginItem) {
  if (track.playable === false) return
  try {
    const input = store.bilibiliMixedInput(track)
    void openAddToMixedPlaylist([input], track.name)
  } catch { /* handled via bilibiliError */ }
}

function isMultiPart(track: PluginItem): boolean {
  return Number(track.sourceContext?.pageCount || 1) > 1
}

function handleBack(): boolean {
  if (partsTrack.value) { closeParts(); return true }
  if (isDetail.value) {
    store.selectedBilibiliFavorite = undefined
    store.bilibiliTracks = []
    store.bilibiliHasMore = false
    store.bilibiliTotal = 0
    return true
  }
  return false
}

async function refresh() {
  try { await store.refreshBilibiliSession(true) } catch { /* ignore */ }
  if (isDetail.value && store.selectedBilibiliFavorite) await openFavorite(store.selectedBilibiliFavorite)
  else await loadFavorites()
}

function goRoot() {
  closeParts()
  store.selectedBilibiliFavorite = undefined
  store.bilibiliTracks = []
}

defineExpose({ handleBack, refresh, goRoot })

watch([isDetail, () => store.bilibiliLoading || store.bilibiliTracksLoading || store.bilibiliSessionLoading], () => {
  emit('viewState', {
    isDetail: isDetail.value,
    canGoBack: isDetail.value || partsOpen(),
    caption: store.selectedBilibiliFavorite?.name || t('mobile.bilibili.title'),
    loading: store.bilibiliLoading || store.bilibiliTracksLoading || store.bilibiliSessionLoading,
  })
}, { immediate: true })

function visibilityChanged() {
  if (document.visibilityState === 'hidden') stopQrPolling()
  else if (shouldPollQr()) scheduleQrPoll(800)
}

onMounted(async () => {
  document.addEventListener('visibilitychange', visibilityChanged)
  try { await store.refreshBilibiliSession() } catch { /* ignore */ }
  if (mounted && store.bilibiliLoggedIn && canNetwork.value && !store.bilibiliFavorites.length) {
    await loadFavorites()
  }
})

onUnmounted(() => {
  mounted = false
  document.removeEventListener('visibilitychange', visibilityChanged)
  cancelQr()
})
</script>

<template>
  <section class="page bilibili-page">
    <div v-if="!integrated" class="section-heading">
      <div><div class="eyebrow">BILIBILI</div><h2>{{ $t('mobile.bilibili.title') }}</h2></div>
      <div class="bili-header-actions">
        <button type="button" class="icon-button" :aria-label="$t('mobile.common.back')" @click="handleBack() || emit('back')"><OriginalIcon name="back" /></button>
        <button type="button" class="icon-button" :aria-label="$t('mobile.plugins.manageSources')" @click="emit('manage')"><OriginalIcon name="settings" /></button>
      </div>
    </div>

    <p class="setting-note">{{ $t('mobile.bilibili.readOnlyHint') }}</p>

    <div v-if="!enabled" class="settings-card bili-disabled-card">
      <b>{{ $t('mobile.bilibili.disabled') }}</b>
      <p class="setting-note">{{ $t('mobile.bilibili.disabledHint') }}</p>
      <button type="button" class="primary-button" :disabled="store.bilibiliBusy" @click="store.setBilibiliEnabled(true)">{{ $t('mobile.bilibili.enable') }}</button>
    </div>

    <template v-else>
      <p v-if="localOnly" class="library-mode-description" role="status">{{ $t('mobile.bilibiliErrors.offline') }}</p>

      <div v-if="integrated && section === 'search'" class="settings-card bili-search-info">
        <p class="setting-note">{{ $t('mobile.bilibili.searchUnsupported') }}</p>
        <form class="bili-uid-form" @submit.prevent="inspectOwnerFavorites">
          <input v-model="customOwnerId" type="text" inputmode="numeric" :placeholder="$t('mobile.bilibili.ownerUidPlaceholder')" :aria-label="$t('mobile.bilibili.ownerUid')" />
          <button type="submit" class="secondary-button" :disabled="localOnly || store.bilibiliLoading || !customOwnerId.trim()">{{ $t('mobile.bilibili.loadOwner') }}</button>
        </form>
      </div>

      <template v-else>
        <!-- Account summary / QR login -->
        <section class="settings-card bili-account-card">
          <template v-if="store.bilibiliLoggedIn">
            <div class="bili-profile-row">
              <img v-if="store.bilibiliProfile?.avatarUrl" :src="store.bilibiliProfile.avatarUrl" class="bili-avatar" alt="" />
              <span v-else class="bili-avatar fallback"><OriginalIcon name="library" /></span>
              <div class="bili-profile-copy">
                <b>{{ store.bilibiliProfile?.nickname || $t('mobile.bilibili.uidFallback', { id: store.bilibiliProfile?.userId || '' }) }}</b>
                <small>
                  {{ $t('mobile.bilibili.uidFallback', { id: store.bilibiliProfile?.userId || '' }) }}
                  <span v-if="store.bilibiliProfile?.isVip" class="offline-badge">{{ $t('mobile.bilibili.vipBadge') }}</span>
                  <span class="bili-badge">{{ $t('mobile.bilibili.readOnlyBadge') }}</span>
                </small>
              </div>
            </div>
            <div class="bili-account-actions">
              <button type="button" class="secondary-button" :disabled="localOnly || store.bilibiliSessionLoading || store.bilibiliBusy" @click="refresh">
                <OriginalIcon name="refresh" />{{ $t('mobile.bilibili.verifySession') }}
              </button>
              <button type="button" class="text-button" :disabled="store.bilibiliBusy" @click="store.logoutBilibili()">{{ $t('mobile.bilibili.logout') }}</button>
            </div>
            <p class="setting-note">{{ $t('mobile.bilibili.logoutHint') }}</p>
          </template>
          <template v-else>
            <div class="bili-qr-box">
              <b>{{ $t('mobile.bilibili.qrTitle') }}</b>
              <p class="setting-note">{{ $t('mobile.bilibili.loginRequired') }}</p>
              <img v-if="store.bilibiliQr?.imageData" :src="store.bilibiliQr.imageData" class="bili-qr-img" :alt="$t('mobile.bilibili.qrTitle')" />
              <p v-else-if="store.bilibiliQr?.url" class="setting-note">{{ store.bilibiliQr.url }}</p>
              <p v-if="qrStatusText" class="setting-note" role="status">{{ qrStatusText }}</p>
              <div class="bili-account-actions">
                <button type="button" class="primary-button" :disabled="localOnly || store.bilibiliQrLoading" @click="startQrLogin">{{ store.bilibiliQr ? $t('mobile.bilibili.qrRefresh') : $t('mobile.bilibili.qrGet') }}</button>
                <button v-if="store.bilibiliQr" type="button" class="text-button" @click="cancelQr">{{ $t('mobile.management.cancel') }}</button>
              </div>
              <p class="setting-note">{{ $t('mobile.bilibili.qrTip') }}</p>
            </div>
          </template>
        </section>

        <p v-if="localizedError" class="inline-error" role="alert">{{ localizedError }}</p>

        <!-- Detail view of selected favorite folder -->
        <template v-if="store.selectedBilibiliFavorite">
          <button v-if="integrated" type="button" class="text-button bili-back-button" @click="handleBack"><OriginalIcon name="back" />{{ $t('mobile.common.back') }}</button>
          <section class="playlist-hero bili-folder-hero">
            <PluginArtwork v-if="store.selectedBilibiliFavorite.picUrl" plugin-id="bilibili" :uri="store.selectedBilibiliFavorite.picUrl" :source-context="store.selectedBilibiliFavorite.sourceContext" eager />
            <span v-else class="cover-fallback"><OriginalIcon name="library" /></span>
            <div>
              <h2>{{ store.selectedBilibiliFavorite.name }}</h2>
              <p>
                {{ store.bilibiliTracks.length }} / {{ store.bilibiliTotal || store.bilibiliTracks.length }}
                <span v-if="store.selectedBilibiliFavorite.isPrivate" class="bili-badge">{{ $t('mobile.bilibili.privateBadge') }}</span>
                <span class="bili-badge">{{ $t('mobile.bilibili.readOnlyBadge') }}</span>
              </p>
            </div>
          </section>
          <p class="setting-note">{{ $t('mobile.bilibili.multiPartHint') }}</p>

          <p v-if="store.bilibiliTracksLoading && !store.bilibiliTracks.length" class="setting-note" role="status">{{ $t('mobile.plugins.loading') }}</p>
          <div class="track-list" v-if="store.bilibiliTracks.length">
            <div v-for="(track, index) in store.bilibiliTracks" :key="String(track.id)" class="track-row bili-track-row" :class="{ disabled: track.playable === false }">
              <button type="button" class="bili-track-main" :disabled="track.playable === false || store.bilibiliBusy" @click="playTrack(track)">
                <span class="track-index">{{ String(index + 1).padStart(2, '0') }}</span>
                <span class="track-copy">
                  <b>{{ track.name }}</b>
                  <small v-if="track.playable === false">{{ $t('mobile.bilibili.unavailableItem') }} · {{ localizeBilibiliError(track.reason) }}</small>
                  <small v-else>{{ track.artists?.map(a => a.name).join(' / ') || track.album?.name }}<template v-if="isMultiPart(track)"> · {{ $t('mobile.bilibili.durationPending') }}</template><template v-else-if="track.duration"> · {{ formatTime(track.duration) }}</template></small>
                </span>
              </button>
              <button v-if="track.playable !== false && isMultiPart(track)" type="button" class="text-button bili-parts-btn" @click="expandParts(track)">{{ $t('mobile.bilibili.loadParts') }}</button>
              <details v-if="track.playable !== false" class="bili-track-more">
                <summary :aria-label="$t('mobile.plugins.trackActions', { name: track.name })"><OriginalIcon name="more" /></summary>
                <div>
                  <button type="button" class="text-button" @click="expandParts(track)">{{ $t('mobile.bilibili.loadParts') }}</button>
                  <button type="button" class="text-button" @click="queueTrack(track, 'next')">{{ $t('mobile.bilibili.playNext') }}</button>
                  <button type="button" class="text-button" @click="queueTrack(track, 'append')">{{ $t('mobile.bilibili.appendQueue') }}</button>
                  <button type="button" class="text-button" @click="addTrackToMixed(track)">{{ $t('mobile.bilibili.addToMixed') }}</button>
                </div>
              </details>
            </div>
          </div>
          <div v-else-if="!store.bilibiliTracksLoading" class="empty-state">{{ $t('mobile.bilibili.emptyTracks') }}</div>
          <button v-if="store.bilibiliHasMore" type="button" class="load-more-button" :disabled="store.bilibiliTracksLoading" @click="store.loadMoreBilibiliTracks()">{{ store.bilibiliTracksLoading ? $t('mobile.plugins.loading') : $t('mobile.bilibili.moreTracks') }}</button>
        </template>

        <!-- Favorites directory view -->
        <template v-else>
          <div class="bili-controls">
            <div class="search-categories" role="group" :aria-label="$t('mobile.bilibili.favorites')">
              <button v-for="mode in visibilityOptions" :key="mode" type="button" :class="{ selected: visibility === mode }" :disabled="(Boolean(activeOwnerId) && mode === 'private') || store.bilibiliLoading" @click="selectVisibility(mode)">
                {{ $t('mobile.bilibili.visibility' + mode[0]!.toUpperCase() + mode.slice(1)) }}
              </button>
            </div>
            <button type="button" class="text-button" :disabled="localOnly || store.bilibiliLoading" @click="loadFavorites"><OriginalIcon name="refresh" />{{ $t('mobile.bilibili.refresh') }}</button>
          </div>

          <form class="bili-uid-form" @submit.prevent="inspectOwnerFavorites">
            <input v-model="customOwnerId" type="text" inputmode="numeric" :placeholder="$t('mobile.bilibili.ownerUidPlaceholder')" :aria-label="$t('mobile.bilibili.ownerUid')" />
            <button type="submit" class="secondary-button" :disabled="localOnly || store.bilibiliLoading || !customOwnerId.trim()">{{ $t('mobile.bilibili.loadOwner') }}</button>
            <button v-if="activeOwnerId && store.bilibiliLoggedIn" type="button" class="text-button" :disabled="store.bilibiliLoading" @click="returnToOwnFavorites">{{ $t('mobile.bilibili.myFavorites') }}</button>
          </form>

          <p v-if="store.bilibiliLoading && !store.bilibiliFavorites.length" class="setting-note" role="status">{{ $t('mobile.plugins.loading') }}</p>
          <div v-if="store.bilibiliFavorites.length" class="playlist-grid bili-favorites-grid">
            <button v-for="fav in store.bilibiliFavorites" :key="String(fav.id)" type="button" class="playlist-card bili-fav-card" :disabled="localOnly || store.bilibiliTracksLoading" @click="openFavorite(fav)">
              <span class="cover-wrap"><PluginArtwork v-if="fav.picUrl" plugin-id="bilibili" :uri="fav.picUrl" :source-context="fav.sourceContext" /><span v-else class="cover-fallback"><OriginalIcon name="library" /></span></span>
              <span class="playlist-copy">
                <b>{{ fav.name }}</b>
                <small>{{ $t('mobile.common.tracks', { count: fav.trackCount || 0 }) }}<template v-if="fav.isPrivate"> · {{ $t('mobile.bilibili.privateBadge') }}</template></small>
              </span>
            </button>
          </div>
          <div v-else-if="!store.bilibiliLoading && (store.bilibiliLoggedIn || activeOwnerId)" class="empty-state">{{ $t('mobile.bilibili.emptyFavorites') }}</div>
        </template>
      </template>
    </template>

    <!-- Multi-part audio sheet -->
    <Teleport to="body">
      <Transition name="online-dialog">
        <div v-if="partsTrack" class="online-dialog-layer" :inert="Boolean(actionDialog)" @click.self="closeParts">
          <section ref="partsPanel" class="bili-parts-sheet" tabindex="-1" role="dialog" aria-modal="true" :aria-label="$t('mobile.bilibili.partsTitle')">
            <SheetDragHandle @close="closeParts" />
            <header>
              <div><h3>{{ $t('mobile.bilibili.partsTitle') }}</h3><p class="setting-note">{{ partsTrack.name }}</p></div>
              <button type="button" class="icon-button" :aria-label="$t('mobile.common.close')" @click="closeParts"><OriginalIcon name="close" /></button>
            </header>
            <p v-if="store.bilibiliPartsLoading" class="setting-note" role="status">{{ $t('mobile.plugins.loading') }}</p>
            <p v-else-if="localizedError" class="inline-error" role="alert">{{ localizedError }}</p>
            <div v-if="store.bilibiliVideoParts.length" class="bili-parts-list">
              <div v-for="part in store.bilibiliVideoParts" :key="String(part.id)" class="bili-part-row">
                <button type="button" class="bili-track-main" :disabled="part.playable === false || store.bilibiliBusy" @click="playTrack(part, store.bilibiliVideoParts)">
                  <span class="bili-part-num">{{ $t('mobile.bilibili.partNumber', { part: part.no || 1 }) }}</span>
                  <span class="track-copy"><b>{{ part.name }}</b><small>{{ part.duration ? formatTime(part.duration) : $t('mobile.bilibili.unavailableItem') }}</small></span>
                </button>
                <div class="bili-part-actions" v-if="part.playable !== false">
                  <button type="button" class="text-button" @click="queueTrack(part, 'next')">{{ $t('mobile.bilibili.playNext') }}</button>
                  <button type="button" class="text-button" @click="addTrackToMixed(part)">{{ $t('mobile.bilibili.addToMixed') }}</button>
                </div>
              </div>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>
  </section>
</template>

<style scoped>
.bili-header-actions, .bili-account-actions, .bili-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.bili-controls { justify-content: space-between; margin: 12px 0; }
.bili-account-card, .bili-disabled-card, .bili-search-info { display: grid; gap: 10px; margin: 12px 0; }
.bili-profile-row { display: flex; align-items: center; gap: 12px; }
.bili-avatar { width: 46px; height: 46px; border-radius: 50%; object-fit: cover; flex-shrink: 0; background: var(--surface); display: grid; place-items: center; }
.bili-profile-copy { min-width: 0; display: grid; gap: 3px; }
.bili-profile-copy small { color: var(--muted); display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.bili-badge { display: inline-flex; padding: 2px 6px; border-radius: 6px; background: var(--surface); border: 1px solid var(--line); font-size: calc(10px * var(--ui-font-scale, 1)); }
.bili-qr-box { display: grid; justify-items: center; gap: 8px; text-align: center; }
.bili-qr-img { width: min(210px, 68vw); height: auto; padding: 10px; background: #fff; border-radius: 16px; border: 1px solid var(--line); }
.bili-uid-form { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 14px; }
.bili-uid-form input { flex: 1 1 160px; min-width: 0; min-height: 42px; padding: 8px 12px; border: 1px solid var(--line); border-radius: 11px; background: var(--surface); color: var(--ink); font: inherit; }
.bili-back-button { display: inline-flex; align-items: center; gap: 6px; margin: 6px 0; }
.bili-folder-hero { gap: 14px; }
.bili-folder-hero > .plugin-artwork { width: 72px; height: 72px; border-radius: 14px; flex: 0 0 72px; }
.bili-track-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.bili-track-main { flex: 1 1 180px; min-width: 0; display: flex; align-items: center; gap: 10px; border: 0; background: transparent; color: inherit; text-align: left; padding: 6px 2px; font: inherit; }
.bili-track-row.disabled { opacity: .55; }
.bili-parts-btn { flex-shrink: 0; font-size: calc(12px * var(--ui-font-scale, 1)); }
.bili-track-more summary { list-style: none; cursor: pointer; display: grid; place-items: center; min-width: 40px; min-height: 40px; }
.bili-track-more summary::-webkit-details-marker { display: none; }
.bili-track-more[open] > div { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 0; }
.bili-fav-card { width: 100%; }
.online-dialog-layer { position: fixed; inset: 0; z-index: 440; display: flex; align-items: flex-end; justify-content: center; padding-top: max(12px, env(safe-area-inset-top)); background: var(--scrim); backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px); }
.bili-parts-sheet { width: min(100%, 600px); max-height: 85dvh; overflow: auto; padding: 14px 16px max(18px, env(safe-area-inset-bottom)); border: 1px solid var(--line); border-bottom: 0; border-radius: var(--radius-sheet) var(--radius-sheet) 0 0; background: var(--color-body-bg); color: var(--ink); box-shadow: var(--shadow-sheet); }
.bili-parts-sheet header { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid var(--line); margin-bottom: 10px; }
.bili-parts-sheet h3 { margin: 0; font-size: calc(16px * var(--ui-font-scale, 1)); }
.bili-parts-list { display: grid; gap: 8px; }
.bili-part-row { display: grid; gap: 4px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface-card); }
.bili-part-num { font-size: calc(12px * var(--ui-font-scale, 1)); font-weight: 700; color: var(--accent); flex-shrink: 0; }
.bili-part-actions { display: flex; flex-wrap: wrap; gap: 8px; padding-left: 34px; }
</style>
