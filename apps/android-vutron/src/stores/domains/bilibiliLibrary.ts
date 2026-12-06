import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { createLibraryReadScope, isLibraryReadCancelled } from '../../platform/libraryReadRequests'
import { musicPluginBridge as api } from '../../plugins/bridge'
import { notifyMusicSourcesChanged } from '../../plugins/useMusicSources'
import { pluginItems, pluginParams, playlistArtwork, onPlaylistCoversChanged, publishPlaylistCover, withPlaylistCover,
  type MusicPlugin, type PluginContext, type PluginItem, type PluginResult } from '../../plugins/protocol'
import type { VutronMixedTrackInput } from '../../platform/mixedPlaylistTypes'

export interface BilibiliProfile { userId: string; nickname: string; avatarUrl: string; isVip: boolean; signature: string }
export type BilibiliVisibility = 'all' | 'public' | 'private'

/** Read-only provider state. Networking depends on manual offline mode, never the NetEase login. */
export function createBilibiliLibrary(manualOffline: Ref<boolean>, connected: Ref<boolean>, afterPlay: () => Promise<unknown>) {
  const reads = createLibraryReadScope(api, 'bilibili')
  const bilibiliPlugin = shallowRef<MusicPlugin>(), bilibiliProfile = ref<BilibiliProfile | null>(null), bilibiliLoggedIn = ref(false)
  const bilibiliFavorites = ref<PluginItem[]>([]), bilibiliTracks = ref<PluginItem[]>([]), bilibiliVideoParts = ref<PluginItem[]>([])
  const selectedBilibiliFavorite = ref<PluginItem>(), bilibiliHasMore = ref(false), bilibiliTotal = ref(0)
  const bilibiliLoading = ref(false), bilibiliTracksLoading = ref(false), bilibiliPartsLoading = ref(false), bilibiliBusy = ref(false)
  const bilibiliSessionLoading = ref(false)
  const bilibiliOwnerId = ref(''), bilibiliVisibility = ref<BilibiliVisibility>('all')
  const bilibiliError = ref(''), bilibiliQr = ref<{ url: string; qrcode: string; imageData?: string }>()
  const bilibiliQrStatus = ref<800 | 801 | 802 | 803>(), bilibiliQrLoading = ref(false)
  let generation = 0, sessionRequest = 0, listRequest = 0, pageRequest = 0, partsRequest = 0, qrRequest = 0
  let cursor: PluginContext = {}
  let favoritesKey = '', openingFavorite = ''
  let sessionPromise: Promise<void> | undefined
  let sessionVerifying = false
  function fail(error: unknown) {
    const value = error as { code?: string; message?: string }
    const code = /^\[((?:BILIBILI|PLUGIN)_[A-Z0-9_]+)\]/.exec(value?.message || '')?.[1]
    bilibiliError.value = value?.code || code || value?.message || 'BILIBILI_REQUEST_FAILED'
  }
  function gate() {
    const code = manualOffline.value || !connected.value ? 'BILIBILI_OFFLINE' : !bilibiliPlugin.value?.enabled ? 'PLUGIN_DISABLED' : ''
    if (code) { bilibiliError.value = code; throw new Error(code) }
  }
  function resetBilibiliLibrary() {
    reads.cancel()
    ++generation; ++listRequest; ++pageRequest; ++partsRequest; ++qrRequest
    bilibiliFavorites.value = []; bilibiliTracks.value = []; bilibiliVideoParts.value = []; selectedBilibiliFavorite.value = undefined
    bilibiliHasMore.value = false; bilibiliTotal.value = 0; cursor = {}; bilibiliError.value = ''
    bilibiliQr.value = undefined; bilibiliQrStatus.value = undefined
    bilibiliLoading.value = bilibiliTracksLoading.value = bilibiliPartsLoading.value = bilibiliQrLoading.value = false
    bilibiliOwnerId.value = ''; bilibiliVisibility.value = 'all'; favoritesKey = openingFavorite = ''
  }
  // Cancels library reads only; playback, login and mutations have separate lifetimes.
  function suspendBilibiliRequests() {
    reads.cancel()
    ++generation; ++listRequest; ++pageRequest; ++partsRequest; ++sessionRequest
    sessionPromise = undefined; favoritesKey = openingFavorite = ''
    bilibiliLoading.value = bilibiliTracksLoading.value = bilibiliPartsLoading.value = bilibiliSessionLoading.value = false
    cancelBilibiliQrLogin()
  }
  function closeBilibiliFavorite() {
    reads.cancel('page'); reads.cancel('parts')
    ++pageRequest; ++partsRequest; openingFavorite = ''; cursor = {}
    selectedBilibiliFavorite.value = undefined; bilibiliTracks.value = []; bilibiliVideoParts.value = []
    bilibiliHasMore.value = false; bilibiliTotal.value = 0
    bilibiliTracksLoading.value = bilibiliPartsLoading.value = false
  }
  watch([manualOffline, connected], () => {
    if (manualOffline.value || !connected.value) {
      suspendBilibiliRequests()
    }
  }, { flush: 'sync' })
  onScopeDispose(suspendBilibiliRequests, true)
  onScopeDispose(onPlaylistCoversChanged(changes => {
    const matching = changes.filter(change => change.pluginId === bilibiliPlugin.value?.id && change.accountScope === bilibiliPlugin.value.accountScope)
    if (!matching.length) return
    reads.cancel('list'); reads.cancel('page'); ++listRequest; ++pageRequest
    favoritesKey = openingFavorite = ''
    bilibiliLoading.value = bilibiliTracksLoading.value = false
    for (const change of matching) {
      bilibiliFavorites.value = bilibiliFavorites.value.map(item => String(item.id) === change.playlistId ? withPlaylistCover(item, change.cover) : item)
      if (selectedBilibiliFavorite.value && String(selectedBilibiliFavorite.value.id) === change.playlistId)
        selectedBilibiliFavorite.value = withPlaylistCover(selectedBilibiliFavorite.value, change.cover)
    }
  }), true)
  async function setBilibiliFavoriteCover(item: PluginItem, cover: string) {
    if (bilibiliBusy.value) throw new Error('COVER_BUSY')
    const plugin = bilibiliPlugin.value
    if (!api.setMusicPluginPlaylistCover || !plugin?.enabled || !plugin.accountScope) throw new Error('COVER_UNSUPPORTED')
    if (item.pluginId && item.pluginId !== plugin.id) throw new Error('COVER_INVALID_TARGET')
    if (item.coverAccountScope && item.coverAccountScope !== plugin.accountScope) throw new Error('PLUGIN_ACCOUNT_CHANGED')
    bilibiliBusy.value = true; bilibiliError.value = ''
    try {
      const result = await api.setMusicPluginPlaylistCover({ pluginId: plugin.id, accountScope: plugin.accountScope, playlistId: String(item.id), cover })
      if (result.changed) publishPlaylistCover({ pluginId: plugin.id, accountScope: plugin.accountScope, playlistId: String(item.id), cover: result.cover })
      return result
    } catch (error) { if (bilibiliPlugin.value?.accountScope === plugin.accountScope) fail(error); throw error }
    finally { bilibiliBusy.value = false }
  }
  async function call(method: string, params: PluginContext = {}, offline = false, readSlot?: string): Promise<PluginResult> {
    if (!offline) gate()
    const selected = bilibiliPlugin.value
    if (!selected?.enabled) throw new Error('PLUGIN_DISABLED')
    const invoke = (requestToken?: string) => api.callMusicPlugin({ pluginId: selected.id, accountScope: selected.accountScope, method, params, requestToken })
    const result = await (readSlot ? reads.run(readSlot, invoke) : invoke())
    if (result.code !== 200 && !(method === 'loginQrCodeCheck' && [800, 801, 802, 803].includes(result.code)))
      throw new Error(result.message || 'BILIBILI_REQUEST_' + result.code)
    return result
  }
  function refreshBilibiliSession(verify = false): Promise<void> {
    // Multiple library surfaces mount together; one session hydration is enough.
    if (sessionPromise) {
      const epoch = generation
      return verify && !sessionVerifying ? sessionPromise.then(() => epoch === generation ? refreshBilibiliSession(true) : undefined) : sessionPromise
    }
    sessionVerifying = verify
    const task = readBilibiliSession(verify)
    sessionPromise = task
    void task.finally(() => { if (sessionPromise === task) sessionPromise = undefined }).catch(() => {})
    return task
  }
  async function readBilibiliSession(verify: boolean) {
    const request = ++sessionRequest; bilibiliSessionLoading.value = true; bilibiliError.value = ''
    try {
      const result = await api.listMusicPlugins()
      if (request !== sessionRequest) return
      const plugin = result.plugins.find(row => row.id === 'bilibili')
      if (plugin?.accountScope !== bilibiliPlugin.value?.accountScope || plugin?.enabled !== bilibiliPlugin.value?.enabled) {
        resetBilibiliLibrary(); bilibiliProfile.value = null; bilibiliLoggedIn.value = false
      }
      bilibiliPlugin.value = plugin; notifyMusicSourcesChanged(result.plugins)
      if (request !== sessionRequest) return
      if (!plugin?.enabled) { bilibiliProfile.value = null; bilibiliLoggedIn.value = false; return }
      if (verify) await call('systemPing', {}, false, 'session')
      if (request !== sessionRequest) return
      const state = await call('getAccount', {}, true, 'session')
      if (request !== sessionRequest) return
      bilibiliLoggedIn.value = Boolean(state.loggedIn); bilibiliProfile.value = state.user as BilibiliProfile | null
    } catch (error) { if (request !== sessionRequest || isLibraryReadCancelled(error)) return; fail(error); throw error }
    finally { if (request === sessionRequest) bilibiliSessionLoading.value = false }
  }
  async function setBilibiliEnabled(enabled: boolean) {
    if (bilibiliBusy.value) throw new Error('BILIBILI_BUSY')
    bilibiliBusy.value = true
    try { await api.manageMusicPlugin({ id: 'bilibili', action: enabled ? 'enable' : 'disable' }); await refreshBilibiliSession() }
    catch (error) { fail(error); throw error }
    finally { bilibiliBusy.value = false }
  }
  async function createBilibiliQrLogin() {
    gate()
    const token = ++qrRequest; bilibiliQrLoading.value = true; bilibiliError.value = ''; bilibiliQr.value = undefined
    try {
      const result = await call('loginQrKey'), data = result.data as { url: string; qrcode: string }
      if (token !== qrRequest) return
      bilibiliQr.value = data; bilibiliQrStatus.value = 801
      if (api.renderMusicPluginQr) {
        const image = await api.renderMusicPluginQr({ url: data.url })
        if (token === qrRequest) bilibiliQr.value = { ...data, imageData: image.imageData }
      }
    } catch (error) { if (token === qrRequest) fail(error); throw error }
    finally { if (token === qrRequest) bilibiliQrLoading.value = false }
  }
  async function checkBilibiliQrLogin() {
    if (!bilibiliQr.value || bilibiliQrLoading.value) return
    const token = qrRequest; bilibiliQrLoading.value = true
    try {
      const result = await call('loginQrCodeCheck', { qrcode: bilibiliQr.value.qrcode })
      if (token !== qrRequest) return
      bilibiliQrStatus.value = result.code as 800 | 801 | 802 | 803
      if (result.code === 803) { await refreshBilibiliSession(); bilibiliQrStatus.value = 803 }
      return result.code
    } catch (error) { if (token === qrRequest) fail(error); throw error }
    finally { if (token === qrRequest || bilibiliQrStatus.value === 803) bilibiliQrLoading.value = false }
  }
  function cancelBilibiliQrLogin() { ++qrRequest; bilibiliQr.value = undefined; bilibiliQrStatus.value = undefined; bilibiliQrLoading.value = false }
  async function logoutBilibili() {
    if (bilibiliBusy.value) throw new Error('BILIBILI_BUSY')
    bilibiliBusy.value = true; ++sessionRequest; sessionPromise = undefined; bilibiliSessionLoading.value = false; resetBilibiliLibrary()
    try { await call('doLogout', {}, true); await refreshBilibiliSession() }
    catch (error) { fail(error); throw error }
    finally { bilibiliBusy.value = false }
  }
  async function loadBilibiliFavorites(options: { ownerId?: string; visibility?: BilibiliVisibility } = {}) {
    gate()
    const key = JSON.stringify([options.ownerId || '', options.visibility || 'all'])
    if (bilibiliLoading.value && favoritesKey === key) return
    favoritesKey = key
    const token = ++listRequest, epoch = generation; bilibiliLoading.value = true; bilibiliError.value = ''
    try {
      const result = await call('userPlaylist', options, false, 'list')
      if (token === listRequest && epoch === generation) {
        bilibiliFavorites.value = result.playlists || []
        bilibiliOwnerId.value = options.ownerId || ''; bilibiliVisibility.value = options.visibility || 'all'
      }
    } catch (error) { if (token !== listRequest || epoch !== generation || isLibraryReadCancelled(error)) return; fail(error); throw error }
    finally { if (token === listRequest) bilibiliLoading.value = false }
  }
  async function openBilibiliFavorite(item: PluginItem | string) {
    gate()
    const target = String(typeof item === 'string' ? item : item.id)
    if (bilibiliTracksLoading.value && openingFavorite === target) return
    ++partsRequest; reads.cancel('parts'); bilibiliVideoParts.value = []; bilibiliPartsLoading.value = false
    openingFavorite = target
    const token = ++pageRequest, epoch = generation; bilibiliTracksLoading.value = true; bilibiliError.value = ''
    bilibiliTracks.value = []; selectedBilibiliFavorite.value = undefined; bilibiliHasMore.value = false; bilibiliTotal.value = 0
    try {
      const params = typeof item === 'string' ? { mediaId: item } : pluginParams(item.sourceContext, { id: item.id })
      const result = await call('getPlaylistDetail', params, false, 'page'), detail = result.data as PluginItem
      if (token !== pageRequest || epoch !== generation) return
      selectedBilibiliFavorite.value = detail; bilibiliTracks.value = detail.tracks || []; cursor = detail.sourceContext || {}
      bilibiliFavorites.value = bilibiliFavorites.value.map(row => String(row.id) === String(detail.id) ? { ...row, ...playlistArtwork(detail) } : row)
      bilibiliHasMore.value = cursor.hasMore === true; bilibiliTotal.value = Number(detail.trackCount || 0)
    } catch (error) { if (token !== pageRequest || epoch !== generation || isLibraryReadCancelled(error)) return; fail(error); throw error }
    finally { if (token === pageRequest) bilibiliTracksLoading.value = false }
  }
  async function loadMoreBilibiliTracks() {
    if (!bilibiliHasMore.value || bilibiliTracksLoading.value) return
    gate(); const token = pageRequest, epoch = generation; bilibiliTracksLoading.value = true; bilibiliError.value = ''
    try {
      const result = await call('getPlaylistTracks', pluginParams(cursor), false, 'page')
      if (token !== pageRequest || epoch !== generation) return
      const seen = new Set(bilibiliTracks.value.map(row => String(row.id)))
      bilibiliTracks.value = [...bilibiliTracks.value, ...pluginItems(result.data).filter(row => !seen.has(String(row.id)) && Boolean(seen.add(String(row.id))))]
      cursor = result.sourceContext || {}; bilibiliHasMore.value = result.hasMore === true; bilibiliTotal.value = result.count ?? bilibiliTotal.value
    } catch (error) { if (token !== pageRequest || epoch !== generation || isLibraryReadCancelled(error)) return; fail(error); throw error }
    finally { if (token === pageRequest) bilibiliTracksLoading.value = false }
  }
  async function loadBilibiliVideoParts(track: PluginItem) {
    gate(); const token = ++partsRequest, epoch = generation; bilibiliPartsLoading.value = true; bilibiliVideoParts.value = []; bilibiliError.value = ''
    try {
      const result = await call('getTrackDetail', pluginParams(track.sourceContext, { id: track.id }), false, 'parts')
      if (token === partsRequest && epoch === generation) bilibiliVideoParts.value = pluginItems(result.data)
    } catch (error) { if (token !== partsRequest || epoch !== generation || isLibraryReadCancelled(error)) return; fail(error); throw error }
    finally { if (token === partsRequest) bilibiliPartsLoading.value = false }
  }
  function selection(track: PluginItem) {
    gate()
    if (!bilibiliPlugin.value?.accountScope || track.pluginId !== bilibiliPlugin.value.id) throw new Error('BILIBILI_SOURCE_MISMATCH')
    if (track.playable === false) throw new Error(track.reason || 'BILIBILI_UNAVAILABLE')
    return { pluginId: bilibiliPlugin.value.id, accountScope: bilibiliPlugin.value.accountScope, track }
  }
  async function playBilibiliTrack(track: PluginItem, queue: PluginItem[] = bilibiliTracks.value) {
    if (!api.playMusicPlugin) throw new Error('PLUGIN_UNSUPPORTED')
    if (bilibiliBusy.value) return
    const selected = selection(track); bilibiliBusy.value = true; bilibiliError.value = ''
    try {
      const rows = queue.filter(row => row.playable !== false), index = rows.findIndex(row => row.id === track.id)
      await api.playMusicPlugin({ ...selected, queue: index < 0 ? [track] : rows, index: Math.max(0, index),
        playlistKey: String(selectedBilibiliFavorite.value?.id || ''), playlistName: selectedBilibiliFavorite.value?.name,
        playlistSourceContext: selectedBilibiliFavorite.value?.sourceContext })
      await afterPlay()
    } catch (error) { fail(error); throw error }
    finally { bilibiliBusy.value = false }
  }
  async function queueBilibiliTrack(track: PluginItem, action: 'next' | 'append') {
    if (!api.queueMusicPlugin) throw new Error('PLUGIN_UNSUPPORTED')
    const result = await api.queueMusicPlugin({ ...selection(track), action }); await afterPlay(); return result
  }
  function bilibiliMixedInput(track: PluginItem): VutronMixedTrackInput { return { kind: 'plugin', ...selection(track) } }
  return { bilibiliPlugin, bilibiliProfile, bilibiliLoggedIn, bilibiliFavorites, bilibiliTracks, bilibiliVideoParts,
    bilibiliOwnerId, bilibiliVisibility, suspendBilibiliRequests, closeBilibiliFavorite,
    selectedBilibiliFavorite, bilibiliHasMore, bilibiliTotal, bilibiliLoading, bilibiliTracksLoading, bilibiliPartsLoading,
    bilibiliBusy, bilibiliSessionLoading, bilibiliError, bilibiliQr, bilibiliQrStatus, bilibiliQrLoading, refreshBilibiliSession, setBilibiliEnabled,
    createBilibiliQrLogin, checkBilibiliQrLogin, cancelBilibiliQrLogin, logoutBilibili, loadBilibiliFavorites,
    openBilibiliFavorite, loadMoreBilibiliTracks, loadBilibiliVideoParts, playBilibiliTrack, queueBilibiliTrack, bilibiliMixedInput, resetBilibiliLibrary, setBilibiliFavoriteCover }
}
