import { ref, watch, type Ref } from 'vue'
import {
  vutronPlugin,
  type VutronCacheStatus,
  type VutronLocalTrack,
  type VutronPlaybackState,
  type VutronTrack,
} from '../../platform/vutronPlugin'
import type { ShellTab } from './shellTypes'

export interface ShellCacheOptions {
  playback: Ref<VutronPlaybackState>
  activeTab: Ref<ShellTab>
  cachedTracksVisible?: Readonly<Ref<boolean>>
  onlineAvailable: Ref<boolean>
  error: Ref<string>
  t(key: string): string
  formatError(cause: unknown, fallback: string): string
  /** Resolve the full track object for the current track, for manual caching. */
  resolveCacheTrack(): VutronTrack | undefined
  /** Reload offline playlists after clearing cache. */
  loadOfflinePlaylists(): unknown
}

/** Owns cache status, settings, and cached-track reads. */
export function createShellCache(options: ShellCacheOptions) {
  const { playback, activeTab, onlineAvailable, error, t, formatError, resolveCacheTrack, loadOfflinePlaylists } = options

  // --- Cache status & settings ---------------------------------------------

  const cacheStatus = ref<VutronCacheStatus>({ capacityMb: 2048, usedBytes: 0, trackCount: 0, enabled: true })
  const cacheCapacityMb = ref(2048)
  const artworkCacheCapacityMb = ref(128)
  const cachedTracks = ref<VutronLocalTrack[]>([])
  const rowsVisible = () => activeTab.value === 'library' && (options.cachedTracksVisible?.value ?? true)
  type CacheRead = { revision: number; policyOnly: boolean; includeTracks: boolean; updateInputs: boolean; task?: Promise<void> }
  let cacheStatusRead: CacheRead | undefined
  let usageDue = false
  let rowsDue = false
  let cacheReadRevision = 0
  let cachePollAt = 0
  let cacheWriteTail: Promise<void> | undefined
  const cacheWrites = new Map<string, { value: boolean | number; task: Promise<void> }>()
  function saveCacheSetting(field: 'enabled' | 'libraryAutoCache' | 'capacityMb' | 'artworkCapacityMb', value: boolean | number, write: () => Promise<VutronCacheStatus>, failure: string): Promise<void> {
    const previous = cacheWrites.get(field)
    if (previous?.value === value) return previous.task
    if (!previous && cacheStatus.value[field] === value) return Promise.resolve()
    ++cacheReadRevision
    // Setters return the whole cache status, so even different fields must
    // settle in request order before their snapshots can be published.
    const task = Promise.resolve(cacheWriteTail).then(write).then(status => {
      cacheStatus.value = status
      // A newer policy poll may already be waiting for this write to finish.
      usageDue = cacheStatusRead?.revision === cacheReadRevision && cacheStatusRead.policyOnly
    }).catch(cause => { error.value = formatError(cause, t(failure)) }).finally(() => {
      if (cacheWrites.get(field)?.task === task) cacheWrites.delete(field)
      if (cacheWriteTail === task) cacheWriteTail = undefined
    })
    cacheWriteTail = task
    cacheWrites.set(field, { value, task })
    return task
  }

  function loadCacheStatus(updateInputs = true, includeTracks = true) {
    return requestCacheStatus(updateInputs, includeTracks, false)
  }

  async function requestCacheStatus(updateInputs: boolean, includeTracks: boolean, policyOnly: boolean) {
    if (cacheStatusRead?.revision === cacheReadRevision) {
      if (!cacheStatusRead.policyOnly || policyOnly) {
        cacheStatusRead.includeTracks ||= includeTracks
        cacheStatusRead.updateInputs ||= updateInputs
        return cacheStatusRead.task
      }
      // A policy poll cannot serve a full read. Supersede it immediately.
      ++cacheReadRevision
    }
    if (policyOnly) usageDue = true
    const read: CacheRead = { revision: cacheReadRevision, policyOnly, includeTracks, updateInputs }
    cacheStatusRead = read
    read.task = readCacheStatus(read)
    return read.task
  }

  async function readCacheStatus(read: CacheRead) {
    const { revision } = read
    const audioInput = cacheCapacityMb.value, artworkInput = artworkCacheCapacityMb.value
    try {
      if (!vutronPlugin.getCacheStatus) return
      if (cacheWriteTail) await cacheWriteTail
      if (revision !== cacheReadRevision) return
      const status = read.policyOnly
        ? await vutronPlugin.getCacheStatus({ policyOnly: true })
        : await vutronPlugin.getCacheStatus()
      if (revision !== cacheReadRevision) return
      if (status.policyOnly) {
        const { libraryAutoCache, artworkFull } = status
        const previous = cacheStatus.value
        if (previous.libraryAutoCache !== libraryAutoCache || previous.artworkFull !== artworkFull) {
          cacheStatus.value = { ...previous, libraryAutoCache, artworkFull }
        }
        return
      }
      cacheStatus.value = status
      usageDue = false
      if (read.updateInputs) {
        if (cacheCapacityMb.value === audioInput) cacheCapacityMb.value = status.capacityMb
        if (artworkCacheCapacityMb.value === artworkInput && status.artworkCapacityMb !== undefined) artworkCacheCapacityMb.value = status.artworkCapacityMb
      }
      if ((read.includeTracks || rowsDue && rowsVisible()) && vutronPlugin.getCachedTracks) {
        const cached = await vutronPlugin.getCachedTracks()
        if (revision === cacheReadRevision) {
          cachedTracks.value = cached.tracks ?? []
          rowsDue = false
        }
      }
    } catch (cause) {
      if (revision === cacheReadRevision) error.value = formatError(cause, t('mobile.runtimeText.cacheStatusReadFailed'))
    } finally {
      if (cacheStatusRead === read) cacheStatusRead = undefined
    }
  }

  function refreshCacheAfterMutation(includeTracks = true): Promise<void> {
    // A confirmed cache mutation needs a snapshot taken after it. Do not drop
    // that refresh behind an older poll, or lose its requested audio rows.
    const readTracks = includeTracks || cacheStatusRead?.includeTracks === true
    ++cacheReadRevision
    cacheStatusRead = undefined
    return loadCacheStatus(false, readTracks)
  }

  async function setAutomaticCache(enabled: boolean) {
    if (!vutronPlugin.setCacheEnabled) return
    await saveCacheSetting('enabled', enabled, () => vutronPlugin.setCacheEnabled!({ enabled }), 'mobile.runtimeText.autoCacheSaveFailed')
  }

  async function setLibraryAutomaticCache(enabled: boolean) {
    if (!vutronPlugin.setLibraryAutoCache) return
    await saveCacheSetting('libraryAutoCache', enabled, () => vutronPlugin.setLibraryAutoCache!({ enabled }), 'mobile.runtimeText.autoCacheSaveFailed')
  }

  async function setCacheCapacity() {
    if (!vutronPlugin.setCacheCapacity) return
    const capacityMb = cacheCapacityMb.value
    await saveCacheSetting('capacityMb', capacityMb, () => vutronPlugin.setCacheCapacity!({ capacityMb }), 'mobile.runtimeText.cacheCapacitySaveFailed')
  }

  async function setArtworkCacheCapacity() {
    if (!vutronPlugin.setArtworkCacheCapacity) return
    const capacityMb = artworkCacheCapacityMb.value
    await saveCacheSetting('artworkCapacityMb', capacityMb, () => vutronPlugin.setArtworkCacheCapacity!({ capacityMb }), 'mobile.runtimeText.artworkCapacitySaveFailed')
  }

  async function cacheCurrent() {
    if (!onlineAvailable.value || !vutronPlugin.cacheTrack || !playback.value.trackId) return
    const track = resolveCacheTrack()
    if (!track) return
    try { await vutronPlugin.cacheTrack({ track }); await refreshCacheAfterMutation() }
    catch (cause) { error.value = formatError(cause, t('mobile.runtimeText.trackCacheFailed')) }
  }

  async function clearCache() {
    if (!vutronPlugin.clearCache) return
    try { await vutronPlugin.clearCache(); await Promise.all([refreshCacheAfterMutation(), loadOfflinePlaylists()]) }
    catch (cause) { error.value = formatError(cause, t('mobile.runtimeText.cacheClearFailed')) }
  }

  /** Cache-status poll hook for the playback poller (settings/library tabs, 5s throttle). */
  function pollCacheStatus() {
    if (!['settings', 'library'].includes(activeTab.value)) return
    const now = Date.now()
    if (now - cachePollAt < 5000) return
    cachePollAt = now
    rowsDue = true
    // Only automatic playlist caching needs these flags outside the cache pane.
    // A full startup read advertises support. Keep old bridges on the full path.
    const policyOnly = activeTab.value === 'library' && !rowsVisible() && cacheStatus.value.policyOnly === false
    void requestCacheStatus(false, false, policyOnly)
  }

  // Catch up once after a skipped poll. Recheck visibility after the usage read
  // so a quick exit can still avoid enumerating the cached files.
  if (options.cachedTracksVisible) watch([activeTab, options.cachedTracksVisible], () => {
    const needsUsage = activeTab.value === 'settings' && usageDue
    if (!needsUsage && !(rowsDue && rowsVisible())) return
    cachePollAt = Date.now()
    void loadCacheStatus(false, false)
  })

  /** Prevent an older native cache read from applying after logout. */
  function bumpCacheReadRevision(): void { ++cacheReadRevision }

  return {
    cacheStatus, cacheCapacityMb, artworkCacheCapacityMb, cachedTracks,
    loadCacheStatus, refreshCacheAfterMutation, setAutomaticCache, setLibraryAutomaticCache, setCacheCapacity, setArtworkCacheCapacity,
    cacheCurrent, clearCache, pollCacheStatus,
    bumpCacheReadRevision,
  }
}
