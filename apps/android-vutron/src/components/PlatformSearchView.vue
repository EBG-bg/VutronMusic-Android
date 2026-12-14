<script setup lang="ts">
import { computed, inject } from 'vue'
import type { PlatformSearch, PlatformSearchRow } from '../composables/platformSearch'
import { navigationPreviewKey } from '../composables/navigationPreview'
import OriginalIcon from './OriginalIcon.vue'
import WindowedTrackList from './WindowedTrackList.vue'
import PlatformSearchResult from './PlatformSearchResult.vue'

const props = defineProps<{ search: PlatformSearch }>()
const preview = inject(navigationPreviewKey, false)
const keywords = computed({
  get: () => props.search.draft,
  set: value => { if (!preview) props.search.updateDraft(value) },
})
const busy = computed(() => props.search.loading && keywords.value.trim() === props.search.submitted)
const loadingNames = computed(() => props.search.sources.filter(source => props.search.loadingIds.includes(source.id)).map(source => source.name).join(' / '))
const resultKey = (row: PlatformSearchRow) => row.key
</script>

<template>
  <div class="platform-search-view" :inert="preview">
    <form class="remote-search-box" @submit.prevent="!preview && search.submit()">
      <span><OriginalIcon name="search" /></span>
      <input v-model="keywords" type="search" enterkeyhint="search" autocomplete="off" :aria-label="$t('mobile.shellUi.searchMusic')"
        :placeholder="$t(search.single?.pluginId === 'bilibili' ? 'mobile.searchPlatforms.videoPlaceholder' : 'mobile.searchPlatforms.placeholder')" />
      <button type="submit" :disabled="busy || !keywords.trim()">{{ $t('nav.search') }}</button>
    </form>
    <slot name="extra" />
    <div v-if="search.submitted" class="search-result-heading" role="status">
      <b>“{{ search.submitted }}”</b>
      <small>{{ $t('mobile.shellUi.resultsCount', { count: search.rows.length }) }}</small>
    </div>
    <p v-if="search.loading" class="platform-status" role="status">{{ $t('mobile.shellUi.searching') }} {{ loadingNames }}</p>
    <p v-for="error in search.errors" :key="error.id" class="platform-error" role="alert">
      <span><b>{{ error.name }}</b> · {{ error.message }}</span>
      <button type="button" class="text-button" :disabled="search.loadingIds.includes(error.id)" @click="search.retry(error.id)">{{ $t('mobile.plugins.retry') }}</button>
    </p>
    <p v-if="search.submitted && !search.rows.length && !search.errors.length && !search.loading" class="platform-status" role="status">
      {{ $t('mobile.shellUi.noResults') }}
    </p>
    <WindowedTrackList v-if="search.rows.length" class="track-list platform-results" :items="search.rows" :item-key="resultKey" :gap="4" :estimated-height="76">
      <template #default="{ item: row }">
        <PlatformSearchResult :search="search" :row="row" />
        <div v-if="search.partsKey === row.key" class="platform-parts" :aria-busy="search.partsLoading">
          <p v-if="search.partsLoading" class="platform-status" role="status">{{ $t('mobile.shellUi.loading') }}</p>
          <p v-else-if="search.partsError" class="platform-error" role="alert">
            <span>{{ search.partsError }}</span>
            <button class="text-button" type="button" @click="search.parts(row)">{{ $t('mobile.plugins.retry') }}</button>
          </p>
          <WindowedTrackList v-else :items="search.partsRows" :item-key="resultKey" :gap="2">
            <template #default="{ item: part, index }"><PlatformSearchResult :search="search" :row="part" :part="index + 1" /></template>
          </WindowedTrackList>
        </div>
      </template>
    </WindowedTrackList>
    <button v-if="search.more" class="load-more-button" type="button" :disabled="search.loading" @click="search.loadMore()">{{ $t('mobile.shellUi.loadMore') }}</button>
    <p v-else-if="search.rows.length && !search.loading && !search.errors.length" class="platform-status">{{ $t('mobile.shellUi.endOfList') }}</p>
  </div>
</template>

<style scoped>
.platform-search-view { min-width: 0; }
.platform-search-view .search-result-heading { margin-block: 12px 6px; }
.platform-search-view .load-more-button {
  display: flex;
  width: 100%;
  min-height: 46px;
  margin: 12px 0 4px;
  color: var(--accent-ink);
  background: var(--surface);
  border: 1px solid var(--line);
  box-shadow: none;
}
.platform-search-view .load-more-button:is(:focus-visible, :active, [data-original-feedback]) { background: var(--accent-soft); }
.remote-search-box button { color: var(--on-accent); }
.remote-search-box button:disabled { opacity: 1; background: transparent; color: var(--muted); }
.platform-status, .platform-error { margin: 8px 0; color: var(--muted); font-size: .8125rem; line-height: 1.5; overflow-wrap: anywhere; }
.platform-status { text-align: center; }
.platform-error { display: flex; align-items: center; gap: 8px; padding: 4px 4px 4px 12px; border-radius: var(--radius-control); background: var(--surface); }
.platform-error span { flex: 1; min-width: 0; }
.platform-error b { color: var(--ink); }
.platform-error button { min-height: 44px; }
.platform-parts { margin: 4px 0 8px 6px; padding-left: 6px; border-left: 2px solid var(--accent-border); }
</style>
