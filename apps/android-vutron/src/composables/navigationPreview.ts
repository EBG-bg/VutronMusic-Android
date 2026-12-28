import type { InjectionKey, ShallowRef } from 'vue'

export type LibraryMode = 'playlists' | 'mixed' | 'local' | 'offline'
export type HomeShelfPositions = Map<string, { left: number; previewCount: number }>
export const navigationPreviewKey: InjectionKey<boolean> = Symbol('navigation-preview')

// Only layout and a row key survive the page. The preview uses current data.
export interface PlaylistViewport {
  scope: string; start: number; key: string; count: number; padding: number; height: number
}
export const playlistViewportKey: InjectionKey<ShallowRef<PlaylistViewport | undefined>> = Symbol('playlist-viewport')
