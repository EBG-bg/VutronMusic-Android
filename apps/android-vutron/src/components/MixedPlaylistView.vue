<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAndroidShellStore } from '../stores/androidShell'
import { vutronPlugin, type VutronPlaylistProgress, type VutronTrack } from '../platform/vutronPlugin'
import type { VutronMixedPlaylist, VutronMixedTrackSort } from '../platform/mixedPlaylistTypes'
import type { PluginContext } from '../plugins/protocol'
import type { CoverTargetSnapshot } from '../platform/playlistCoverDraft'
import { openEditMixedPlaylist } from '../composables/mixedPlaylistActions'
import { extractErrorCode, localizeMixedError } from '../platform/featureErrors'
import { useTrackSelection, type TrackBatchAction } from '../composables/trackSelection'
import { listControls, listEdge, listScrollTarget } from '../composables/listEdge'
import { vRangeSelect } from '../composables/rangeSelect'
import { vTrackMenu } from '../composables/trackActionMenu'
import { askAction } from '../platform/actionDialog'
import { formatTime } from '../utils/formatting'
import AppSelect from './AppSelect.vue'
import CoverImage from './CoverImage.vue'
import OriginalIcon from './OriginalIcon.vue'
import PluginArtwork from './PluginArtwork.vue'
import PlaylistCoverSheet from './PlaylistCoverSheet.vue'
import TrackMenuButton from './TrackMenuButton.vue'
import TrackSelectionBar from './TrackSelectionBar.vue'
import WindowedTrackList from './WindowedTrackList.vue'

const emit = defineEmits<{ back: []; menu: [track: VutronTrack]; openSources: [] }>()
const store = useAndroidShellStore()
const { t } = useI18n()

const playlist = computed(() => store.selectedMixedPlaylist)
const refreshFailedAfterCommit = ref(false)
const localizedError = computed(() => store.mixedError ? localizeMixedError(store.mixedError) : '')
const isConflict = computed(() => extractErrorCode(store.mixedError) === 'MIXED_CONFLICT')
const currentSortMode = computed<VutronMixedTrackSort>(() => playlist.value?.sortMode || 'custom')
const currentSortDescending = computed(() => Boolean(playlist.value?.sortDescending))
const sortOptions = computed<readonly { value: VutronMixedTrackSort; label: string }[]>(() => [
  { value: 'custom', label: t('mobile.mixed.sort_custom') },
  { value: 'title', label: t('mobile.mixed.sort_title') },
  { value: 'artist', label: t('mobile.mixed.sort_artist') },
  { value: 'album', label: t('mobile.mixed.sort_album') },
  { value: 'duration', label: t('mobile.mixed.sort_duration') },
  { value: 'added', label: t('mobile.mixed.sort_added') },
  { value: 'source', label: t('mobile.mixed.sort_source') },
])
const trackListStateKey = computed(() =>
  `mixed:${playlist.value?.id || ''}:${currentSortMode.value}:${currentSortDescending.value ? 'desc' : 'asc'}`
)

const savedProgress = ref<VutronPlaylistProgress>()
const continueBusy = ref(false)
let progressGen = 0

const entryKey = (track: VutronTrack) => track.mixedEntryId || String(track.id)

const selection = useTrackSelection(
  computed(() => store.mixedTracks),
  entryKey,
  computed(() => 'mixed:' + (playlist.value?.id || '')),
  async () => {
    if (!store.mixedHasMore || store.mixedTracksLoading) return false
    const before = store.mixedTracks.length
    try { await store.loadMoreMixedTracks() } catch { return false }
    return store.mixedTracks.length > before
  },
)
const { active: selecting, keys: selectedKeys, selectedCount, allSelected, busy: batchBusy } = selection

const reordering = ref(false)
const reorderPreparing = ref(false)
const reorderDraft = ref<VutronTrack[]>([])
const reorderList = ref<HTMLElement>()
const draggingEntry = ref('')
let dragState: { entryId: string; pointer: number; x: number; y: number; frame: number; last: number; scroll: Element; controls: Element[]; before: VutronTrack[] } | undefined
let alive = true

