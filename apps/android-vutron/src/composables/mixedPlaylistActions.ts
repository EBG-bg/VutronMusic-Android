import { ref } from 'vue'
import type { VutronMixedPlaylist, VutronMixedTrackInput } from '../platform/mixedPlaylistTypes'
import type { VutronTrack } from '../platform/vutronPlugin'
import type { MusicPlugin, PluginItem } from '../plugins/protocol'
import { musicPluginBridge } from '../plugins/bridge'
import { translate as t } from '../platform/i18n'
import { extractErrorCode, localizeMixedError } from '../platform/featureErrors'
import { useAndroidShellStore } from '../stores/androidShell'

export type MixedPlaylistDialogState =
  | { kind: 'create'; pendingItems?: VutronMixedTrackInput[]; itemLabel?: string }
  | { kind: 'edit'; playlist: VutronMixedPlaylist }
  | { kind: 'add'; items: VutronMixedTrackInput[]; itemLabel: string }

const dialogState = ref<MixedPlaylistDialogState>()
const dialogBusy = ref(false)
const dialogError = ref('')

export function useMixedPlaylistDialog() {
  return { dialogState, dialogBusy, dialogError }
}

export function closeMixedPlaylistDialog() {
  if (dialogBusy.value) return
  dialogError.value = ''
  dialogState.value = undefined
}

export function openCreateMixedPlaylist(pendingItems?: VutronMixedTrackInput[], itemLabel?: string) {
  dialogError.value = ''
  dialogState.value = { kind: 'create', pendingItems, itemLabel }
}

export function openEditMixedPlaylist(playlist: VutronMixedPlaylist) {
  dialogError.value = ''
  dialogState.value = { kind: 'edit', playlist }
}

export async function openAddToMixedPlaylist(items: VutronMixedTrackInput[], itemLabel?: string) {
  const store = useAndroidShellStore()
  if (!items.length) {
    store.queueNotice = t('mobile.mixed.noValidItems')
    return
  }
  dialogError.value = ''
  const label = itemLabel || (items.length > 1
    ? t('mobile.common.tracks', { count: items.length })
    : items[0]!.kind === 'track' ? items[0]!.track.name : items[0]!.track.name)
  dialogState.value = { kind: 'add', items, itemLabel: label }
  if (!store.mixedPlaylists.length && !store.mixedPlaylistsLoading) {
    try { await store.loadMixedPlaylists() } catch (cause) { dialogError.value = localizeMixedError(cause) }
  }
}

function resolveScope(pluginId: string, explicitScope: string | undefined, plugins: readonly MusicPlugin[]): string {
  if (explicitScope?.trim()) return explicitScope.trim()
  return plugins.find(row => row.id === pluginId)?.accountScope || ''
}

/** Resolve exact track input without inheriting an unrelated host plugin's accountScope. */
export async function mixedInputFromTrack(track: VutronTrack, plugins?: readonly MusicPlugin[]): Promise<VutronMixedTrackInput | undefined> {
  if (track.missingLocal) return undefined
  if (track.pluginId && track.pluginTrack) {
    const pluginId = String((track.pluginTrack as { pluginId?: string }).pluginId || track.pluginId)
    let sourceList = plugins
    if (!sourceList && !track.pluginAccountScope) {
      try { sourceList = (await musicPluginBridge.listMusicPlugins()).plugins } catch { sourceList = [] }
    }
    const accountScope = resolveScope(pluginId, track.pluginAccountScope, sourceList ?? [])
    if (!accountScope) return undefined
    return { kind: 'plugin', pluginId, accountScope, track: track.pluginTrack as unknown as PluginItem }
  }
  if (!track.id && !track.localUri && !track.localPath) return undefined
  return { kind: 'track', track }
}

export async function mixedInputsFromTracks(tracks: readonly VutronTrack[], plugins?: readonly MusicPlugin[]): Promise<VutronMixedTrackInput[]> {
  let sourceList = plugins
  if (!sourceList && tracks.some(track => Boolean(track.pluginId && !track.pluginAccountScope))) {
    try { sourceList = (await musicPluginBridge.listMusicPlugins()).plugins } catch { sourceList = [] }
  }
  const results = await Promise.all(tracks.map(track => mixedInputFromTrack(track, sourceList)))
  return results.filter((item): item is VutronMixedTrackInput => Boolean(item))
}

export function mixedInputFromPluginItem(item: PluginItem, hostPluginId: string, plugins: readonly MusicPlugin[]): VutronMixedTrackInput | undefined {
  if (item.playable === false) return undefined
  const realPluginId = item.pluginId || hostPluginId
  const accountScope = resolveScope(realPluginId, undefined, plugins)
  if (!realPluginId || !accountScope) return undefined
  return { kind: 'plugin', pluginId: realPluginId, accountScope, track: item }
}

