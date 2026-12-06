<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAndroidShellStore } from '../stores/androidShell'
import { musicPluginBridge } from '../plugins/bridge'
import type { PluginItem } from '../plugins/protocol'
import type { CoverTargetSnapshot } from '../platform/playlistCoverDraft'
import type { BilibiliVisibility } from '../stores/domains/bilibiliLibrary'
import { openAddToMixedPlaylist } from '../composables/mixedPlaylistActions'
import { bilibiliQrStatusLabel, localizeBilibiliError } from '../platform/featureErrors'
import { actionDialog } from '../platform/actionDialog'
import { useModalFocus } from '../composables/modalFocus'
import { useModalIsolation } from '../composables/modalIsolation'
import { useSheetDrag } from '../composables/sheetDrag'
import { formatTime } from '../utils/formatting'
import OriginalIcon from './OriginalIcon.vue'
import PluginArtwork from './PluginArtwork.vue'
import PlaylistCoverSheet from './PlaylistCoverSheet.vue'
import SheetDragHandle from './SheetDragHandle.vue'
import TrackMenuButton from './TrackMenuButton.vue'

const props = withDefaults(defineProps<{
  integrated?: boolean
  section?: 'home' | 'library' | 'search'
  localOnly?: boolean
}>(), { integrated: false, section: 'library', localOnly: false })

const emit = defineEmits<{
  back: []
  manage: []
  openFavorites: []
  viewState: [state: { isDetail: boolean; canGoBack: boolean; caption: string; loading: boolean }]
}>()

const store = useAndroidShellStore()
const { t } = useI18n()

const customOwnerId = ref('')
const activeOwnerId = computed(() => store.bilibiliOwnerId)
const visibility = computed<BilibiliVisibility>(() => store.bilibiliVisibility)
const accountExpanded = ref(false)
const uidLookupOpen = ref(false)
const partsTrack = ref<PluginItem>()
const partsPanel = ref<HTMLElement>()
const menuTrack = ref<PluginItem>()
const menuPanel = ref<HTMLElement>()
let mounted = true
let pollTimer: ReturnType<typeof setTimeout> | undefined
let polling = false

const enabled = computed(() => Boolean(store.bilibiliPlugin?.enabled))
const canNetwork = computed(() => enabled.value && !props.localOnly)
const isDetail = computed(() => Boolean(store.selectedBilibiliFavorite))
const coverSheetRef = ref<{ handleBack(): boolean }>()
const coverTarget = ref<{ item: PluginItem; snapshot: CoverTargetSnapshot }>()
const canEditCover = computed(() => Boolean(musicPluginBridge.pickPlaylistCover && musicPluginBridge.setMusicPluginPlaylistCover && store.bilibiliPlugin?.enabled && store.bilibiliPlugin?.accountScope))
const partsOpen = () => Boolean(partsTrack.value)
const menuOpen = () => Boolean(menuTrack.value)
const coverOpen = () => Boolean(coverTarget.value)
function openCoverEditor(item: PluginItem) {
  const plugin = store.bilibiliPlugin
  if (!canEditCover.value || !plugin?.accountScope) return
  coverTarget.value = {
    item: { ...item },
    snapshot: {
      pluginId: plugin.id,
      accountScope: item.coverAccountScope || plugin.accountScope,
      playlistId: String(item.id),
      name: item.name,
      initialCover: item.picUrl || '',
      automaticCover: item.automaticPicUrl || (item.customCover ? '' : (item.picUrl || '')),
      initialCustomCover: Boolean(item.customCover),
      coverPluginId: plugin.id,
      coverAccountScope: item.coverAccountScope || plugin.accountScope,
      coverSourceContext: item.coverSourceContext ?? item.sourceContext,
    },
  }
}
async function saveBilibiliCover(cover: string): Promise<boolean> {
  const target = coverTarget.value
  if (!target) return false
  const result = await store.setBilibiliFavoriteCover(target.item, cover)
  if (result.changed) store.queueNotice = t('mobile.playlistCover.saved')
  return true
}
const localizedError = computed(() => store.bilibiliError ? localizeBilibiliError(store.bilibiliError) : '')
const qrStatusText = computed(() => bilibiliQrStatusLabel(store.bilibiliQrStatus))
const visibilityOptions: readonly BilibiliVisibility[] = ['all', 'public', 'private']
const firstPlayableTrack = computed(() => store.bilibiliTracks.find(track => track.playable !== false))

