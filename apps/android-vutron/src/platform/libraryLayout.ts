import { ref, watch } from 'vue'

const savedView = localStorage.getItem('vutron:playlist-view')
export function parsePlaylistColumns(value: string | null): number | 'auto' {
  return value && /^[1-6]$/.test(value) ? Number(value) : 'auto'
}

export const playlistView = ref<'cards' | 'list'>(savedView === 'list' ? 'list' : 'cards')
export const playlistColumns = ref(parsePlaylistColumns(localStorage.getItem('vutron:playlist-columns')))
watch([playlistView, playlistColumns], () => {
  if (localStorage.getItem('vutron:playlist-view') !== playlistView.value) localStorage.setItem('vutron:playlist-view', playlistView.value)
  const columns = String(playlistColumns.value)
  if (localStorage.getItem('vutron:playlist-columns') !== columns) localStorage.setItem('vutron:playlist-columns', columns)
}, { immediate: true })
