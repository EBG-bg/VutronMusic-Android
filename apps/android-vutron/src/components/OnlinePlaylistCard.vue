<script setup lang="ts">
import { coverOf, remoteCoverOf } from '../platform/coverSource'
import { useAndroidShellStore } from '../stores/androidShell'
import type { VutronPlaylist } from '../platform/vutronPlugin'
import placeholder from '../../../../src/renderer/assets/images/vutronmusic-icon.png'
import CoverImage from './CoverImage.vue'
import OriginalIcon from './OriginalIcon.vue'
import PlaylistMenuButton from './PlaylistMenuButton.vue'

const props = defineProps<{ playlist: VutronPlaylist; subtitle: string; shelf?: boolean }>()
const store = useAndroidShellStore()
</script>

<template>
  <div class="online-playlist-card" :class="{ 'online-playlist-shelf-card': shelf }">
    <button :class="shelf ? 'home-cover-card' : 'playlist-card'" type="button" @click="store.openPlaylist(playlist)">
      <span :class="shelf ? 'home-cover' : 'cover-wrap'">
        <CoverImage v-if="coverOf(playlist)" :src="coverOf(playlist)" :remote-src="remoteCoverOf(playlist)" alt="" />
        <span v-else :class="{ 'cover-fallback': !shelf }"><img class="original-cover-placeholder" :src="placeholder" alt="" /></span>
        <span v-if="!shelf" class="cover-play"><OriginalIcon name="play" /></span>
      </span>
      <template v-if="shelf"><b>{{ playlist.name }}</b><small>{{ subtitle }}</small></template>
      <span v-else class="playlist-copy"><b>{{ playlist.name }}</b><small>{{ subtitle }}</small></span>
    </button>
    <PlaylistMenuButton :playlist="playlist" placement="card" />
  </div>
</template>

<style scoped>
.online-playlist-card { position:relative; min-width:0; }
.online-playlist-card > button:not(.playlist-menu-button) { width:100%; }
.online-playlist-shelf-card { flex: 0 0 var(--shelf-cover-width); scroll-snap-align: start; }
</style>