useModalIsolation(partsPanel, partsOpen)
useModalFocus(partsPanel, { close: closeParts, open: partsOpen, enabled: () => !actionDialog.value })
useSheetDrag(partsPanel, { close: closeParts, enabled: () => partsOpen() && !actionDialog.value && !store.bilibiliPartsLoading })

useModalIsolation(menuPanel, menuOpen)
useModalFocus(menuPanel, { close: closeMenu, open: menuOpen, enabled: () => !actionDialog.value && !partsOpen() })
useSheetDrag(menuPanel, { close: closeMenu, enabled: () => menuOpen() && !actionDialog.value && !partsOpen() })

function closeParts() { partsTrack.value = undefined }
function closeMenu() { menuTrack.value = undefined }

function isCurrentTrack(track: PluginItem): boolean {
  const current = store.playback.track
  if (!current || current.pluginId !== 'bilibili') return false
  return String(current.pluginTrackId ?? current.id) === String(track.id)
}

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

async function enableBilibili() {
  try {
    await store.setBilibiliEnabled(true)
    if (mounted && store.bilibiliLoggedIn && canNetwork.value && !store.bilibiliFavorites.length) {
      await loadFavorites()
    }
  } catch { /* bilibiliError exposed */ }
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

async function loadFavorites(options?: { ownerId?: string; visibility?: BilibiliVisibility }) {
  if (!canNetwork.value) return
  const targetOwner = options?.ownerId !== undefined ? options.ownerId : activeOwnerId.value
  const targetVisibility: BilibiliVisibility = targetOwner
    ? 'public'
    : (options?.visibility ?? visibility.value)
  if (!targetOwner && !store.bilibiliLoggedIn) return
  try {
    await store.loadBilibiliFavorites({
      ...(targetOwner ? { ownerId: targetOwner, visibility: 'public' } : { visibility: targetVisibility }),
    })
  } catch { /* bilibiliError exposed */ }
}

async function selectVisibility(next: BilibiliVisibility) {
  if (activeOwnerId.value && next === 'private') return
  if (!canNetwork.value) return
  if (activeOwnerId.value) {
    await loadFavorites({ ownerId: activeOwnerId.value, visibility: 'public' })
    return
  }
  if (store.bilibiliLoggedIn) await loadFavorites({ ownerId: '', visibility: next })
}

async function inspectOwnerFavorites() {
  const uid = customOwnerId.value.trim()
  if (!uid || !canNetwork.value) return
  store.closeBilibiliFavorite()
  try {
    await store.loadBilibiliFavorites({ ownerId: uid, visibility: 'public' })
    uidLookupOpen.value = false
    if (props.integrated && props.section === 'search') emit('openFavorites')
  } catch { /* bilibiliError exposed; keep previous owner/list */ }
}

async function returnToOwnFavorites() {
  customOwnerId.value = ''
  store.closeBilibiliFavorite()
  if (!canNetwork.value || !store.bilibiliLoggedIn) return
  try {
    await store.loadBilibiliFavorites({ ownerId: '', visibility: 'all' })
  } catch { /* bilibiliError exposed */ }
}

async function openFavorite(item: PluginItem) {
  try { await store.openBilibiliFavorite(item) } catch { /* bilibiliError exposed */ }
}

async function expandParts(track: PluginItem) {
  closeMenu()
  partsTrack.value = track
  try { await store.loadBilibiliVideoParts(track) } catch { /* bilibiliError exposed */ }
}

async function playTrack(track: PluginItem, queue: PluginItem[] = store.bilibiliTracks) {
  if (track.playable === false) return
  closeMenu()
  try { await store.playBilibiliTrack(track, queue) } catch { /* bilibiliError exposed */ }
}

async function queueTrack(track: PluginItem, action: 'next' | 'append') {
  if (track.playable === false) return
  closeMenu()
  try {
    await store.queueBilibiliTrack(track, action)
    store.queueNotice = action === 'next' ? t('mobile.runtimeText.queuedNext', { name: track.name }) : t('mobile.runtimeText.queuedAppend', { name: track.name })
  } catch { /* bilibiliError exposed */ }
}

function addTrackToMixed(track: PluginItem) {
  if (track.playable === false) return
  closeMenu()
  try {
    const input = store.bilibiliMixedInput(track)
    void openAddToMixedPlaylist([input], track.name)
  } catch { /* handled via bilibiliError */ }
}

function isMultiPart(track: PluginItem): boolean {
  return Number(track.sourceContext?.pageCount || 1) > 1
}

function handleBack(): boolean {
  if (coverSheetRef.value?.handleBack()) return true
  if (partsTrack.value) { closeParts(); return true }
  if (menuTrack.value) { closeMenu(); return true }
  if (isDetail.value) {
    store.closeBilibiliFavorite()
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
  coverTarget.value = undefined
  closeParts()
  closeMenu()
  store.closeBilibiliFavorite()
}

defineExpose({ handleBack, refresh, goRoot })

watch([isDetail, partsOpen, menuOpen, coverOpen, () => store.bilibiliLoading || store.bilibiliTracksLoading || store.bilibiliSessionLoading], () => {
  emit('viewState', {
    isDetail: isDetail.value,
    canGoBack: isDetail.value || partsOpen() || menuOpen() || coverOpen(),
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
  if (store.bilibiliOwnerId && !customOwnerId.value) customOwnerId.value = store.bilibiliOwnerId
  try { await store.refreshBilibiliSession() } catch { /* ignore */ }
  if (mounted && store.bilibiliLoggedIn && canNetwork.value && !store.bilibiliFavorites.length && !store.bilibiliOwnerId) {
    await loadFavorites()
  }
})

onUnmounted(() => {
  mounted = false
  document.removeEventListener('visibilitychange', visibilityChanged)
  cancelQr()
  store.suspendBilibiliRequests()
})
</script>

<template>
  <section class="page bilibili-page">
    <div v-if="!integrated" class="section-heading">
      <div><div class="eyebrow">BILIBILI</div><h2>{{ $t('mobile.bilibili.title') }}</h2></div>
      <div class="bili-header-actions">
        <button type="button" class="icon-button" :aria-label="$t('mobile.plugins.manageSources')" @click="emit('manage')"><OriginalIcon name="settings" /></button>
      </div>
    </div>

    <!-- Disabled onboarding card -->
    <section v-if="!enabled" class="settings-card bili-disabled-card">
      <span class="bili-disabled-icon"><OriginalIcon name="play" /></span>
      <h3>{{ $t('mobile.bilibili.disabled') }}</h3>
      <p class="setting-note">{{ $t('mobile.bilibili.readOnlyHint') }}</p>
      <p class="setting-note">{{ $t('mobile.bilibili.disabledHint') }}</p>
      <div class="bili-disabled-actions">
        <button type="button" class="primary-button" :disabled="store.bilibiliBusy" @click="enableBilibili">{{ $t('mobile.bilibili.enable') }}</button>
        <button type="button" class="text-button" @click="emit('manage')">{{ $t('mobile.plugins.manageSources') }}</button>
      </div>
    </section>

    <template v-else>
      <p v-if="localOnly" class="library-mode-description" role="status">{{ $t('mobile.bilibiliErrors.offline') }}</p>

      <!-- Search tab guidance -->
      <section v-if="integrated && section === 'search'" class="settings-card bili-search-info">
        <h3>{{ $t('mobile.bilibili.title') }}</h3>
        <p class="setting-note">{{ $t('mobile.bilibili.searchUnsupported') }}</p>
        <form class="bili-uid-form" @submit.prevent="inspectOwnerFavorites">
          <input v-model="customOwnerId" type="text" inputmode="numeric" :placeholder="$t('mobile.bilibili.ownerUidPlaceholder')" :aria-label="$t('mobile.bilibili.ownerUid')" />
          <button type="submit" class="secondary-button" :disabled="localOnly || store.bilibiliLoading || !customOwnerId.trim()">{{ $t('mobile.bilibili.loadOwner') }}</button>
        </form>
        <button type="button" class="primary-button bili-go-favs" @click="emit('openFavorites')">
          <OriginalIcon name="library" /><span>{{ $t('mobile.bilibili.goFavorites') }}</span>
        </button>
      </section>

      <template v-else>
        <!-- Compact account bar (logged in) or QR login card (logged out) -->
        <section v-if="!isDetail" class="settings-card bili-account-card" :class="{ compact: store.bilibiliLoggedIn }">
          <template v-if="store.bilibiliLoggedIn">
            <div class="bili-profile-bar">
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
              <button type="button" class="icon-button bili-account-chevron" :class="{ open: accountExpanded }" :aria-expanded="accountExpanded" :aria-label="$t('mobile.bilibili.accountToggle')" @click="accountExpanded = !accountExpanded">
                <OriginalIcon name="down" />
              </button>
            </div>
            <div v-if="accountExpanded" class="bili-account-drawer">
              <p class="setting-note">{{ $t('mobile.bilibili.readOnlyHint') }}</p>
              <div class="bili-account-actions">
                <button type="button" class="secondary-button" :disabled="localOnly || store.bilibiliSessionLoading || store.bilibiliBusy" @click="refresh">
                  <OriginalIcon name="refresh" /><span>{{ $t('mobile.bilibili.verifySession') }}</span>
                </button>
                <button type="button" class="text-button danger-text" :disabled="store.bilibiliBusy" @click="store.logoutBilibili()">{{ $t('mobile.bilibili.logout') }}</button>
              </div>
              <p class="setting-note">{{ $t('mobile.bilibili.logoutHint') }}</p>
            </div>
          </template>
          <template v-else>
            <div class="bili-qr-box">
              <div class="bili-qr-head">
                <div>
                  <b>{{ $t('mobile.bilibili.qrTitle') }}</b>
                  <p class="setting-note">{{ $t('mobile.bilibili.loginRequired') }}</p>
                </div>
                <span class="bili-badge">{{ $t('mobile.bilibili.readOnlyBadge') }}</span>
              </div>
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
          <section class="playlist-hero bili-folder-hero">
            <span class="bili-folder-cover">
              <PluginArtwork v-if="store.selectedBilibiliFavorite.picUrl" plugin-id="bilibili" :account-scope="store.selectedBilibiliFavorite.coverAccountScope || store.bilibiliPlugin?.accountScope" :uri="store.selectedBilibiliFavorite.picUrl" :source-context="store.selectedBilibiliFavorite.coverSourceContext ?? store.selectedBilibiliFavorite.sourceContext" eager />
              <span v-else class="cover-fallback"><OriginalIcon name="library" /></span>
            </span>
            <div class="bili-hero-copy">
              <h2>{{ store.selectedBilibiliFavorite.name }}</h2>
              <p class="bili-hero-meta">
                <span>{{ store.bilibiliTracks.length }} / {{ store.bilibiliTotal || store.bilibiliTracks.length }}</span>
                <span v-if="store.selectedBilibiliFavorite.isPrivate" class="bili-badge">{{ $t('mobile.bilibili.privateBadge') }}</span>
                <span class="bili-badge">{{ $t('mobile.bilibili.readOnlyBadge') }}</span>
              </p>
            </div>
          </section>

          <div class="bili-detail-bar">
            <button v-if="firstPlayableTrack" type="button" class="primary-button bili-play-all" :disabled="store.bilibiliBusy" @click="playTrack(firstPlayableTrack)">
              <OriginalIcon name="play" /><span>{{ $t('mobile.bilibili.playAll') }}</span>
            </button>
            <button v-if="canEditCover && store.selectedBilibiliFavorite" type="button" class="secondary-button" :disabled="store.bilibiliBusy" @click="openCoverEditor(store.selectedBilibiliFavorite)">{{ $t('mobile.playlistCover.action') }}</button>
            <p class="setting-note bili-multipart-note">{{ $t('mobile.bilibili.multiPartHint') }}</p>
          </div>

          <p v-if="store.bilibiliTracksLoading && !store.bilibiliTracks.length" class="setting-note" role="status">{{ $t('mobile.plugins.loading') }}</p>
          <div class="track-list" v-if="store.bilibiliTracks.length">
            <div
              v-for="(track, index) in store.bilibiliTracks"
              :key="String(track.id)"
              class="track-row bili-track-row"
              :class="{ disabled: track.playable === false, 'track-current': isCurrentTrack(track) }"
              :aria-current="isCurrentTrack(track) ? 'true' : undefined"
            >
              <button type="button" class="bili-track-main" :disabled="track.playable === false || store.bilibiliBusy" @click="playTrack(track)">
                <span class="track-index">{{ String(index + 1).padStart(2, '0') }}</span>
                <span class="track-copy">
                  <b>{{ track.name }}</b>
                  <small v-if="track.playable === false">{{ $t('mobile.bilibili.unavailableItem') }} · {{ localizeBilibiliError(track.reason) }}</small>
                  <small v-else>{{ track.artists?.map(a => a.name).join(' / ') || track.album?.name }}<template v-if="isMultiPart(track)"> · {{ $t('mobile.bilibili.durationPending') }}</template><template v-else-if="track.duration"> · {{ formatTime(track.duration) }}</template></small>
                </span>
              </button>
              <button v-if="track.playable !== false && isMultiPart(track)" type="button" class="bili-parts-chip" @click="expandParts(track)">{{ $t('mobile.bilibili.partsBadge') }}</button>
              <TrackMenuButton v-if="track.playable !== false" :name="track.name" @open="menuTrack = track" />
            </div>
          </div>
          <div v-else-if="!store.bilibiliTracksLoading" class="empty-state">{{ $t('mobile.bilibili.emptyTracks') }}</div>
          <button v-if="store.bilibiliHasMore" type="button" class="load-more-button" :disabled="store.bilibiliTracksLoading" @click="store.loadMoreBilibiliTracks()">{{ store.bilibiliTracksLoading ? $t('mobile.plugins.loading') : $t('mobile.bilibili.moreTracks') }}</button>
        </template>

        <!-- Favorites directory view -->
        <template v-else>
          <div v-if="activeOwnerId" class="library-mode-description bili-owner-banner" role="status">
            <span>{{ $t('mobile.bilibili.viewingOwner', { id: activeOwnerId }) }}</span>
            <button v-if="store.bilibiliLoggedIn" type="button" class="text-button" :disabled="store.bilibiliLoading" @click="returnToOwnFavorites">{{ $t('mobile.bilibili.myFavorites') }}</button>
          </div>

          <div class="bili-controls">
            <div class="segmented-control bili-vis-tabs" role="group" :aria-label="$t('mobile.bilibili.favorites')">
              <button v-for="mode in visibilityOptions" :key="mode" type="button" :class="{ selected: visibility === mode }" :disabled="(Boolean(activeOwnerId) && mode === 'private') || store.bilibiliLoading" @click="selectVisibility(mode)">
                {{ $t('mobile.bilibili.visibility' + mode[0]!.toUpperCase() + mode.slice(1)) }}
              </button>
            </div>
            <button type="button" class="text-button bili-uid-toggle" :aria-expanded="uidLookupOpen || !store.bilibiliLoggedIn" @click="uidLookupOpen = !uidLookupOpen">
              <OriginalIcon name="search" /><span>{{ $t('mobile.bilibili.lookupToggle') }}</span>
            </button>
          </div>

          <form v-if="!store.bilibiliLoggedIn || uidLookupOpen" class="bili-uid-form" @submit.prevent="inspectOwnerFavorites">
            <input v-model="customOwnerId" type="text" inputmode="numeric" :placeholder="$t('mobile.bilibili.ownerUidPlaceholder')" :aria-label="$t('mobile.bilibili.ownerUid')" />
            <button type="submit" class="secondary-button" :disabled="localOnly || store.bilibiliLoading || !customOwnerId.trim()">{{ $t('mobile.bilibili.loadOwner') }}</button>
          </form>

          <p v-if="store.bilibiliLoading && !store.bilibiliFavorites.length" class="setting-note" role="status">{{ $t('mobile.plugins.loading') }}</p>
          <div v-if="store.bilibiliFavorites.length" class="playlist-grid bili-favorites-grid">
            <button v-for="fav in store.bilibiliFavorites" :key="String(fav.id)" type="button" class="playlist-card bili-fav-card" :disabled="localOnly || store.bilibiliTracksLoading" @click="openFavorite(fav)">
              <span class="cover-wrap"><PluginArtwork v-if="fav.picUrl" plugin-id="bilibili" :account-scope="fav.coverAccountScope || store.bilibiliPlugin?.accountScope" :uri="fav.picUrl" :source-context="fav.coverSourceContext ?? fav.sourceContext" /><span v-else class="cover-fallback"><OriginalIcon name="library" /></span></span>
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

    <PlaylistCoverSheet
      ref="coverSheetRef"
      :open="Boolean(coverTarget)"
      :target="coverTarget?.snapshot"
      :current-plugin-id="store.bilibiliPlugin?.id"
      :current-account-scope="store.bilibiliPlugin?.accountScope"
      :plugin-enabled="Boolean(store.bilibiliPlugin?.enabled)"
      :busy="store.bilibiliBusy"
      :save="saveBilibiliCover"
      @close="coverTarget = undefined"
    />

    <!-- Track Action Sheet -->
    <Teleport to="body">
      <Transition name="online-dialog">
        <div v-if="menuTrack" class="online-dialog-layer" :inert="Boolean(actionDialog)" @click.self="closeMenu">
          <section ref="menuPanel" class="bili-parts-sheet bili-action-sheet" role="dialog" aria-modal="true" :aria-label="menuTrack.name" tabindex="-1">
            <SheetDragHandle @close="closeMenu" />
            <header>
              <div>
                <h3>{{ menuTrack.name }}</h3>
                <p class="setting-note">{{ menuTrack.artists?.map(a => a.name).join(' / ') || menuTrack.album?.name }}</p>
              </div>
              <button type="button" class="icon-button" :aria-label="$t('mobile.common.close')" @click="closeMenu"><OriginalIcon name="close" /></button>
            </header>
            <div class="bili-sheet-actions">
              <button type="button" class="bili-sheet-item" :disabled="store.bilibiliBusy" @click="playTrack(menuTrack)">
                <OriginalIcon name="play" /><span>{{ $t('mobile.bilibili.playNow') }}</span>
              </button>
              <button type="button" class="bili-sheet-item" @click="expandParts(menuTrack)">
                <OriginalIcon name="list" /><span>{{ $t('mobile.bilibili.loadParts') }}</span>
              </button>
              <button type="button" class="bili-sheet-item" @click="queueTrack(menuTrack, 'next')">
                <OriginalIcon name="next" /><span>{{ $t('mobile.bilibili.playNext') }}</span>
              </button>
              <button type="button" class="bili-sheet-item" @click="queueTrack(menuTrack, 'append')">
                <OriginalIcon name="down" /><span>{{ $t('mobile.bilibili.appendQueue') }}</span>
              </button>
              <button type="button" class="bili-sheet-item" @click="addTrackToMixed(menuTrack)">
                <OriginalIcon name="plus" /><span>{{ $t('mobile.bilibili.addToMixed') }}</span>
              </button>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>

    <!-- Multi-part audio sheet -->
    <Teleport to="body">
      <Transition name="online-dialog">
        <div v-if="partsTrack" class="online-dialog-layer" :inert="Boolean(actionDialog)" @click.self="closeParts">
          <section ref="partsPanel" class="bili-parts-sheet" role="dialog" aria-modal="true" :aria-label="$t('mobile.bilibili.partsTitle')" tabindex="-1">
            <SheetDragHandle @close="closeParts" />
            <header>
              <div>
                <h3>{{ $t('mobile.bilibili.partsTitle') }}</h3>
                <p class="setting-note">{{ partsTrack.name }}</p>
              </div>
              <button type="button" class="icon-button" :aria-label="$t('mobile.common.close')" @click="closeParts"><OriginalIcon name="close" /></button>
            </header>
            <p v-if="store.bilibiliPartsLoading" class="setting-note" role="status">{{ $t('mobile.plugins.loading') }}</p>
            <p v-else-if="localizedError && !store.bilibiliVideoParts.length" class="inline-error" role="alert">{{ localizedError }}</p>
            <div v-else-if="store.bilibiliVideoParts.length" class="bili-parts-list">
              <div v-for="(part, idx) in store.bilibiliVideoParts" :key="String(part.id)" class="bili-part-row">
                <button type="button" class="bili-track-main" :disabled="part.playable === false || store.bilibiliBusy" @click="playTrack(part, store.bilibiliVideoParts)">
                  <span class="bili-part-num">{{ $t('mobile.bilibili.partNumber', { part: part.sourceContext?.part || idx + 1 }) }}</span>
                  <span class="track-copy">
                    <b>{{ part.name }}</b>
                    <small v-if="part.duration">{{ formatTime(part.duration) }}</small>
                  </span>
                </button>
                <div class="bili-part-quick" v-if="part.playable !== false">
                  <button type="button" class="icon-button" :aria-label="$t('mobile.bilibili.playNext')" :title="$t('mobile.bilibili.playNext')" @click="queueTrack(part, 'next')"><OriginalIcon name="next" /></button>
                  <button type="button" class="icon-button" :aria-label="$t('mobile.bilibili.addToMixed')" :title="$t('mobile.bilibili.addToMixed')" @click="addTrackToMixed(part)"><OriginalIcon name="plus" /></button>
                </div>
              </div>
            </div>
            <div v-else class="empty-state">{{ $t('mobile.bilibili.emptyTracks') }}</div>
          </section>
        </div>
      </Transition>
    </Teleport>
  </section>
</template>

<style scoped>
.bili-header-actions { display: flex; gap: 6px; }
.bili-disabled-card { display: grid; justify-items: center; text-align: center; gap: 10px; padding: 26px 18px; margin-top: 8px; }
.bili-disabled-icon { width: 52px; height: 52px; display: grid; place-items: center; border-radius: 16px; color: var(--accent-ink); background: var(--accent-soft); font-size: 24px; }
.bili-disabled-card h3 { margin: 0; font-size: calc(16px * var(--ui-font-scale, 1)); font-weight: 700; }
.bili-disabled-card .setting-note { margin: 0; max-width: 340px; }
.bili-disabled-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 4px; }
.bili-search-info { display: grid; gap: 10px; margin-top: 8px; }
.bili-search-info h3 { margin: 0; font-size: calc(16px * var(--ui-font-scale, 1)); }
.bili-go-favs { justify-self: start; display: inline-flex; align-items: center; gap: 6px; }
.bili-account-card { display: grid; gap: 10px; margin-bottom: 12px; }
.bili-account-card.compact { padding: 10px 12px; }
.bili-profile-bar { display: flex; align-items: center; gap: 10px; min-width: 0; }
.bili-avatar { width: 38px; height: 38px; border-radius: 50%; object-fit: cover; flex: 0 0 38px; background: var(--surface); display: grid; place-items: center; }
.bili-profile-copy { min-width: 0; flex: 1 1 0; }
.bili-profile-copy b, .bili-profile-copy small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bili-profile-copy b { font-size: calc(13.5px * var(--ui-font-scale, 1)); }
.bili-profile-copy small { color: var(--muted); font-size: calc(11px * var(--ui-font-scale, 1)); margin-top: 2px; }
.bili-account-chevron { flex: 0 0 40px; width: 40px; height: 40px; transition: transform .18s ease; }
.bili-account-chevron.open { transform: rotate(180deg); color: var(--accent-ink); }
.bili-account-drawer { display: grid; gap: 8px; padding-top: 10px; border-top: 1px solid var(--line); }
.bili-account-drawer .setting-note { margin: 0; }
.bili-account-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.bili-account-actions .secondary-button { display: inline-flex; align-items: center; gap: 6px; }
.bili-qr-box { display: grid; gap: 10px; }
.bili-qr-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
.bili-qr-head p { margin: 4px 0 0; }
.bili-qr-img { width: 176px; height: 176px; border-radius: 12px; border: 1px solid var(--line); background: #fff; padding: 6px; object-fit: contain; justify-self: center; }
.bili-badge { display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 6px; background: var(--surface); border: 1px solid var(--line); font-size: calc(10px * var(--ui-font-scale, 1)); line-height: 1.4; white-space: nowrap; flex-shrink: 0; vertical-align: middle; }
.bili-owner-banner { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.bili-controls { display: grid; gap: 8px; margin-bottom: 10px; }
.bili-uid-toggle { justify-self: start; display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 4px 2px; font-size: calc(12px * var(--ui-font-scale, 1)); }
.bili-uid-form { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.bili-uid-form input { flex: 1 1 160px; min-width: 0; min-height: 44px; padding: 8px 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface-card); color: var(--ink); font: inherit; }
.bili-folder-hero { gap: 12px; align-items: center; }
.bili-folder-cover { width: 72px; height: 72px; flex: 0 0 72px; border-radius: 14px; overflow: hidden; display: grid; place-items: center; background: var(--surface); box-shadow: 0 4px 12px rgb(0 0 0 / 10%); }
.bili-folder-cover :deep(.plugin-artwork), .bili-folder-cover :deep(img), .bili-folder-cover > .cover-fallback { width: 100%; height: 100%; display: block; object-fit: cover; }
.bili-folder-cover > .cover-fallback { display: grid; place-items: center; }
.bili-hero-copy { min-width: 0; flex: 1 1 0; }
.bili-hero-copy h2 { margin: 0 0 5px; font-size: calc(16px * var(--ui-font-scale, 1)); line-height: 1.35; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.bili-hero-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; }
.bili-favorites-grid .cover-wrap { aspect-ratio: 1; overflow: hidden; }
.bili-favorites-grid .cover-wrap :deep(.plugin-artwork), .bili-favorites-grid .cover-wrap :deep(img) { width: 100%; height: 100%; display: block; object-fit: cover; }
.bili-detail-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin: 10px 0 12px; }
.bili-play-all { display: inline-flex; align-items: center; gap: 7px; min-height: 44px; padding-inline: 18px; }
.bili-multipart-note { margin: 0; flex: 1 1 180px; }
.bili-track-row { display: flex; align-items: center; gap: 6px; }
.bili-track-row.disabled { opacity: .55; }
.bili-track-main { flex: 1 1 0; min-width: 0; display: flex; align-items: center; gap: 10px; border: 0; background: transparent; color: inherit; text-align: left; padding: 6px 2px; font: inherit; }
.bili-parts-chip { flex: 0 0 auto; min-height: 30px; padding: 3px 9px; border: 1px solid var(--accent-border, var(--line)); border-radius: 8px; background: var(--accent-soft); color: var(--accent-ink); font: inherit; font-size: calc(11px * var(--ui-font-scale, 1)); font-weight: 700; }
.bili-fav-card { width: 100%; }
.online-dialog-layer { position: fixed; inset: 0; z-index: 440; display: flex; align-items: flex-end; justify-content: center; padding-top: max(12px, env(safe-area-inset-top)); background: var(--scrim); backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px); }
.bili-parts-sheet { width: min(100%, 560px); max-height: 85dvh; overflow: auto; padding: 14px 16px max(18px, env(safe-area-inset-bottom)); border: 1px solid var(--line); border-bottom: 0; border-radius: var(--radius-sheet) var(--radius-sheet) 0 0; background: var(--color-body-bg); color: var(--ink); box-shadow: var(--shadow-sheet); }
.bili-parts-sheet header { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid var(--line); margin-bottom: 10px; }
.bili-parts-sheet h3 { margin: 0; font-size: calc(15px * var(--ui-font-scale, 1)); font-weight: 700; overflow-wrap: anywhere; }
.bili-parts-sheet header p { margin: 4px 0 0; }
.bili-sheet-actions { display: grid; gap: 4px; }
.bili-sheet-item { width: 100%; min-height: 46px; display: flex; align-items: center; gap: 12px; padding: 10px 12px; border: 0; border-radius: 12px; background: transparent; color: var(--ink); font: inherit; font-size: calc(14px * var(--ui-font-scale, 1)); font-weight: 600; text-align: left; }
.bili-sheet-item:active { background: var(--accent-soft); }
.bili-parts-list { display: grid; gap: 8px; }
.bili-part-row { display: flex; align-items: center; gap: 6px; padding: 6px 8px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface-card); }
.bili-part-num { min-width: 30px; padding: 2px 6px; border-radius: 6px; background: var(--accent-soft); color: var(--accent-ink); font-size: calc(11px * var(--ui-font-scale, 1)); font-weight: 700; text-align: center; flex-shrink: 0; }
.bili-part-quick { display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0; }
.danger-text { color: var(--danger); }
@media (hover: hover) { .bili-sheet-item:hover { background: var(--surface); } }
html[data-motion='reduced'] .bili-account-chevron { transition: none; }
</style>
