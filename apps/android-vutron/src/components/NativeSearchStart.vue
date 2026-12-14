<script setup lang="ts">
import { computed, inject } from 'vue'
import { navigationPreviewKey } from '../composables/navigationPreview'
import type { VutronSearchCategory } from '../platform/vutronPlugin'
import { useAndroidShellStore } from '../stores/androidShell'
import { coverOf, remoteCoverOf } from '../platform/coverSource'
import CoverImage from './CoverImage.vue'
import OriginalIcon from './OriginalIcon.vue'

const props = defineProps<{ category: VutronSearchCategory }>()
const emit = defineEmits<{ submit: [] }>()
const store = useAndroidShellStore()
const preview = inject(navigationPreviewKey, false)
const keywords = computed(() => store.searchKeywords)
const suggestions = computed(() => {
  if (!store.onlineAvailable) return []
  const { artists, playlists, albums, dailyTracks } = store.homeData
  const seeds = props.category === 'playlists' ? playlists : props.category === 'albums' ? albums
    : props.category === 'artists' ? artists : dailyTracks
  const list = seeds.length ? seeds : artists.length ? artists : playlists
  return list.slice(0, 6)
})
const recent = computed(() => {
  const query = keywords.value.trim().normalize('NFKC').toLowerCase()
  return store.recentSearches.filter(term => term.normalize('NFKC').toLowerCase().includes(query))
})
function searchFor(term: string) {
  if (preview) return
  store.updateSearchDraft(term)
  emit('submit')
}
</script>

<template>
  <div class="search-start">
    <button v-if="keywords.trim()" class="search-term" type="button" @click="searchFor(keywords)">
      <OriginalIcon name="search" /><span>{{ $t('mobile.mobile150.searchTerm', { term: keywords.trim() }) }}</span>
    </button>
    <section v-if="recent.length">
      <header><h3>{{ $t('mobile.mobile150.recentSearch') }}</h3>
        <button v-if="!keywords.trim()" type="button" class="text-button" :disabled="preview" @click="store.recentSearches = []">{{ $t('mobile.mobile150.clear') }}</button>
      </header>
      <div class="search-recent">
        <button v-for="term in recent" :key="term" type="button" @click="searchFor(term)">{{ term }}</button>
      </div>
    </section>
    <section v-if="!keywords.trim() && suggestions.length">
      <header><h3>{{ $t('mobile.mobile150.trySearching') }}</h3></header>
      <div class="search-suggestions">
        <button v-for="item in suggestions" :key="item.id" type="button" @click="searchFor(item.name)">
          <CoverImage v-if="coverOf(item)" :src="coverOf(item)" :remote-src="remoteCoverOf(item)" size="small" alt="" />
          <OriginalIcon v-else name="logo" />
          <span>{{ item.name }}</span>
          <OriginalIcon name="search" class="search-arrow" />
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.search-start section { margin-bottom: 16px; }
.search-start header { display: flex; align-items: center; justify-content: space-between; min-height: 44px; }
.search-start h3 { font-size: 1rem; margin: 0; }
.search-recent { display: flex; flex-wrap: wrap; gap: 8px; }
.search-recent button {
  min-height: 40px;
  max-width: 100%;
  padding: 6px 14px;
  border: 0;
  border-radius: 999px;
  font-size: .8125rem;
  color: var(--accent-ink);
  background: var(--accent-soft);
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow: hidden;
}
.search-suggestions { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 2px 18px; }
.search-term, .search-suggestions button {
  display: flex;
  gap: 12px;
  width: 100%;
  align-items: center;
  padding: 8px 4px;
  min-height: 48px;
  border: 0;
  background: transparent;
  text-align: start;
  font-weight: 550;
  font-size: .875rem;
}
.search-start button:active { background: var(--accent-soft); border-radius: var(--radius-control); }
.search-start .original-icon { font-size: 17px; color: var(--muted); }
.search-suggestions .search-arrow { font-size: 15px; margin-left: auto; }
.search-suggestions img { width: 44px; height: 44px; border-radius: 10px; object-fit: cover; }
.search-suggestions span:not(.original-icon), .search-term span:not(.original-icon) {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow-wrap: anywhere;
}
</style>
