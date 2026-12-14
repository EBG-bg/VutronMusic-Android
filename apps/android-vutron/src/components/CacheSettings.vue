<script setup lang="ts">
import { computed } from 'vue'
import { useAndroidShellStore } from '../stores/androidShell'
import { formatBytes } from '../utils/formatting'
import CollapsibleSettingsCard from './CollapsibleSettingsCard.vue'
import PlaybackPrefetchSettings from './PlaybackPrefetchSettings.vue'
import OriginalIcon from './OriginalIcon.vue'
import ThumbRange from './ThumbRange.vue'
import SettingsSwitchRow from './SettingsSwitchRow.vue'
const store = useAndroidShellStore()
const emit = defineEmits<{ openOffline: [] }>()
const cacheUsedPercent = computed(() => store.cacheStatus.capacityMb > 0
  ? Math.min(100, store.cacheStatus.usedBytes / (store.cacheStatus.capacityMb * 1024 * 1024) * 100) : 0)
const artworkUsedPercent = computed(() => store.cacheStatus.artworkCapacityMb
  ? Math.min(100, (store.cacheStatus.artworkBytes ?? 0) / (store.cacheStatus.artworkCapacityMb * 1024 * 1024) * 100) : 0)
function updateCacheCapacity(event: Event) { store.cacheCapacityMb = Number((event.target as HTMLInputElement).value) }
function updateArtworkCacheCapacity(event: Event) { store.artworkCacheCapacityMb = Number((event.target as HTMLInputElement).value) }
</script>
<template>
  <CollapsibleSettingsCard class="cache-settings" section-id="cache" :title="$t('mobile.library.cache')">
    <template #heading>
      <span class="settings-icon"><OriginalIcon name="storage" /></span>
      <div>
        <h3>{{ $t('mobile.library.cache') }}</h3>
        <p>{{ $t('mobile.settingsUi.audioUsage', { used: formatBytes(store.cacheStatus.usedBytes), count: store.cacheStatus.trackCount }) }}</p>
        <p>{{ $t('mobile.settingsUi.artworkUsage', { size: formatBytes(store.cacheStatus.libraryBytes ?? 0) }) }}</p>
      </div>
    </template>
    <SettingsSwitchRow class="cache-toggle" :label="$t('mobile.settingsUi.autoCache')" :checked="store.cacheStatus.enabled !== false" @change="store.setAutomaticCache" />
    <SettingsSwitchRow class="cache-toggle" :label="$t('mobile.playlistCache.automatic')" :checked="store.cacheStatus.libraryAutoCache !== false" @change="store.setLibraryAutomaticCache" />
    <p v-if="store.cacheStatus.artworkFull && store.cacheStatus.libraryAutoCache !== false" class="setting-note" role="status">{{ $t('mobile.playlistCache.full') }}</p>
    <PlaybackPrefetchSettings />
    <p v-if="store.cacheStatus.downloading || store.cacheStatus.queued" class="setting-note">{{ store.cacheStatus.downloading ? $t('mobile.settingsUi.downloading', { done: formatBytes(store.cacheStatus.downloadedBytes ?? 0), total: formatBytes(store.cacheStatus.downloadTotalBytes ?? 0) }) + ' · ' : '' }}{{ $t('mobile.settingsUi.queued', { count: store.cacheStatus.queued ?? 0 }) }}</p>
    <p v-if="store.cacheStatus.error" class="inline-error">{{ store.cacheStatus.error }}</p>

    <section class="cache-capacity">
      <label class="setting-range" for="audio-cache-capacity">
        <span>{{ $t('mobile.settingsUi.audioCapacity') }}</span>
        <b>{{ store.cacheCapacityMb }} MB</b>
      </label>
      <ThumbRange id="audio-cache-capacity" class="settings-slider" min="256" max="10240" step="256" :value="store.cacheCapacityMb" :aria-label="$t('mobile.settingsUi.audioCapacity')" @input="updateCacheCapacity" @change="store.setCacheCapacity" />
      <div class="cache-usage">
        <div class="storage-meter" role="meter" :aria-label="$t('mobile.settingsUi.audioCapacity')" :aria-valuenow="Math.round(cacheUsedPercent)" aria-valuemin="0" aria-valuemax="100"><span :style="{ width: cacheUsedPercent + '%' }" /></div>
        <small>{{ formatBytes(store.cacheStatus.usedBytes) }} / {{ store.cacheStatus.capacityMb }} MB</small>
      </div>
    </section>
    <section class="cache-capacity">
      <label class="setting-range" for="artwork-cache-capacity">
        <span>{{ $t('mobile.settingsUi.artworkCapacity') }}</span>
        <b>{{ store.artworkCacheCapacityMb }} MB</b>
      </label>
      <ThumbRange id="artwork-cache-capacity" class="settings-slider" min="32" max="1024" step="32" :value="store.artworkCacheCapacityMb" :aria-label="$t('mobile.settingsUi.artworkCapacity')" @input="updateArtworkCacheCapacity" @change="store.setArtworkCacheCapacity" />
      <div class="cache-usage">
        <div class="storage-meter" role="meter" :aria-label="$t('mobile.settingsUi.artworkCapacity')" :aria-valuenow="Math.round(artworkUsedPercent)" aria-valuemin="0" aria-valuemax="100"><span :style="{ width: artworkUsedPercent + '%' }" /></div>
        <small>{{ formatBytes(store.cacheStatus.artworkBytes ?? 0) }} / {{ store.cacheStatus.artworkCapacityMb ?? store.artworkCacheCapacityMb }} MB</small>
      </div>
    </section>
    <div class="cache-actions">
      <button class="wide-outline-button" type="button" @click="emit('openOffline')">{{ $t('mobile.settingsUi.viewOffline') }}</button>
      <button class="text-button danger-text" type="button" @click="store.clearCache">{{ $t('mobile.settingsUi.clear') }}</button>
    </div>
  </CollapsibleSettingsCard>
</template>

<style scoped>
.cache-settings :deep(.settings-collapse-inner) { padding-top: 0; }
.cache-capacity { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line); }
.setting-range, .cache-usage, .cache-actions { display: flex; align-items: center; gap: 10px; }
.setting-range { justify-content: space-between; color: var(--ink); font-size: .8125rem; line-height: 1.35; font-weight: 500; }
.setting-range b { flex-shrink: 0; font-variant-numeric: tabular-nums; }
.cache-usage small { color: var(--muted); font-size: .6875rem; font-variant-numeric: tabular-nums; line-height: 1.4; }
.storage-meter { height: 4px; flex: 1; min-width: 32px; overflow: hidden; border-radius: 999px; background: var(--line); }
.storage-meter span { height: 100%; display: block; border-radius: inherit; background: var(--muted); transition: width var(--motion-state) ease; }
.cache-actions { margin-top: 10px; }
.cache-actions .wide-outline-button { flex: 1; margin: 0; padding: 6px; }
.cache-actions .text-button { min-height: 44px; }
</style>
