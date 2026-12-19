import { computed, onScopeDispose, reactive, ref, shallowReactive, shallowRef, toRaw, watch, type Ref } from 'vue'
import type { useAndroidShellStore } from '../stores/androidShell'
import { vutronPlugin, type VutronTrack } from '../platform/vutronPlugin'
import { musicPluginBridge } from '../plugins/bridge'
import { hasPluginMethod, pluginItems, pluginParams, type MusicPlugin, type PluginContext, type PluginItem } from '../plugins/protocol'
import { createLibraryReadScope, isLibraryReadCancelled } from '../platform/libraryReadRequests'
import { extractErrorCode, localizeBilibiliError, localizePluginError } from '../platform/featureErrors'
import { translate as t } from '../platform/i18n'
import { useTrackSearch } from './libraryPresentation'
import { trackKey } from './localTrackOrdering'

export type PlatformSearchSort = 'platform' | 'title' | 'artist' | 'duration'
export interface PlatformSearchSource {
  id: string; name: string; subtitle?: string; pluginId?: string; baseId?: string; accountScope?: string
}
export interface PlatformSearchRow {
  key: string; sourceId: string; sourceName: string; id: string; title: string; artist: string
  duration: number; cover?: string; playable: boolean; reason?: string; subtitle?: string
  pluginId?: string; accountScope?: string; sourceContext?: PluginContext
  native?: VutronTrack; plugin?: PluginItem
}

