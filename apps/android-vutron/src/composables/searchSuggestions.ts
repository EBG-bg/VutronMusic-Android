import { computed, ref, shallowRef, watch } from 'vue'
import { createLibraryReadScope } from '../platform/libraryReadRequests'
import { vutronPlugin } from '../platform/vutronPlugin'
import { useAndroidShellStore } from '../stores/androidShell'

export interface SearchSeed {
  name?: string
  title?: string
  artist?: string
  artists?: readonly (string | { name: string })[]
  album?: string | { name: string }
}
interface SearchInput {
  modelValue: string
  scopeKey: string
  items: readonly SearchSeed[]
  netease?: boolean
  offline?: boolean
}
type Kind = 'history' | 'music' | 'search'
interface Suggestion { term: string; kind: Kind; before: string; match: string; after: string }

function normalize(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ')
}

function names(items: readonly SearchSeed[]) {
  const list: string[] = []
  for (const item of items.slice(0, 80)) {
    if (item.name) list.push(item.name)
    if (item.title) list.push(item.title)
    if (item.artist) list.push(item.artist)
    for (const artist of item.artists ?? []) list.push(typeof artist === 'string' ? artist : artist.name)
    if (item.album) list.push(typeof item.album === 'string' ? item.album : item.album.name)
  }
  return list
}

export function useSearchSuggestions(input: SearchInput) {
  const store = useAndroidShellStore()
  const reads = createLibraryReadScope(vutronPlugin, 'search-suggestions')
  const edited = ref('')
  const results = shallowRef<string[]>([])
  const remote = shallowRef<string[]>([])
  // Restoring a draft or checking another provider is not consent to send it.
  const query = computed(() => edited.value === input.modelValue ? normalize(edited.value) : '')
  const catalog = computed(() => input.netease && store.activeTab === 'search' && store.catalogAvailable
    && store.networkConnected && !store.manualLocalOnly)
  function edit(value: string) {
    // The parent discards old results on edit. Keep just the leading names for
    // this source/account so a plugin can suggest them without another read.
    if (input.items.length) results.value = names(input.items)
    edited.value = value
  }
  function dismiss() { edited.value = '' }
  watch(() => input.modelValue, value => {
    if (value !== edited.value) dismiss()
  }, { flush: 'sync' })
  watch([() => input.scopeKey, () => store.activeTab, () => store.profile?.userId,
    () => store.activeMusicSourceId, () => store.catalogAvailable, () => store.networkConnected, () => store.manualLocalOnly], () => {
    dismiss()
    results.value = []
  }, { flush: 'sync' })
  watch(() => catalog.value ? query.value : '', (keywords, _, onCleanup) => {
    remote.value = []
    if (!keywords || keywords.length > 200 || !vutronPlugin.searchSuggestions) return
    const timer = setTimeout(async () => {
      try {
        const reply = await reads.run('hints', requestToken => vutronPlugin.searchSuggestions!({ keywords, requestToken }))
        if (catalog.value && query.value === keywords && Array.isArray(reply.suggestions)) remote.value = reply.suggestions
      } catch { /* Optional read. Older bridges and network failures keep the in-memory matches. */ }
    }, 250)
    onCleanup(() => { clearTimeout(timer); reads.cancel() })
  }, { flush: 'sync' })
  const suggestions = computed(() => {
    const key = query.value.toLowerCase()
    const list: Suggestion[] = []
    if (!key) return list
    const seen = new Set<string>()
    function add(values: readonly string[], kind: Kind, max = 6) {
      for (const value of values) {
        if (list.length >= max) break
        if (typeof value !== 'string') continue
        const term = normalize(value), id = term.toLowerCase(), index = id.indexOf(key)
        if (!term || seen.has(id) || (index < 0 && kind !== 'search')) continue
        seen.add(id)
        list.push({ term, kind, before: index < 0 ? term : term.slice(0, index),
          match: index < 0 ? '' : term.slice(index, index + key.length), after: index < 0 ? '' : term.slice(index + key.length) })
      }
    }
    if (catalog.value) {
      add(store.recentSearches, 'history', 2)
      add(remote.value, 'search')
      add(store.recentSearches, 'history')
    }
    add(results.value, 'music')
    if (input.offline && list.length < 6) add(names(store.localTracks), 'music')
    if (catalog.value && store.onlineAvailable && list.length < 6) {
      const { dailyTracks, artists, albums, playlists } = store.homeData
      for (const group of [dailyTracks, artists, albums, playlists]) {
        if (list.length === 6) break
        add(names(group), 'music')
      }
    }
    return list
  })
  return { suggestions, edit, dismiss }
}