const displayedTracks = computed(() => reordering.value ? reorderDraft.value : store.mixedTracks)
const currentEntryId = computed(() => store.playback.track?.mixedPlaylistId === playlist.value?.id ? store.playback.track?.mixedEntryId : undefined)
const firstPlayableTrack = computed(() => store.mixedTracks.find(track => Boolean(track.mixedEntryId) && isPlayable(track)))
const canEditCover = computed(() => Boolean(vutronPlugin.pickPlaylistCover && vutronPlugin.manageMixedPlaylist))
const coverSheetRef = ref<{ handleBack(): boolean }>()
const coverTarget = ref<{ playlist: VutronMixedPlaylist; snapshot: CoverTargetSnapshot }>()
function openCoverSheet() {
  const current = playlist.value
  if (!current || !canEditCover.value) return
  coverTarget.value = {
    playlist: { ...current },
    snapshot: {
      playlistId: current.id,
      name: current.name,
      initialCover: current.coverUrl || '',
      automaticCover: current.customCover ? '' : (current.coverUrl || ''),
      initialCustomCover: Boolean(current.customCover),
      coverPluginId: current.coverPluginId,
      coverAccountScope: current.coverAccountScope,
      coverSourceContext: current.coverSourceContext as PluginContext | undefined,
      revision: current.revision,
    },
  }
}
async function saveMixedCover(cover: string): Promise<boolean> {
  const target = coverTarget.value
  if (!target) return false
  refreshFailedAfterCommit.value = false
  try {
    const result = await store.setMixedPlaylistCover(target.playlist, cover)
    if (result.changed && store.mixedError) refreshFailedAfterCommit.value = true
    else if (result.changed) store.queueNotice = t('mobile.playlistCover.saved')
    return true
  } catch (cause) {
    if (extractErrorCode(cause) === 'MIXED_CONFLICT') await reloadPlaylist()
    throw cause
  }
}

const batchActions = computed<TrackBatchAction[]>(() => [
  { id: 'next', label: t('mobile.trackActions.next') },
  { id: 'append', label: t('mobile.trackActions.append') },
  { id: 'removeMixed', label: t('mobile.mixed.removeSelected'), danger: true },
])

function isPlayable(track: VutronTrack): boolean {
  return !track.mixedAvailability || track.mixedAvailability === 'available' || track.mixedAvailability === 'cached_only'
}

function sourceLabel(track: VutronTrack): string {
  const kind = track.mixedSourceKind
  if (kind === 'netease') return t('mobile.mixed.sourceKind_netease')
  if (kind === 'local') return t('mobile.mixed.sourceKind_local')
  if (kind === 'plugin') return track.pluginId || t('mobile.mixed.sourceKind_plugin')
  return ''
}

function availabilityLabel(track: VutronTrack): string {
  const state = track.mixedAvailability
  if (!state || state === 'available') return ''
  return t(`mobile.mixed.availability_${state}`)
}

function coverFor(track: VutronTrack): string {
  return track.picLocalUri || track.picUrl || ''
}

watch(() => playlist.value?.id, async id => {
  const token = ++progressGen
  reordering.value = false
  reorderPreparing.value = false
  reorderDraft.value = []
  refreshFailedAfterCommit.value = false
  coverTarget.value = undefined
  savedProgress.value = undefined
  if (!id || !vutronPlugin.getPlaylistProgress) return
  try {
    const result = await vutronPlugin.getPlaylistProgress({ scope: 'mixed:device', playlistKey: id })
    if (alive && token === progressGen && playlist.value?.id === id) savedProgress.value = result
  } catch { /* optional progress */ }
}, { immediate: true })

const liveContinueEntry = computed(() => {
  const current = playlist.value
  if (!current) return undefined
  if (store.playback.track?.mixedPlaylistId === current.id && store.playback.track?.mixedEntryId) {
    return { entryId: store.playback.track.mixedEntryId, name: store.playback.title || store.playback.track.name, position: store.playback.position, isLive: true }
  }
  const entryId = savedProgress.value?.mixedEntryId
  if (!entryId) return undefined
  const matched = store.mixedTracks.find(row => row.mixedEntryId === entryId)
  if (matched && !isPlayable(matched)) return undefined
  return { entryId, name: matched?.name || current.name, position: Math.max(0, savedProgress.value?.position || 0), isLive: false }
})

