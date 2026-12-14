import type { VutronSearchCategory } from '../platform/vutronPlugin'

export const nativeSearchCategories = ['tracks', 'albums', 'artists', 'playlists', 'mvs'] as const

export function searchTabs(signedIn: boolean): readonly VutronSearchCategory[] {
  return signedIn ? nativeSearchCategories : nativeSearchCategories.slice(0, 3)
}

export const nativeSearchCategoryLabel: Record<VutronSearchCategory, string> = {
  tracks: 'nav.track', albums: 'nav.album', artists: 'nav.artist', playlists: 'nav.playlist', mvs: 'mobile.shellUi.categoryMvs',
}
