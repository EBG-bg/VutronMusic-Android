<script setup lang="ts">
import { computed, inject } from 'vue'
import { useAndroidShellStore } from '../stores/androidShell'
import { onlineTrackId } from '../stores/domains/neteaseLibrary'
import { navigationPreviewKey } from '../composables/navigationPreview'
import type { VutronTrack } from '../platform/vutronPlugin'
import CollapsibleSettingsCard from './CollapsibleSettingsCard.vue'
import OriginalIcon from './OriginalIcon.vue'
import ThumbRange from './ThumbRange.vue'

defineProps<{ track: VutronTrack }>()
const emit = defineEmits<{ comments: [trigger: HTMLElement] }>()
const store = useAndroidShellStore()
const preview = inject(navigationPreviewKey, false)
const prefix = preview ? 'peek-' : ''
const actualVolume = computed(() => Math.round(
  (store.playback.trackVolumePercent ?? 100) * (store.playback.playlistVolumePercent ?? 100) / 100,
))
</script>

<template>
  <div class="player-action-row">
    <button class="wide-outline-button playback-queue-button" type="button" aria-haspopup="dialog" @click="store.showPlaybackQueue()">
      <OriginalIcon name="list" />
      <span>{{ $t('mobile.shellUi.queueCount', { count: store.playback.queueCount ?? 0 }) }}{{ store.playback.upNextCount ? $t('mobile.shellUi.upNextCount', { count: store.playback.upNextCount }) : '' }}</span>
    </button>
    <button v-if="store.onlineAvailable && !track.radioProgramId && onlineTrackId(track) > 0" class="wide-outline-button"
      type="button" aria-haspopup="dialog" @click="emit('comments', $event.currentTarget as HTMLElement)">
      <OriginalIcon name="lyrics" /><span>{{ $t('mobile.comments.title') }}</span>
    </button>
  </div>
  <CollapsibleSettingsCard class="volume-settings" section-id="playback-volume" reveal-on-expand :title="$t('mobile.shellUi.volumeTitle')">
    <template #heading>
      <div class="volume-summary">
        <h3>{{ $t('mobile.shellUi.volumeTitle') }}</h3>
        <p>{{ $t('mobile.shellUi.actualVolume', { percent: actualVolume }) }}</p>
      </div>
    </template>
    <div class="volume-control">
      <label :for="`${prefix}track-volume`">{{ $t('mobile.shellUi.currentTrack') }}</label>
      <ThumbRange :id="`${prefix}track-volume`" min="0" max="100" :value="store.playback.trackVolumePercent ?? 100" :disabled="!store.playback.trackId" @input="store.setCurrentTrackVolume(Number(($event.target as HTMLInputElement).value))" @change="store.flushLiveSettings()" />
      <label class="percent-input"><input type="number" min="0" max="100" inputmode="numeric" :aria-label="$t('mobile.shellUi.trackVolumePercent')" :value="store.playback.trackVolumePercent ?? 100" :disabled="!store.playback.trackId" @change="store.setCurrentTrackVolume(Number(($event.target as HTMLInputElement).value))" /><span>%</span></label>
    </div>
    <div class="volume-control">
      <label :for="`${prefix}playlist-volume`">{{ store.playback.track?.playlistVolumeName || $t('mobile.shellUi.currentPlaylist') }}</label>
      <ThumbRange :id="`${prefix}playlist-volume`" min="0" max="100" :value="store.playback.playlistVolumePercent ?? 100" :disabled="!store.playback.track?.playlistVolumeKey" @input="store.setCurrentPlaylistVolume(Number(($event.target as HTMLInputElement).value))" @change="store.flushLiveSettings()" />
      <label class="percent-input"><input type="number" min="0" max="100" inputmode="numeric" :aria-label="$t('mobile.shellUi.playlistVolumePercent')" :value="store.playback.playlistVolumePercent ?? 100" :disabled="!store.playback.track?.playlistVolumeKey" @change="store.setCurrentPlaylistVolume(Number(($event.target as HTMLInputElement).value))" /><span>%</span></label>
    </div>
    <p class="setting-note">{{ $t('mobile.shellUi.volumeHint') }}</p>
  </CollapsibleSettingsCard>
</template>