async function resumeSaved() {
  const target = liveContinueEntry.value
  if (!target || continueBusy.value) return
  continueBusy.value = true
  try {
    if (target.isLive) {
      store.navigateTo('player')
      if (!store.playback.playing) await store.resume()
    } else {
      await store.playMixedEntry(target.entryId, target.position)
    }
  } catch { /* mixedError exposed */ }
  finally { continueBusy.value = false }
}

async function playAll() {
  const first = firstPlayableTrack.value
  if (!first) return
  await playEntry(first)
}

async function playEntry(track: VutronTrack) {
  if (!track.mixedEntryId || !isPlayable(track)) return
  try { await store.playMixedEntry(track.mixedEntryId) } catch { /* mixedError exposed */ }
}

async function reloadPlaylist() {
  const current = playlist.value
  if (!current) return
  reordering.value = false
  refreshFailedAfterCommit.value = false
  try {
    await store.loadMixedPlaylists()
    await store.openMixedPlaylist(current.id)
  } catch { /* mixedError exposed */ }
}

async function applyTrackSort(mode: VutronMixedTrackSort, descending = currentSortDescending.value) {
  const current = playlist.value
  if (!current || store.mixedMutationBusy || store.mixedTracksLoading) return
  refreshFailedAfterCommit.value = false
  const nextDesc = mode !== 'custom' && descending
  try {
    const result = await store.setMixedTrackSort(mode, nextDesc)
    if (result.changed && store.mixedError) refreshFailedAfterCommit.value = true
  } catch (cause) {
    if (extractErrorCode(cause) === 'MIXED_CONFLICT') await reloadPlaylist()
  }
}

async function toggleSortDirection() {
  if (currentSortMode.value === 'custom') return
  await applyTrackSort(currentSortMode.value, !currentSortDescending.value)
}

async function deleteThisPlaylist() {
  const current = playlist.value
  if (!current || store.mixedMutationBusy) return
  const choice = await askAction({
    title: t('mobile.mixed.deleteTitle'),
    message: t('mobile.mixed.deleteHint', { name: current.name }),
    confirmLabel: t('mobile.mixed.delete'),
    cancelLabel: t('mobile.management.cancel'),
  })
  if (choice !== 'confirm') return
  try {
    const result = await store.manageMixedPlaylist({ action: 'delete', playlistId: current.id, expectedRevision: current.revision })
    if (result.changed) store.queueNotice = t('mobile.mixed.deleted', { name: current.name })
  } catch (cause) {
    if (extractErrorCode(cause) === 'MIXED_CONFLICT') await reloadPlaylist()
  }
}

async function enterReorderMode() {
  const current = playlist.value
  if (!current || reordering.value || reorderPreparing.value || store.mixedMutationBusy) return
  selection.close()
  refreshFailedAfterCommit.value = false
  reorderPreparing.value = true
  try {
    if ((current.sortMode || 'custom') !== 'custom') {
      const reset = await store.setMixedTrackSort('custom', false)
      if (!alive || store.selectedMixedPlaylist?.id !== current.id) return
      if (reset.changed && store.mixedError) {
        refreshFailedAfterCommit.value = true
        return
      }
      store.queueNotice = t('mobile.mixed.reorderResetCustomHint')
    }
    while (alive && store.mixedHasMore && store.selectedMixedPlaylist?.id === current.id) {
      const before = store.mixedTracks.length
      await store.loadMoreMixedTracks()
      if (store.mixedTracks.length <= before) break
    }
  } catch {
    return
  } finally {
    reorderPreparing.value = false
  }
  if (!alive || store.selectedMixedPlaylist?.id !== current.id || store.mixedHasMore) return
  reorderDraft.value = store.mixedTracks.slice()
  reordering.value = true
}

