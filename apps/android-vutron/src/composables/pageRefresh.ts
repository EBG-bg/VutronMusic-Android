import { computed, type Ref } from 'vue'
import type { useAndroidShellStore } from '../stores/androidShell'
import type { LibraryMode } from './navigationPreview'
import { translate as t } from '../platform/i18n'

type RefreshStore = Pick<ReturnType<typeof useAndroidShellStore>,
  'onlineAvailable' | 'loginVisible' | 'activeTab' | 'selectedPlaylist' | 'homeLoading' | 'playlistsLoading' |
  'mixedPlaylistsLoading' | 'error' | 'queueNotice' | 'loadHomeData' | 'loadPlaylists' | 'loadMixedPlaylists'>

export function usePageRefresh(store: RefreshStore, libraryMode: Ref<LibraryMode>) {
  const headerRefreshLabel = computed(() => {
    if (store.loginVisible) return ''
    if (store.activeTab === 'library' && !store.selectedPlaylist && libraryMode.value === 'mixed') return t('mobile.mixed.reload')
    if (!store.onlineAvailable) return ''
    if (store.activeTab === 'home') return t('mobile.home.refresh')
    if (store.activeTab === 'library' && !store.selectedPlaylist && libraryMode.value === 'playlists') return t('mobile.home.refreshPlaylists')
    return ''
  })
  const headerRefreshing = computed(() =>
    store.activeTab === 'home' ? store.homeLoading
      : store.activeTab === 'library' && libraryMode.value === 'mixed' ? store.mixedPlaylistsLoading
      : store.playlistsLoading
  )

  async function refreshCurrentView() {
    const label = headerRefreshLabel.value
    if (!label || headerRefreshing.value) return
    store.error = ''
    store.queueNotice = ''
    if (store.activeTab === 'library' && libraryMode.value === 'mixed') {
      await store.loadMixedPlaylists().catch(() => {})
      return
    }
    const isHome = store.activeTab === 'home'
    const result = await (isHome ? store.loadHomeData() : store.loadPlaylists())
    if (!result) return
    store.queueNotice = result === 'cached'
      ? t('mobile.home.cached')
      : t(isHome ? 'mobile.home.updated' : 'mobile.home.playlistsUpdated')
  }

  return { headerRefreshLabel, headerRefreshing, refreshCurrentView }
}