type Hit = PlatformSearchRow
interface Page {
  items: Hit[]
  next: number
  cursor?: PluginContext
  loading: boolean
  error: string
}
type Shell = ReturnType<typeof useAndroidShellStore>
const localPageSize = 60
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Changing the selection alone never sends a query to a new provider. */
export function usePlatformSearch(store: Shell, plugins: Readonly<Ref<readonly MusicPlugin[]>>) {
  const draft = ref(''), submitted = ref(''), sort = ref<PlatformSearchSort>('platform')
  const initialPluginDraft = ref<string>()
  const order = ref<string[]>([]), choices = ref<string[]>([])
  const nativeReads = createLibraryReadScope(vutronPlugin, 'catalog-search')
  const pluginReads = createLibraryReadScope(musicPluginBridge, 'platform-search')
  const pages = shallowReactive(new Map<string, Page>())
  const partsKey = ref(''), partsRows = shallowRef<Hit[]>([]), partsLoading = ref(false), partsError = ref('')
  let revision = 0, partsRevision = 0
  const offline = computed(() => !store.networkConnected || store.manualLocalOnly)
  const available = computed(() => {
    const result: PlatformSearchSource[] = []
    if (offline.value) return result
    if (store.catalogAvailable) result.push({ id: 'netease', name: t('mobile.shellUi.neteaseMusic') })
    for (const plugin of plugins.value) {
      const baseId = plugin.baseId || plugin.id
      if (plugin.type === 'local' || plugin.id === 'local' || baseId === 'local' || !hasPluginMethod(plugin, 'search') || plugin.installed === false) continue
      if (plugin.status === 'logout' && ['emby', 'jellyfin', 'navidrome'].includes(baseId)) continue
      result.push({ id: 'plugin:' + plugin.id, name: plugin.name, pluginId: plugin.id, baseId, accountScope: plugin.accountScope })
    }
    return result
  })
  const sources = computed(() => {
    const byId = new Map(available.value.map(item => [item.id, item]))
    return [...new Set([...order.value, ...byId.keys()])].flatMap(id => byId.get(id) || [])
  })
  function selection(list: PlatformSearchSource[]) {
    const current = list.filter(source => choices.value.includes(source.id)).map(item => item.id)
    if (current.length) return current
    const preferred = store.activeMusicSourceId ? 'plugin:' + store.activeMusicSourceId : 'netease'
    const fallback = list.find(source => source.id === preferred) ?? list[0]
    return fallback ? [fallback.id] : []
  }
  const selected = computed(() => selection(sources.value))
  // A search page already on screen when connectivity drops can still filter
  // the device library. This target never participates in source selection.
  const chosen = computed<PlatformSearchSource[]>(() => offline.value
    ? [{ id: 'local', name: t('mobile.runtimeText.localMusic') }]
    : sources.value.filter(source => selected.value.includes(source.id)))
  const scopeKey = computed(() => JSON.stringify(chosen.value.map(source => [source.id, source.accountScope])))
  const single = computed(() => !offline.value && chosen.value.length === 1 ? chosen.value[0] : undefined)
  const aggregate = computed(() => !single.value || single.value.pluginId === 'bilibili'
    || Boolean(single.value.pluginId && single.value.pluginId !== store.activeMusicSourceId))
  const loadingIds = computed(() => chosen.value.filter(source => pages.get(source.id)?.loading).map(source => source.id))
  const loading = computed(() => loadingIds.value.length > 0)
  const more = computed(() => chosen.value.some(({ id }) => {
    const page = pages.get(id)
    return page && page.next > 0 && !page.error
  }))
  const errors = computed(() => chosen.value.flatMap(({ id, name }) => {
    const message = pages.get(id)?.error
    return message ? [{ id, name, message }] : []
  }))
  const rows = computed(() => {
    const list = chosen.value.flatMap(source => pages.get(source.id)?.items || [])
    const field = sort.value
    if (field === 'platform') return list
    if (field === 'duration') return list.sort((a, b) => (a.duration || Infinity) - (b.duration || Infinity))
    return list.sort((a, b) => collator.compare(a[field], b[field]))
  })
  function resetParts() {
    ++partsRevision
    partsKey.value = ''; partsRows.value = []; partsLoading.value = false; partsError.value = ''
  }
  function closeParts() { pluginReads.cancel('parts'); resetParts() }
  function cancel(clear = false) {
    ++revision
    nativeReads.cancel(); pluginReads.cancel(); resetParts()
    if (clear) { pages.clear(); submitted.value = '' }
    else for (const [id, page] of pages) if (page.loading) pages.set(id, { ...page, loading: false })
  }
  function resetSelection() {
    cancel(true); draft.value = ''; choices.value = []; initialPluginDraft.value = undefined
  }
  watch(() => store.activeMusicSourceId, resetSelection, { flush: 'sync' })
  watch(offline, resetSelection, { flush: 'sync' })
  watch(() => store.profile?.userId, () => {
    resetSelection(); order.value = []; sort.value = 'platform'
  }, { flush: 'sync' })
  watch(available, (current, previous) => {
    const selectedIds = selection(previous)
    if (previous.some(item => selectedIds.includes(item.id) && !current.some(s => s.id === item.id && s.accountScope === item.accountScope))) {
      resetSelection()
    }
  }, { flush: 'sync' })
  watch(() => store.activeTab, tab => {
    if (tab !== 'search') { cancel(); initialPluginDraft.value = undefined }
  }, { flush: 'sync' })
  onScopeDispose(() => cancel(true))

  function toggle(id: string) {
    if (!available.value.some(item => item.id === id)) return
    const next = selected.value.includes(id) ? selected.value.filter(value => value !== id) : [...selected.value, id]
    if (!next.length) return
    const text = single.value?.id === 'netease' ? store.searchKeywords : draft.value
    cancel(true)
    const only = next.length === 1 ? available.value.find(s => s.id === next[0]) : undefined
    if (only && (only.pluginId || '') !== store.activeMusicSourceId)
      store.selectMusicSource(only.pluginId || '', 'search')
    choices.value = next
    draft.value = text
    initialPluginDraft.value = only?.pluginId && only.pluginId !== 'bilibili' ? text : undefined
    if (only?.id === 'netease') store.updateSearchDraft(text)
  }
  function move(id: string, delta: -1 | 1) {
    const ids = sources.value.map(source => source.id), i = ids.indexOf(id)
    if (i < 0 || i + delta < 0 || i + delta >= ids.length) return
    ids.splice(i, 1); ids.splice(i + delta, 0, id)
    order.value = ids
  }
  function setSort(value: PlatformSearchSort) { sort.value = value }
  function updateDraft(value: string) {
    initialPluginDraft.value = undefined
    draft.value = value
    if (submitted.value && value.trim() !== submitted.value) cancel(true)
  }
  const localMatches = useTrackSearch(computed(() => store.localTracks), computed(() => submitted.value.toLowerCase()))
  function nativeHit(source: PlatformSearchSource, track: VutronTrack): Hit {
    return {
      sourceId: source.id, sourceName: source.name, id: String(track.id),
      key: JSON.stringify([source.id, trackKey(track), track.cueTrackNo]),
      title: track.name, artist: track.artists?.join(' / ') || '', duration: track.duration || 0,
      cover: track.picLocalUri || track.picUrl, playable: !track.missingLocal, native: track,
    }
  }
  function pluginHit(source: PlatformSearchSource, track: PluginItem): Hit {
    if (track.pluginId && track.pluginId !== source.pluginId) throw new Error('PLUGIN_INVALID_RESPONSE')
    return {
      sourceId: source.id, sourceName: source.name, id: String(track.id),
      key: JSON.stringify([source.id, source.accountScope, track.id]),
      title: track.name, artist: track.artists?.map(item => item.name).join(' / ') || '', duration: track.duration || 0,
      cover: track.picUrl || track.album?.picUrl, playable: track.playable !== false, reason: track.reason,
      pluginId: source.pluginId, accountScope: source.accountScope, sourceContext: track.sourceContext, plugin: track,
    }
  }
  function describe(source: PlatformSearchSource, cause: unknown) {
    const code = extractErrorCode(cause)
    if (source.pluginId === 'bilibili' && /^(BILIBILI|REQUEST|PLUGIN)_/.test(code)) return localizeBilibiliError(code)
    if (['REQUEST_TIMEOUT', 'REQUEST_BUSY', 'PLUGIN_DISABLED', 'PLUGIN_UNSUPPORTED', 'PLUGIN_OFFLINE'].includes(code)) return localizePluginError(code)
    return t('mobile.runtimeText.searchFailed')
  }
  async function read(source: PlatformSearchSource, state: Page, keywords: string) {
    const page = state.next
    if (source.id === 'local') {
      const end = page * localPageSize
      const items = localMatches.value.slice(end - localPageSize, end).map(track => nativeHit(source, track))
      return { items, next: localMatches.value.length > end ? page + 1 : 0 }
    }
    if (source.id === 'netease') {
      if (!vutronPlugin.search || !store.catalogAvailable) throw new Error('PLUGIN_UNSUPPORTED')
      const value = await nativeReads.run(source.id, requestToken => vutronPlugin.search!({ category: 'tracks', keywords, page, requestToken }))
      return { items: (value.items as VutronTrack[]).map(track => nativeHit(source, track)), next: value.nextPage }
    }
    const result = await pluginReads.run(source.id, requestToken => musicPluginBridge.callMusicPlugin({
      pluginId: source.pluginId!, accountScope: source.accountScope, requestToken, method: 'search',
      params: pluginParams(state.cursor, { keywords, tab: 'tracks', reset: page === 1, page: state.cursor?.page ?? page }),
    }))
    if (result.code !== 200) throw new Error(result.message || 'PLUGIN_REQUEST_FAILED')
    const items = pluginItems(result.data ?? result.songs).map(track => pluginHit(source, track))
    const cursor = result.sourceContext || {}
    const hasMore = result.hasMore ?? (typeof cursor.hasMore === 'boolean' ? cursor.hasMore
      : result.count !== undefined && result.count >= 0 ? result.count > state.items.length + items.length : Object.keys(cursor).length > 0)
    return { items, cursor, next: items.length && hasMore ? page + 1 : 0 }
  }
  async function batch(sources: PlatformSearchSource[]) {
    const epoch = revision, keywords = submitted.value
    if (!keywords || store.activeTab !== 'search' || !aggregate.value) return
    const pending = sources.filter(source => !pages.get(source.id)?.loading)
    for (const source of pending) {
      const previous = pages.get(source.id) ?? { items: [], next: 1 }
      pages.set(source.id, { ...previous, loading: true, error: '' })
    }
    async function worker() {
      while (epoch === revision && pending.length) {
        const source = pending.shift()!, state = pages.get(source.id)!
        try {
          const result = await read(source, state, keywords)
          if (epoch !== revision || pages.get(source.id) !== state) return
          const seen = new Set(state.items.map(row => row.key))
          const added = result.items.filter(row => {
            if (seen.has(row.key)) return false
            seen.add(row.key)
            return true
          })
          pages.set(source.id, { ...result, items: [...state.items, ...added], loading: false, error: '', next: added.length ? result.next : 0 })
        } catch (cause) {
          if (epoch !== revision || pages.get(source.id) !== state) return
          pages.set(source.id, { ...state, loading: false, error: isLibraryReadCancelled(cause) ? '' : describe(source, cause) })
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, worker))
  }
  async function submit() {
    if (!draft.value.trim() || !aggregate.value || !chosen.value.length || store.activeTab !== 'search') return
    if (loading.value && submitted.value === draft.value.trim()) return
    cancel(true)
    submitted.value = draft.value.trim()
    await batch(chosen.value)
  }
  function retry(id: string) { return batch(chosen.value.filter(s => s.id === id && pages.get(id)?.error)) }
  function loadMore() { return batch(chosen.value.filter(s => pages.get(s.id)?.next && !pages.get(s.id)?.error)) }
  async function parts(row: PlatformSearchRow) {
    const previous = partsKey.value, retry = Boolean(partsError.value)
    closeParts()
    const source = chosen.value.find(item => item.id === row.sourceId)
    if (previous === row.key && !retry || source?.pluginId !== 'bilibili' || !rows.value.includes(toRaw(row))) return
    partsKey.value = row.key; partsLoading.value = true
    const epoch = partsRevision
    try {
      const result = await pluginReads.run('parts', requestToken => musicPluginBridge.callMusicPlugin({
        pluginId: 'bilibili', accountScope: source.accountScope, method: 'getTrackDetail',
        params: pluginParams(row.sourceContext, { id: row.id }), requestToken,
      }))
      if (epoch !== partsRevision) return
      const tracks = pluginItems(result.data)
      if (result.code !== 200 || !tracks.length) throw new Error('BILIBILI_UNAVAILABLE')
      partsRows.value = tracks.map(track => pluginHit(source, track))
    } catch (cause) {
      if (epoch === partsRevision && !isLibraryReadCancelled(cause)) partsError.value = describe(source, cause)
    } finally { if (epoch === partsRevision) partsLoading.value = false }
  }
  async function activate(row: PlatformSearchRow, action?: 'next' | 'append') {
    const list = partsRows.value.includes(toRaw(row)) ? partsRows.value : rows.value
    const hit = list.find(item => item === toRaw(row))
    if (!hit?.playable || store.activeTab !== 'search') return
    const same = list.filter(item => item.playable && item.sourceId === hit.sourceId)
    if (hit.plugin && hit.pluginId) {
      const value = { pluginId: hit.pluginId, accountScope: hit.accountScope, track: hit.plugin,
        queue: same.map(item => item.plugin!), sourceMethod: 'search' }
      if (action) await store.queuePlugin(value, action)
      else await store.playPlugin(value)
    } else if (hit.native) {
      if (action) await store.queueTracks([hit.native], action)
      else await store.play(hit.native, hit.sourceId === 'local' ? 'local:folder' : undefined, same.map(item => item.native!))
    }
  }
  return reactive({
    sources, selected, single, aggregate, offline, scopeKey, toggle, move, sort, setSort, draft, initialPluginDraft, updateDraft, submitted,
    rows, errors, loadingIds, loading, more, submit, retry, loadMore, parts, partsKey, partsRows, partsLoading, partsError,
    closeParts, play: (row: PlatformSearchRow) => activate(row), queue: (row: PlatformSearchRow, action: 'next' | 'append') => activate(row, action),
  })
}
export type PlatformSearch = ReturnType<typeof usePlatformSearch>