function cancelReorder() {
  endReorderDrag()
  reordering.value = false
  reorderDraft.value = []
}

function moveEntry(entryId: string, delta: -1 | 1) {
  const list = reorderDraft.value.slice()
  const idx = list.findIndex(row => row.mixedEntryId === entryId)
  const target = idx + delta
  if (idx < 0 || target < 0 || target >= list.length) return
  const [moved] = list.splice(idx, 1)
  list.splice(target, 0, moved!)
  reorderDraft.value = list
}

function onReorderPointerDown(event: PointerEvent, entryId: string) {
  const list = reorderList.value
  if (!list || !reordering.value || !event.isPrimary || event.button !== 0 || dragState) return
  event.preventDefault()
  list.setPointerCapture(event.pointerId)
  draggingEntry.value = entryId
  dragState = { entryId, pointer: event.pointerId, x: event.clientX, y: event.clientY, last: 0, frame: 0,
    scroll: listScrollTarget(list), controls: listControls(list), before: reorderDraft.value.slice() }
  window.addEventListener('blur', abortReorderDrag)
}

function onReorderPointerMove(event: PointerEvent) {
  if (!dragState || dragState.pointer !== event.pointerId) return
  event.preventDefault()
  dragState.x = event.clientX
  dragState.y = event.clientY
  if (!dragState.frame) dragState.frame = requestAnimationFrame(reorderStep)
}

function reorderStep(now: number) {
  const drag = dragState, list = reorderList.value
  if (!drag || !list) return
  drag.frame = 0
  const bounds = listEdge(list, drag.scroll, drag.x, drag.y, drag.controls)
  if (!bounds) return
  const target = document.elementFromPoint(drag.x, bounds.hitY)?.closest<HTMLElement>('[data-mixed-entry-id]')
  if (target && list.contains(target) && target.dataset.mixedEntryId !== drag.entryId) {
    const rows = reorderDraft.value
    const from = rows.findIndex(row => row.mixedEntryId === drag.entryId)
    const to = rows.findIndex(row => row.mixedEntryId === target.dataset.mixedEntryId)
    if (from >= 0 && to >= 0 && from !== to) rows.splice(to, 0, rows.splice(from, 1)[0]!)
  }
  if (!bounds.depth) { drag.last = 0; return }
  const previous = drag.scroll.scrollTop
  const elapsed = drag.last ? Math.min(48, now - drag.last) : 16
  drag.last = now
  drag.scroll.scrollTop += Math.sign(bounds.depth) * Math.max(1, Math.round(Math.abs(bounds.depth) * elapsed * .62))
  if (previous !== drag.scroll.scrollTop) drag.frame = requestAnimationFrame(reorderStep)
}

function endReorderDrag(event?: PointerEvent) {
  const drag = dragState
  if (!drag || (event && event.pointerId !== drag.pointer)) return
  if (drag.frame) {
    cancelAnimationFrame(drag.frame)
    if (event?.type === 'pointerup') { reorderStep(performance.now()); cancelAnimationFrame(drag.frame) }
  }
  window.removeEventListener('blur', abortReorderDrag)
  dragState = undefined
  draggingEntry.value = ''
  if (reorderList.value?.hasPointerCapture(drag.pointer)) reorderList.value.releasePointerCapture(drag.pointer)
}

function abortReorderDrag() {
  if (dragState) reorderDraft.value = dragState.before
  endReorderDrag()
}

async function saveReorder() {
  const current = playlist.value
  if (!current || store.mixedMutationBusy) return
  const entryIds = reorderDraft.value.map(row => row.mixedEntryId!).filter(Boolean)
  try {
    const result = await store.manageMixedPlaylist({
      action: 'reorder',
      playlistId: current.id,
      expectedRevision: current.revision,
      entryIds,
    })
    reordering.value = false
    reorderDraft.value = []
    if (result.changed && store.mixedError) refreshFailedAfterCommit.value = true
    else if (result.changed) store.queueNotice = t('mobile.mixed.reorderSaved')
  } catch (cause) {
    if (extractErrorCode(cause) === 'MIXED_CONFLICT') reordering.value = false
  }
}

