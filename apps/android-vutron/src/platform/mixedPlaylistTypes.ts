import type { PluginItem } from '../plugins/protocol'
import type { VutronTrack } from './vutronPlugin'

export interface VutronMixedPlaylist {
  id: string
  name: string
  description: string
  trackCount: number
  revision: number
  createTime: number
  updatedAt: number
}
export type VutronMixedTrackInput = { kind: 'track'; track: VutronTrack }
  | { kind: 'plugin'; pluginId: string; accountScope: string; track: PluginItem }
export type VutronMixedMutation =
  | { action: 'create'; name: string; description?: string; items?: VutronMixedTrackInput[] }
  | { action: 'edit'; playlistId: string; expectedRevision: number; name?: string; description?: string }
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
