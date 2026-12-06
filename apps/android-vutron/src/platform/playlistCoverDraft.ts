import type { PluginContext } from '../plugins/protocol'

export type CoverDraftMode = 'unchanged' | 'custom' | 'auto'

export interface CoverTargetSnapshot {
  pluginId?: string
  accountScope?: string
  playlistId: string
  name: string
  initialCover: string
  automaticCover: string
  initialCustomCover: boolean
  coverPluginId?: string
  coverAccountScope?: string
  coverSourceContext?: PluginContext
  revision?: number
}

export interface CoverDraftState {
  snapshot: CoverTargetSnapshot
  mode: CoverDraftMode
  draftDataUri: string
}

export interface CoverPreviewState {
  uri: string
  isCustom: boolean
  usePluginArtwork: boolean
  pluginId?: string
  accountScope?: string
  sourceContext?: PluginContext
}

export interface CoverSubmission {
  shouldSubmit: boolean
  cover: string | undefined
}

export interface PluginScopeSummary {
  id: string
  enabled?: boolean
  accountScope?: string
}

export function createCoverDraft(snapshot: CoverTargetSnapshot): CoverDraftState {
  return {
    snapshot: { ...snapshot },
    mode: 'unchanged',
    draftDataUri: '',
  }
}

export function applyPickedCover(draft: CoverDraftState, dataUri: string): CoverDraftState {
  const normalized = dataUri.trim()
  if (!normalized) return draft
  return {
    ...draft,
    mode: 'custom',
    draftDataUri: normalized,
  }
}

export function applyRestoreAutoCover(draft: CoverDraftState): CoverDraftState {
  if (!draft.snapshot.initialCustomCover && draft.mode === 'unchanged') {
    return draft
  }
  if (!draft.snapshot.initialCustomCover && draft.mode === 'custom') {
    return {
      ...draft,
      mode: 'unchanged',
      draftDataUri: '',
    }
  }
  return {
    ...draft,
    mode: 'auto',
    draftDataUri: '',
  }
}

export function canRestoreAutoCover(draft: CoverDraftState): boolean {
  return draft.mode === 'custom' || (draft.mode === 'unchanged' && draft.snapshot.initialCustomCover)
}

export function resolveCoverPreview(draft: CoverDraftState): CoverPreviewState {
  const { snapshot, mode, draftDataUri } = draft
  if (mode === 'custom' && draftDataUri) {
    return {
      uri: draftDataUri,
      isCustom: true,
      usePluginArtwork: false,
    }
  }
  if (mode === 'auto') {
    const uri = snapshot.automaticCover
    const pluginId = snapshot.coverPluginId || snapshot.pluginId
    return {
      uri,
      isCustom: false,
      usePluginArtwork: Boolean(uri && pluginId),
      pluginId,
      accountScope: snapshot.coverAccountScope || snapshot.accountScope,
      sourceContext: snapshot.coverSourceContext,
    }
  }
  const uri = snapshot.initialCover
  const pluginId = snapshot.initialCustomCover ? snapshot.pluginId : (snapshot.coverPluginId || snapshot.pluginId)
  return {
    uri,
    isCustom: snapshot.initialCustomCover,
    usePluginArtwork: Boolean(uri && pluginId && !/^data:image\//i.test(uri)),
    pluginId,
    accountScope: snapshot.coverAccountScope || snapshot.accountScope,
    sourceContext: snapshot.coverSourceContext,
  }
}

export function resolveCoverSubmission(draft: CoverDraftState): CoverSubmission {
  if (draft.mode === 'custom' && draft.draftDataUri) {
    return { shouldSubmit: true, cover: draft.draftDataUri }
  }
  if (draft.mode === 'auto') {
    return { shouldSubmit: true, cover: '' }
  }
  return { shouldSubmit: false, cover: undefined }
}

export function isCoverTargetValid(
  snapshot: Pick<CoverTargetSnapshot, 'pluginId' | 'accountScope'>,
  currentPluginId: string | undefined,
  currentAccountScope: string | undefined,
  pluginEnabled = true,
): boolean {
  if (!snapshot.pluginId) return true
  if (!pluginEnabled) return false
  if (currentPluginId !== snapshot.pluginId) return false
  if (snapshot.accountScope && currentAccountScope !== snapshot.accountScope) return false
  return true
}

/**
 * Enforces strict account-scope isolation for local/data URI artwork in PluginArtwork.
 * Omitting accountScope remains compatible with legacy callers; when present,
 * the plugin must currently be enabled with the exact matching accountScope.
 */
export function canDisplayLocalPluginArtwork(
  pluginId: string,
  requestedScope: string | undefined,
  plugins: readonly PluginScopeSummary[] | undefined,
): boolean {
  const scope = requestedScope?.trim()
  if (!scope) return true
  if (!plugins || !plugins.length) return false
  const matched = plugins.find(row => row.id === pluginId)
  if (!matched || matched.enabled === false) return false
  return Boolean(matched.accountScope && matched.accountScope === scope)
}