async function runBatch(action: string, rows: VutronTrack[]): Promise<boolean> {
  const current = playlist.value
  if (!current || !rows.length) return false
  if (action === 'next' || action === 'append') {
    const playable = rows.filter(isPlayable)
    if (!playable.length) { store.queueNotice = t('mobile.mixed.noValidItems'); return false }
    return store.queueTracks(playable, action)
  }
  if (action === 'removeMixed') {
    const entryIds = rows.map(row => row.mixedEntryId!).filter(Boolean)
    if (!entryIds.length) return false
    const choice = await askAction({
      title: t('mobile.mixed.removeConfirmTitle'),
      message: t('mobile.mixed.removeConfirmHint', { count: entryIds.length, name: current.name }),
      confirmLabel: t('mobile.mixed.removeSelected'),
      cancelLabel: t('mobile.management.cancel'),
    })
    if (choice !== 'confirm') return false
    try {
      const result = await store.manageMixedPlaylist({
        action: 'remove',
        playlistId: current.id,
        expectedRevision: current.revision,
        entryIds,
      })
      if (result.changed) store.queueNotice = t('mobile.mixed.removed', { count: entryIds.length })
      return true
    } catch { return false }
  }
  return false
}

function handleBack(): boolean {
  if (reordering.value) { cancelReorder(); return true }
  if (coverSheetRef.value?.handleBack()) return true
  if (selecting.value) { selection.close(); return true }
  return false
}

onUnmounted(() => { alive = false; endReorderDrag() })
defineExpose({ handleBack })
</script>