export function mixedInputsFromPluginItems(items: readonly PluginItem[], hostPluginId: string, plugins: readonly MusicPlugin[]): VutronMixedTrackInput[] {
  return items
    .map(item => mixedInputFromPluginItem(item, hostPluginId, plugins))
    .filter((entry): entry is VutronMixedTrackInput => Boolean(entry))
}

export async function submitCreateMixedPlaylist(name: string, description: string, items?: VutronMixedTrackInput[], cover?: string): Promise<boolean> {
  const store = useAndroidShellStore()
  const trimmed = name.trim()
  if (!trimmed || dialogBusy.value) return false
  dialogBusy.value = true
  dialogError.value = ''
  try {
    const result = await store.manageMixedPlaylist({
      action: 'create',
      name: trimmed,
      description: description.trim() || undefined,
      ...(items?.length ? { items } : {}),
      ...(cover !== undefined ? { cover } : {}),
    })
    dialogError.value = ''
    dialogState.value = undefined
    if (result.changed && store.mixedError) {
      store.queueNotice = t('mobile.mixed.refreshFailedHint')
    } else if (items?.length) {
      const added = result.added ?? items.length
      const duplicates = result.duplicates ?? 0
      store.queueNotice = duplicates > 0
        ? t('mobile.mixed.createdWithDuplicates', { name: trimmed, added, duplicates })
        : t('mobile.mixed.createdWithTracks', { name: trimmed, added })
    } else {
      store.queueNotice = t('mobile.mixed.created', { name: trimmed })
    }
    return true
  } catch (cause) {
    dialogError.value = localizeMixedError(cause)
    return false
  } finally {
    dialogBusy.value = false
  }
}

export async function submitEditMixedPlaylist(playlist: VutronMixedPlaylist, name: string, description: string, cover?: string): Promise<boolean> {
  const store = useAndroidShellStore()
  const trimmed = name.trim()
  if (!trimmed || dialogBusy.value) return false
  dialogBusy.value = true
  dialogError.value = ''
  try {
    const result = await store.manageMixedPlaylist({
      action: 'edit',
      playlistId: playlist.id,
      expectedRevision: playlist.revision,
      name: trimmed,
      description: description.trim(),
      ...(cover !== undefined ? { cover } : {}),
    })
    dialogState.value = undefined
    store.queueNotice = result.changed && store.mixedError
      ? t('mobile.mixed.refreshFailedHint')
      : result.changed ? t('mobile.mixed.updated') : t('mobile.mixed.unchanged')
    return true
  } catch (cause) {
    if (extractErrorCode(cause) === 'MIXED_CONFLICT') {
      await store.loadMixedPlaylists().catch(() => {})
      if (store.selectedMixedPlaylist?.id === playlist.id) await store.openMixedPlaylist(playlist.id).catch(() => {})
    }
    dialogError.value = localizeMixedError(cause)
    return false
  } finally {
    dialogBusy.value = false
  }
}

export async function submitAddToMixedPlaylist(playlist: VutronMixedPlaylist, items: VutronMixedTrackInput[]): Promise<boolean> {
  const store = useAndroidShellStore()
  if (!items.length || dialogBusy.value) return false
  dialogBusy.value = true
  dialogError.value = ''
  try {
    const result = await store.manageMixedPlaylist({
      action: 'add',
      playlistId: playlist.id,
      expectedRevision: playlist.revision,
      items,
    })
    dialogState.value = undefined
    const added = result.added ?? 0
    const duplicates = result.duplicates ?? 0
    if (!result.changed && duplicates > 0) {
      store.queueNotice = t('mobile.mixed.allDuplicates', { name: playlist.name })
    } else if (duplicates > 0) {
      store.queueNotice = t('mobile.mixed.addedWithDuplicates', { name: playlist.name, added, duplicates })
    } else {
      store.queueNotice = t('mobile.mixed.addedCount', { name: playlist.name, added: added || items.length })
    }
    return true
  } catch (cause) {
    if (extractErrorCode(cause) === 'MIXED_CONFLICT') {
      await store.loadMixedPlaylists().catch(() => {})
      if (store.selectedMixedPlaylist?.id === playlist.id) await store.openMixedPlaylist(playlist.id).catch(() => {})
    }
    dialogError.value = localizeMixedError(cause)
    return false
  } finally {
    dialogBusy.value = false
  }
}
