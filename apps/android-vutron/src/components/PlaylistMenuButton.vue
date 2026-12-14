<script setup lang="ts">
import { useAndroidShellStore } from '../stores/androidShell'
import type { VutronPlaylist } from '../platform/vutronPlugin'
import ButtonIcon from '../../../../packages/ui/src/ButtonIcon.vue'
import OriginalIcon from './OriginalIcon.vue'

defineProps<{ playlist?: VutronPlaylist; label?: string; placement?: 'card' | 'list'; disabled?: boolean }>()
const emit = defineEmits<{ open: [] }>()
const store = useAndroidShellStore()
function open(playlist?: VutronPlaylist) {
  if (playlist) store.openOnlinePlaylistMore(playlist)
  else emit('open')
}
</script>

<template>
  <ButtonIcon v-if="label || playlist && store.onlineAvailable && !playlist.offlineSnapshot && playlist.id > 0" :prevent-blur="true" type="button" :disabled="disabled"
    class="icon-button playlist-menu-button" :class="placement && 'playlist-menu-' + placement"
    aria-haspopup="dialog" :aria-label="$t('mobile.playlistCache.menuFor', { name: label || playlist?.name })" @click.stop="open(playlist)">
    <OriginalIcon name="more" />
  </ButtonIcon>
</template>

<style scoped>
.playlist-menu-button.button-icon { width:44px; height:44px; flex:0 0 44px; padding:0; margin:0; border-radius:var(--radius-control); color:var(--muted); font-size:20px; }
.playlist-menu-button.button-icon:is([data-original-feedback],:focus-visible) { color:var(--accent-ink); background:var(--accent-soft); }
.playlist-menu-card.button-icon {
  position: absolute;
  inset: 0 0 auto auto;
  z-index: 1;
  border-radius: 50%;
  color: white;
  background: radial-gradient(circle, rgb(12 16 24 / 58%) 14px, transparent 15px);
  font-size: 17px;
}
@container playlist-tile (max-width: 95px) {
  .playlist-menu-card.button-icon {
    position: static;
    display: flex;
    width: 100%;
    min-width: 0;
    height: 40px;
    margin-top: 4px;
    background: var(--surface);
    color: var(--muted);
    border-radius: 10px;
  }
}
@media (hover:hover) and (pointer:fine) { .playlist-menu-button.button-icon:hover { color:var(--accent-ink); background:var(--accent-soft); } }
</style>
