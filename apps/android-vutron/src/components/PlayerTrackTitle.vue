<script setup lang="ts">
import { computed, inject } from 'vue'
import { navigationPreviewKey } from '../composables/navigationPreview'
import { buildInfo } from '../platform/buildInfo'
import type { VutronTrack } from '../platform/vutronPlugin'
import { useAndroidShellStore } from '../stores/androidShell'
import { onlineTrackId } from '../stores/domains/neteaseLibrary'
import TrackMenuButton from './TrackMenuButton.vue'

const props = defineProps<{ track: VutronTrack }>()
const emit = defineEmits<{ menu: [] }>()
const store = useAndroidShellStore()
const preview = inject(navigationPreviewKey, false)
const artists = computed(() => {
  const { track } = props
  const canOpen = store.catalogAvailable && !track.pluginId && !track.radioProgramId && onlineTrackId(track) > 0
  return track.artists?.map((name, index) => {
    const id = track.artistIds?.[index] ?? 0
    return { name, id: canOpen && Number.isSafeInteger(id) && id > 0 ? id : 0 }
  }) ?? []
})
</script>

<template>
  <div class="player-title-row">
    <div class="player-title">
      <h2 :title="track.name">{{ track.name }}</h2>
      <p class="player-artists">
        <template v-for="(artist, index) in artists" :key="index">
          <span v-if="index" aria-hidden="true"> / </span>
          <button v-if="artist.id" type="button" @click="!preview && store.openEntityTracks('artists', artist.id, artist.name)">{{ artist.name }}</button>
          <span v-else>{{ artist.name }}</span>
        </template>
        <template v-if="!artists.length">{{ store.playback.artist || buildInfo.displayName }}</template>
      </p>
    </div>
    <TrackMenuButton v-if="track.id > 0" :name="track.name" @open="emit('menu')" />
  </div>
</template>
