<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { PlatformSearch, PlatformSearchRow } from '../composables/platformSearch'
import { isCurrentPluginTrack, isCurrentTrack } from '../platform/currentTrack'
import { useAndroidShellStore } from '../stores/androidShell'
import { formatTime } from '../utils/formatting'
import CoverImage from './CoverImage.vue'
import PluginArtwork from './PluginArtwork.vue'
import OriginalIcon from './OriginalIcon.vue'

const props = defineProps<{ search: PlatformSearch; row: PlatformSearchRow; part?: number }>()
const store = useAndroidShellStore()
const actionsOpen = ref(false)
const actionButton = ref<HTMLButtonElement>()
const actionId = useId()
const current = computed(() => {
  const row = props.row
  if (row.plugin && row.pluginId) return isCurrentPluginTrack(row.plugin, store.playback.track, row.pluginId, row.accountScope)
  return row.native && isCurrentTrack(row.native, store.playback.track, 'netease:' + (store.profile?.userId || 0))
})
function closeActions() {
  actionsOpen.value = false
  actionButton.value?.focus({ preventScroll: true })
}
function queue(action: 'next' | 'append') {
  closeActions()
  void props.search.queue(props.row, action)
}
</script>

<template>
  <div class="platform-result" :data-platform-row="row.key" :data-platform-source="row.sourceId">
    <div class="track-row" :class="{ 'track-current': current }" :aria-current="current ? 'true' : undefined">
      <button type="button" class="result-play" data-result-play :disabled="!row.playable" @click="search.play(row)">
        <span v-if="part" class="part-index">P{{ part }}</span>
        <PluginArtwork v-else-if="row.pluginId && row.cover" class="result-cover" size="small" :plugin-id="row.pluginId"
          :account-scope="row.accountScope" :uri="row.cover" :source-context="row.sourceContext" />
        <CoverImage v-else-if="row.cover" class="result-cover" size="small" :src="row.cover" :remote-src="row.native?.picUrl" />
        <span v-else class="result-cover"><OriginalIcon :name="row.sourceId === 'local' ? 'local' : 'logo'" /></span>
        <span class="track-copy">
          <b>{{ row.title }}</b>
          <small v-if="row.artist || row.subtitle">{{ row.artist || row.subtitle }}</small>
          <span class="result-meta">
            <span v-if="!part" class="result-source">{{ row.sourceName }}</span>
            <span v-if="row.duration > 0">{{ formatTime(row.duration) }}</span>
          </span>
        </span>
      </button>
      <button v-if="!part && row.pluginId === 'bilibili'" class="text-button parts-toggle" type="button" data-result-parts
        :aria-expanded="search.partsKey === row.key" :aria-label="$t('mobile.searchPlatforms.partsFor', { name: row.title })"
        @click="search.partsKey === row.key ? search.closeParts() : search.parts(row)">
        {{ $t('mobile.searchPlatforms.parts') }}
      </button>
      <button v-if="row.playable" ref="actionButton" type="button" class="icon-button result-actions" data-result-actions
        :aria-label="$t('mobile.plugins.trackActions', { name: row.title })" :aria-controls="actionId" :aria-expanded="actionsOpen"
        @click="actionsOpen = !actionsOpen"><OriginalIcon name="more" /></button>
    </div>
    <p v-if="!row.playable" class="setting-note">{{ row.reason || $t('mobile.searchPlatforms.unavailable') }}</p>
    <div v-if="actionsOpen" :id="actionId" class="queue-actions" @keydown.esc.stop.prevent="closeActions">
      <button class="text-button" type="button" data-result-next @click="queue('next')">
        <OriginalIcon name="next" />{{ $t('mobile.plugins.playNext') }}
      </button>
      <button class="text-button" type="button" data-result-append @click="queue('append')">
        <OriginalIcon name="plus" />{{ $t('mobile.plugins.appendQueue') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.platform-result .track-row { gap: 0; padding: 3px 0 3px 4px; }
.result-play { display: flex; flex: 1; align-items: center; min-width: 0; min-height: 48px; gap: 10px; padding: 0; border: 0; border-radius: 10px; text-align: start; background: transparent; }
.result-play:disabled { color: var(--muted); }
.result-play:enabled:active { transform: none; }
.track-copy b { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; white-space: normal; overflow-wrap: anywhere; line-height: 1.35; }
.track-copy small { margin-top: 2px; }
.result-cover { flex: 0 0 44px; display: grid; place-items: center; height: 44px; width: 44px; border-radius: 10px; object-fit: cover; color: var(--muted); background: var(--surface); }
.result-meta { display: flex; align-items: center; gap: 8px; margin-top: 3px; font-size: .6875rem; font-variant-numeric: tabular-nums; line-height: 1.4; color: var(--muted); }
.result-meta:empty { display: none; }
.result-source { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--accent-ink); font-weight: 600; }
.part-index { min-width: 28px; font-size: .75rem; color: var(--accent-ink); font-weight: 650; text-align: center; }
.parts-toggle, .result-actions { flex-shrink: 0; min-width: 44px; min-height: 44px; padding: 4px; }
.parts-toggle[aria-expanded="true"], .result-actions[aria-expanded="true"] { background: var(--accent-soft); color: var(--accent-ink); }
.setting-note { margin: 0 4px 4px; }
.queue-actions { display: flex; flex-wrap: wrap; gap: 4px; background: var(--surface); border-radius: var(--radius-control); }
.queue-actions button { flex: 1 1 auto; min-height: 44px; font-size: .75rem; }
</style>