<template>
  <section v-if="playlist" class="page playlist-detail-page mixed-playlist-page">
    <div class="playlist-hero mixed-hero">
      <span class="mixed-hero-cover">
        <PluginArtwork v-if="playlist.coverUrl && playlist.coverPluginId" :plugin-id="playlist.coverPluginId" :account-scope="playlist.coverAccountScope" :uri="playlist.coverUrl" :source-context="playlist.coverSourceContext as PluginContext | undefined" eager />
        <CoverImage v-else-if="playlist.coverUrl" :src="playlist.coverUrl" :remote-src="/^https?:/i.test(playlist.coverUrl) ? playlist.coverUrl : undefined" loading="eager" alt="" />
        <span v-else class="mixed-cover-fallback"><OriginalIcon name="list" /></span>
      </span>
      <div class="mixed-hero-copy">
        <div class="eyebrow">{{ $t('mobile.mixed.title') }}</div>
        <h2>{{ playlist.name }}</h2>
        <p>{{ $t('mobile.shellUi.songs', { count: playlist.trackCount }) }}</p>
      </div>
    </div>

    <p v-if="playlist.description" class="setting-note mixed-description">{{ playlist.description }}</p>

    <div class="mixed-primary-bar" v-if="!reordering">
      <button v-if="firstPlayableTrack" type="button" class="primary-button mixed-play-all" :disabled="store.mixedPlaybackBusy" @click="playAll">
        <OriginalIcon name="play" /><span>{{ $t('mobile.mixed.playAll') }}</span>
      </button>
      <div class="mixed-hero-actions">
        <button v-if="canEditCover" type="button" class="secondary-button" :disabled="store.mixedMutationBusy" @click="openCoverSheet">{{ $t('mobile.playlistCover.action') }}</button>
        <button type="button" class="secondary-button" :disabled="store.mixedMutationBusy" @click="openEditMixedPlaylist(playlist)">{{ $t('mobile.mixed.edit') }}</button>
        <button type="button" class="text-button danger-text" :disabled="store.mixedMutationBusy" @click="deleteThisPlaylist">{{ $t('mobile.mixed.delete') }}</button>
      </div>
    </div>

    <div v-if="localizedError" class="inline-error mixed-error-banner" role="alert">
      <span>{{ refreshFailedAfterCommit ? $t('mobile.mixed.refreshFailedHint') : isConflict ? $t('mobile.mixed.conflictHint') : localizedError }}</span>
      <button type="button" class="text-button" @click="reloadPlaylist">{{ $t('mobile.mixed.reload') }}</button>
    </div>

    <button v-if="liveContinueEntry && !reordering" type="button" class="playlist-continue-button secondary-button" :disabled="continueBusy || store.mixedPlaybackBusy" @click="resumeSaved">
      <OriginalIcon name="play" />
      <span>
        <b>{{ $t('mobile.mixed.continuePlay') }}</b>
        <small>{{ $t('mobile.playbackReview.continueHint', { name: liveContinueEntry.name, time: formatTime(liveContinueEntry.position) }) }}</small>
      </span>
    </button>

    <p v-if="reorderPreparing" class="setting-note" role="status">{{ $t('mobile.mixed.reorderLoading') }}</p>
    <p v-else-if="reordering" class="setting-note">{{ $t('mobile.mixed.reorderHint') }}</p>

    <div class="mixed-toolbar" v-if="store.mixedTracks.length">
      <template v-if="reordering">
        <button type="button" class="primary-button" :disabled="store.mixedMutationBusy" @click="saveReorder">{{ $t('mobile.mixed.reorderFinish') }}</button>
        <button type="button" class="text-button" :disabled="store.mixedMutationBusy" @click="cancelReorder">{{ $t('mobile.management.cancel') }}</button>
      </template>
      <template v-else>
        <div v-if="!selecting" class="mixed-sort-controls">
          <AppSelect
            :model-value="currentSortMode"
            :options="sortOptions"
            :label="$t('mobile.mixed.sortLabel')"
            :disabled="store.mixedTracksLoading || store.mixedMutationBusy || reorderPreparing"
            @update:model-value="applyTrackSort($event)"
          />
          <button
            v-if="currentSortMode !== 'custom'"
            type="button"
            class="secondary-button mixed-sort-dir"
            :disabled="store.mixedTracksLoading || store.mixedMutationBusy || reorderPreparing"
            :aria-label="$t(currentSortDescending ? 'mobile.mixed.sortDesc' : 'mobile.mixed.sortAsc')"
            @click="toggleSortDirection"
          >
            <OriginalIcon :name="currentSortDescending ? 'down' : 'up'" />
            <span>{{ $t(currentSortDescending ? 'mobile.mixed.sortDesc' : 'mobile.mixed.sortAsc') }}</span>
          </button>
        </div>
        <div v-if="!selecting" class="mixed-toolbar-actions">
          <button type="button" class="text-button" :disabled="store.mixedTracksLoading || store.mixedMutationBusy" @click="selecting = true">{{ $t('mobile.batch.select') }}</button>
          <button v-if="store.mixedTracks.length > 1" type="button" class="text-button" :disabled="store.mixedTracksLoading || store.mixedMutationBusy || reorderPreparing" @click="enterReorderMode"><OriginalIcon name="sort" />{{ $t('mobile.mixed.reorder') }}</button>
        </div>
      </template>
    </div>

    <TrackSelectionBar v-if="selecting && !reordering" :count="selectedCount" :total="store.mixedTracks.length" :all="allSelected" :busy="batchBusy" :actions="batchActions" @all="selection.selectAll" @close="selection.close" @action="action => selection.run(action, runBatch)" />

    <div v-if="reordering" ref="reorderList" class="track-list mixed-reorder-list" @pointermove="onReorderPointerMove" @pointerup="endReorderDrag" @pointercancel="abortReorderDrag" @lostpointercapture.self="abortReorderDrag" data-no-page-swipe>
      <TransitionGroup name="mixed-row">
      <div v-for="(track, index) in reorderDraft" :key="entryKey(track)" :data-mixed-entry-id="track.mixedEntryId" :class="{ 'is-dragged': draggingEntry === track.mixedEntryId }" class="track-row mixed-track-row">
        <button type="button" class="mixed-drag-handle icon-button" :aria-label="$t('mobile.ordering.move', { name: track.name })" @pointerdown="track.mixedEntryId && onReorderPointerDown($event, track.mixedEntryId)" @keydown.up.prevent="track.mixedEntryId && moveEntry(track.mixedEntryId, -1)" @keydown.down.prevent="track.mixedEntryId && moveEntry(track.mixedEntryId, 1)"><OriginalIcon name="drag" /></button>
        <span class="track-copy">
          <b>{{ track.name }}</b>
          <small>{{ track.artists?.join(' / ') || track.album }}</small>
        </span>
        <div class="mixed-reorder-arrows">
          <button type="button" class="icon-button" :disabled="index === 0" :aria-label="$t('mobile.plugins.moveSourceUp', { name: track.name })" @click="track.mixedEntryId && moveEntry(track.mixedEntryId, -1)"><OriginalIcon name="up" /></button>
          <button type="button" class="icon-button" :disabled="index === reorderDraft.length - 1" :aria-label="$t('mobile.plugins.moveSourceDown', { name: track.name })" @click="track.mixedEntryId && moveEntry(track.mixedEntryId, 1)"><OriginalIcon name="down" /></button>
        </div>
      </div>
      </TransitionGroup>
    </div>

    <div v-else-if="displayedTracks.length" v-range-select="batchBusy || reorderPreparing ? undefined : selection.range.value" class="track-list">
      <WindowedTrackList :items="displayedTracks" :item-key="entryKey" :state-key="trackListStateKey">
        <template #default="{ item: track, index }">
          <div :data-range-key="entryKey(track)" class="track-row mixed-track-row" :class="{ 'track-current': currentEntryId === track.mixedEntryId, 'track-selected': selectedKeys.has(entryKey(track)), unavailable: !isPlayable(track) }" :aria-current="currentEntryId === track.mixedEntryId ? 'true' : undefined" :role="selecting ? 'checkbox' : 'button'" :aria-checked="selecting ? selectedKeys.has(entryKey(track)) : undefined" tabindex="0" v-track-menu="() => !selecting && emit('menu', track)" @click="selecting ? selection.toggle(track) : playEntry(track)" @keydown.enter.self.prevent="selecting ? selection.toggle(track) : playEntry(track)" @keydown.space.self.prevent="selecting ? selection.toggle(track) : playEntry(track)">
            <span v-if="selecting" class="track-selection-check" :class="{ checked: selectedKeys.has(entryKey(track)) }" aria-hidden="true"><OriginalIcon v-if="selectedKeys.has(entryKey(track))" name="check" /></span>
            <span v-else class="track-index">{{ String(index + 1).padStart(2, '0') }}</span>
            <span class="mixed-row-cover">
              <PluginArtwork v-if="track.pluginId && track.picUrl" :plugin-id="track.pluginId" :account-scope="track.pluginAccountScope" :uri="track.picUrl" :source-context="track.pluginSourceContext" size="small" />
              <CoverImage v-else-if="coverFor(track)" :src="coverFor(track)" :remote-src="track.picUrl" size="small" alt="" />
              <span v-else class="cover-fallback"><OriginalIcon name="library" /></span>
            </span>
            <span class="track-copy">
              <b>{{ track.name }}</b>
              <small class="mixed-meta-line">
                <span class="mixed-artist">{{ track.artists?.join(' / ') || track.album }}</span>
                <span v-if="sourceLabel(track)" class="mixed-source-tag">{{ sourceLabel(track) }}</span>
              </small>
              <small v-if="availabilityLabel(track)" class="mixed-status-tag">
                {{ availabilityLabel(track) }}
                <button v-if="track.mixedAvailability === 'source_unavailable'" type="button" class="text-button" @click.stop="emit('openSources')">{{ $t('mobile.mixed.openSources') }}</button>
              </small>
            </span>
            <TrackMenuButton v-if="!selecting" :name="track.name" @open="emit('menu', track)" />
          </div>
        </template>
      </WindowedTrackList>
    </div>

    <div v-else-if="!store.mixedTracksLoading" class="empty-state">{{ $t('mobile.mixed.emptyTracks') }}</div>
    <p v-if="store.mixedTracksLoading && !store.mixedTracks.length" class="setting-note" role="status">{{ $t('mobile.mixed.loading') }}</p>
    <button v-if="store.mixedHasMore && !reordering" type="button" class="load-more-button" :disabled="store.mixedTracksLoading" @click="store.loadMoreMixedTracks()">{{ store.mixedTracksLoading ? $t('mobile.mixed.loading') : $t('mobile.mixed.moreTracks') }}</button>
    <PlaylistCoverSheet ref="coverSheetRef" :open="Boolean(coverTarget)" :target="coverTarget?.snapshot" picker-mode="mixed" :busy="store.mixedMutationBusy" :save="saveMixedCover" @close="coverTarget = undefined" />
  </section>
