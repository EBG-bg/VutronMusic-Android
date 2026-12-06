import { ref } from 'vue'
import { vutronPlugin, type VutronTrack } from '../../platform/vutronPlugin'
import type { VutronMixedPlaylist, VutronMixedMutation, VutronMixedMutationResult, VutronMixedTrackSort } from '../../platform/mixedPlaylistTypes'
import { recordPlaylistPlayback } from '../../composables/playlistOrdering'

/** No platform login gate: ownership is local; playback checks each track's source/account. */
export function createMixedLibrary(afterPlay: () => Promise<unknown>) {
  const mixedPlaylists = ref<VutronMixedPlaylist[]>([])
  const selectedMixedPlaylist = ref<VutronMixedPlaylist>()
  const mixedTracks = ref<VutronTrack[]>([])
  const mixedPlaylistsLoading = ref(false)
  const mixedTracksLoading = ref(false)
  const mixedMutationBusy = ref(false)
  const mixedPlaybackBusy = ref(false)
  const mixedHasMore = ref(false)
  const mixedError = ref('')
  let listGeneration = 0, pageGeneration = 0, nextOffset = 0
  function failure(cause: unknown) {
    const value = cause as { code?: string; message?: string }
    mixedError.value = value?.code?.startsWith('MIXED_') ? value.code : value?.message || 'MIXED_OPERATION_FAILED'
  }
  async function loadMixedPlaylists() {
    if (!vutronPlugin.getMixedPlaylists) throw new Error('MIXED_UNSUPPORTED')
    const token = ++listGeneration
    mixedPlaylistsLoading.value = true; mixedError.value = ''
    try {
      const result = await vutronPlugin.getMixedPlaylists()
      if (token === listGeneration) mixedPlaylists.value = result.playlists
    } catch (cause) { if (token === listGeneration) failure(cause); throw cause }
    finally { if (token === listGeneration) mixedPlaylistsLoading.value = false }
  }
  async function openMixedPlaylist(playlistId: string) {
    if (!vutronPlugin.getMixedPlaylistTracks) throw new Error('MIXED_UNSUPPORTED')
    const token = ++pageGeneration
    mixedTracksLoading.value = true; mixedError.value = ''; mixedHasMore.value = false
    try {
      const page = await vutronPlugin.getMixedPlaylistTracks({ playlistId, limit: 80 })
      if (token !== pageGeneration) return
      selectedMixedPlaylist.value = page.playlist; mixedTracks.value = page.tracks
      mixedPlaylists.value = mixedPlaylists.value.map(item => item.id === page.playlist.id ? page.playlist : item)
      mixedHasMore.value = page.hasMore; nextOffset = page.nextOffset
    } catch (cause) { if (token === pageGeneration) failure(cause); throw cause }
    finally { if (token === pageGeneration) mixedTracksLoading.value = false }
  }
  async function loadMoreMixedTracks() {
    const current = selectedMixedPlaylist.value
    if (!current || !mixedHasMore.value || mixedTracksLoading.value || !vutronPlugin.getMixedPlaylistTracks) return
    const token = pageGeneration
    mixedTracksLoading.value = true; mixedError.value = ''
    try {
      const page = await vutronPlugin.getMixedPlaylistTracks({ playlistId: current.id, offset: nextOffset, limit: 80, expectedRevision: current.revision })
      if (token !== pageGeneration) return
      mixedTracks.value = [...mixedTracks.value, ...page.tracks]
      mixedHasMore.value = page.hasMore; nextOffset = page.nextOffset
    } catch (cause) { if (token === pageGeneration) failure(cause); throw cause }
    finally { if (token === pageGeneration) mixedTracksLoading.value = false }
  }
  async function manageMixedPlaylist(options: VutronMixedMutation): Promise<VutronMixedMutationResult> {
    if (!vutronPlugin.manageMixedPlaylist) throw new Error('MIXED_UNSUPPORTED')
    if (mixedMutationBusy.value) throw new Error('MIXED_BUSY')
    mixedMutationBusy.value = true; mixedError.value = ''
    try {
      const result = await vutronPlugin.manageMixedPlaylist(options)
      if (!result.changed) return result
      ++listGeneration; mixedPlaylistsLoading.value = false
      if (result.deletedPlaylistId) {
        mixedPlaylists.value = mixedPlaylists.value.filter(item => item.id !== result.deletedPlaylistId)
        if (selectedMixedPlaylist.value?.id === result.deletedPlaylistId) closeMixedPlaylist()
      } else if (result.playlist) {
        const header = result.playlist
        const known = mixedPlaylists.value.some(item => item.id === header.id)
        mixedPlaylists.value = known ? mixedPlaylists.value.map(item => item.id === header.id ? header : item) : [...mixedPlaylists.value, header]
        if (selectedMixedPlaylist.value?.id === header.id) {
          selectedMixedPlaylist.value = header
          // A committed write remains successful even if reloading the visible page fails.
          try { await openMixedPlaylist(header.id) } catch { /* mixedError exposes refresh failure. */ }
        }
      }
      return result
    } catch (cause) { failure(cause); throw cause }
    finally { mixedMutationBusy.value = false }
  }
  async function playMixedEntry(entryId: string, position?: number) {
    const current = selectedMixedPlaylist.value
    if (!current || !vutronPlugin.playMixedPlaylist) throw new Error('MIXED_NOT_FOUND')
    if (mixedPlaybackBusy.value) return
    mixedPlaybackBusy.value = true; mixedError.value = ''
    try {
      await vutronPlugin.playMixedPlaylist({ playlistId: current.id, expectedRevision: current.revision, entryId, position })
      recordPlaylistPlayback('mixed:device', current.id)
      await afterPlay()
    } catch (cause) { failure(cause); throw cause }
    finally { mixedPlaybackBusy.value = false }
  }
  function closeMixedPlaylist() {
    ++pageGeneration; selectedMixedPlaylist.value = undefined; mixedTracks.value = []
    mixedHasMore.value = false; mixedTracksLoading.value = false; nextOffset = 0
  }
  async function setMixedTrackSort(sortMode: VutronMixedTrackSort, descending = false) {
    const current = selectedMixedPlaylist.value
    if (!current) throw new Error('MIXED_NOT_FOUND')
    const reverse = sortMode !== 'custom' && descending
    if ((current.sortMode || 'custom') === sortMode && Boolean(current.sortDescending) === reverse) return { changed: false }
    return manageMixedPlaylist({ action: 'sort', playlistId: current.id, expectedRevision: current.revision, sortMode, descending: reverse })
  }
  async function setMixedPlaylistCover(playlist: VutronMixedPlaylist, cover: string) {
    return manageMixedPlaylist({ action: 'edit', playlistId: playlist.id, expectedRevision: playlist.revision, cover })
  }
  return { mixedPlaylists, selectedMixedPlaylist, mixedTracks, mixedPlaylistsLoading, mixedTracksLoading,
    mixedMutationBusy, mixedPlaybackBusy, mixedHasMore, mixedError, loadMixedPlaylists,
    openMixedPlaylist, loadMoreMixedTracks, manageMixedPlaylist, playMixedEntry, closeMixedPlaylist, setMixedTrackSort, setMixedPlaylistCover }
}
