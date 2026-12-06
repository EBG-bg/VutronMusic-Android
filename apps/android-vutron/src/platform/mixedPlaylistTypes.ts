import type { PluginItem } from '../plugins/protocol'
import type { VutronTrack } from './vutronPlugin'

export type VutronMixedTrackSort = 'custom' | 'title' | 'artist' | 'album' | 'duration' | 'added' | 'source'

export interface VutronMixedPlaylist {
  id: string
  name: string
  description: string
  trackCount: number
  revision: number
  createTime: number
  updatedAt: number
  sortMode?: VutronMixedTrackSort
  sortDescending?: boolean
  /** Manual data URI, otherwise the first saved entry with artwork (no network reads). */
  coverUrl?: string
  customCover?: boolean
  coverPluginId?: string
  coverAccountScope?: string
  coverSourceContext?: Record<string, unknown>
}
export type VutronMixedTrackInput = { kind: 'track'; track: VutronTrack }
  | { kind: 'plugin'; pluginId: string; accountScope: string; track: PluginItem }
export type VutronMixedMutation =
  | { action: 'create'; name: string; description?: string; items?: VutronMixedTrackInput[]; cover?: string }
  | { action: 'edit'; playlistId: string; expectedRevision: number; name?: string; description?: string; cover?: string }
  | { action: 'sort'; playlistId: string; expectedRevision: number; sortMode: VutronMixedTrackSort; descending?: boolean }
  | { action: 'add'; playlistId: string; expectedRevision: number; items: VutronMixedTrackInput[] }
  | { action: 'remove' | 'reorder'; playlistId: string; expectedRevision: number; entryIds: string[] }
  | { action: 'delete'; playlistId: string; expectedRevision: number }
export interface VutronMixedMutationResult {
  changed: boolean
  playlist?: VutronMixedPlaylist
  deletedPlaylistId?: string
  added?: number
  duplicates?: number
}
export interface VutronMixedPlaylistPage {
  playlist: VutronMixedPlaylist
  tracks: VutronTrack[]
  offset: number
  nextOffset: number
  hasMore: boolean
}