</template>

<style scoped>
.mixed-hero-cover { width: 72px; height: 72px; flex: 0 0 72px; border-radius: 14px; overflow: hidden; display: grid; place-items: center; background: var(--accent-soft); box-shadow: 0 4px 12px rgb(0 0 0 / 10%); }
.mixed-hero-cover :deep(img), .mixed-hero-cover > .plugin-artwork { width: 100%; height: 100%; object-fit: cover; }
.mixed-cover-fallback { width: 100%; height: 100%; display: grid; place-items: center; color: var(--accent-ink); font-size: 26px; background: linear-gradient(135deg, var(--accent-soft), color-mix(in srgb, var(--accent) 18%, var(--surface))); }
.mixed-hero-copy { min-width: 0; flex: 1 1 0; }
.mixed-description { margin: 8px 2px 10px; }
.mixed-primary-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; margin: 10px 0 12px; }
.mixed-play-all { display: inline-flex; align-items: center; gap: 7px; min-height: 44px; padding-inline: 18px; }
.mixed-hero-actions { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-left: auto; }
.mixed-error-banner { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.mixed-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin: 4px 0 10px; }
.mixed-sort-controls { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
.mixed-sort-controls :deep(.app-select-trigger) { min-height: 36px; padding: 6px 10px; max-width: 150px; }
.mixed-sort-dir { display: inline-flex; align-items: center; gap: 4px; min-height: 36px; padding: 6px 10px; font-size: calc(12px * var(--ui-font-scale, 1)); white-space: nowrap; }
.mixed-toolbar-actions { display: inline-flex; align-items: center; gap: 8px; margin-left: auto; }
.mixed-toolbar .text-button { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.playlist-continue-button { display: flex; align-items: center; gap: 10px; max-width: 100%; min-height: 44px; margin: 6px 0 12px; text-align: left; }
.playlist-continue-button span { min-width: 0; }
.playlist-continue-button b, .playlist-continue-button small { display: block; overflow-wrap: anywhere; }
.playlist-continue-button small { font-size: calc(11px * var(--ui-font-scale, 1)); color: var(--muted); margin-top: 3px; }
.mixed-track-row.unavailable { opacity: .68; }
.mixed-row-cover { width: 42px; height: 42px; flex: 0 0 42px; border-radius: 9px; overflow: hidden; display: grid; place-items: center; background: var(--surface); }
.mixed-row-cover :deep(img), .mixed-row-cover > .plugin-artwork { width: 100%; height: 100%; object-fit: cover; }
.mixed-meta-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.mixed-artist { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.mixed-source-tag { flex: 0 0 auto; display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 6px; background: var(--surface); border: 1px solid var(--line); font-size: calc(10px * var(--ui-font-scale, 1)); line-height: 1.4; }
.mixed-status-tag { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; color: var(--accent); margin-top: 2px; }
.mixed-row-move { transition: transform var(--motion-panel) ease; }
.mixed-reorder-list { overflow-anchor: none; }
.mixed-reorder-list .is-dragged { position: relative; z-index: 1; color: var(--accent-ink); background: var(--accent-soft); box-shadow: var(--shadow); }
.mixed-reorder-list .mixed-row-move:not(.is-dragged) { pointer-events: none; }
@media (prefers-reduced-motion: reduce) { .mixed-row-move { transition: none; } }
.mixed-drag-handle { touch-action: none; cursor: grab; flex-shrink: 0; }
.mixed-reorder-arrows { display: inline-flex; gap: 2px; flex-shrink: 0; }
.danger-text { color: var(--danger); }
</style>
