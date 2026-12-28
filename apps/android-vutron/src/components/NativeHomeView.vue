<script setup lang="ts">
import { computed, inject, nextTick, onActivated, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAndroidShellStore } from '../stores/androidShell'
import type { VutronTrack } from '../platform/vutronPlugin'
import { isCurrentTrack } from '../platform/currentTrack'
import { navigationPreviewKey, type HomeShelfPositions } from '../composables/navigationPreview'
import { vTrackMenu } from '../composables/trackActionMenu'
import originalBrandLogo from '../../../../src/renderer/assets/images/vutronmusic-icon.png?url'
import { coverOf } from '../platform/coverSource'
import CoverImage from './CoverImage.vue'
import OriginalIcon from './OriginalIcon.vue'
import OnlinePlaylistCard from './OnlinePlaylistCard.vue'
import TrackMenuButton from './TrackMenuButton.vue'

const props = defineProps<{
  heroIndex: number
  shelfPositions: HomeShelfPositions
  mixedSupported?: boolean
  bilibiliAvailable?: boolean
  bilibiliEnabled?: boolean
}>()
const emit = defineEmits<{
  navigate: [tab: 'home' | 'search' | 'library']
  refresh: []
  hero: [index: number]
  heroSelect: [index: number]
  heroMove: [direction: -1 | 1]
  menu: [track: VutronTrack]
  openMixed: []
  openRadio: []
  openBilibili: []
}>()
const { t } = useI18n()
const store = useAndroidShellStore()
const preview = inject(navigationPreviewKey, false)
const shelfOwner = store.profile?.userId
const home = ref<HTMLElement>()
const shelves = () => home.value?.querySelectorAll<HTMLElement>('[data-home-shelf]') ?? []
const heroEntries = computed(() => {
  const banners = store.homeData.banners
  if (!preview || banners.length <= 3) return banners.map((banner, index) => ({ banner, index }))
  const length = banners.length
  const center = ((props.heroIndex % length) + length) % length
  return [-1, 0, 1].map(delta => {
    const index = (center + delta + length) % length
    return { banner: banners[index]!, index }
  })
})
function previewItems<T>(items: T[], shelf: string) {
  return preview ? items.slice(0, Math.max(8, props.shelfPositions.get(shelf)?.previewCount ?? 0)) : items
}
const playlistFilter = ref('')
const playlistField = ref<HTMLInputElement>()
const filtering = ref(false)
async function togglePlaylistFilter() {
  filtering.value = !filtering.value
  playlistFilter.value = ''
  if (filtering.value) {
    await nextTick()
    playlistField.value?.focus({ preventScroll: true })
  }
}
const recommendations = computed(() => {
  const query = playlistFilter.value.trim().normalize('NFKC').toLowerCase()
  const list = previewItems(store.homeData.playlists, 'playlists')
  return !query ? list : list.filter(item =>
    [item.name, item.copywriter].some(text => text?.normalize('NFKC').toLowerCase().includes(query)))
})
const hasRecommendations = computed(() => {
  const { playlists, dailyTracks, artists, albums, charts } = store.homeData
  return Boolean(playlists.length || dailyTracks.length || artists.length || albums.length || charts.length)
})
const charts = computed(() => previewItems(store.homeData.charts, 'charts'))
const showQuickHub = computed(() => Boolean(props.mixedSupported || store.onlineAvailable || props.bilibiliAvailable))
const bilibiliSubtitle = computed(() => {
  if (!props.bilibiliEnabled) return t('mobile.bilibili.quickEnable')
  return store.bilibiliLoggedIn && store.bilibiliProfile?.nickname
    ? store.bilibiliProfile.nickname
    : t('mobile.bilibili.quickReady')
})
function restoreShelves() {
  for (const shelf of shelves()) {
    const position = props.shelfPositions.get(shelf.dataset.homeShelf!)
    if (position || shelf.scrollLeft) shelf.scrollTo({ left: position?.left ?? 0, behavior: 'instant' })
  }
}
onMounted(restoreShelves)
if (preview) onActivated(restoreShelves)
onBeforeUnmount(() => {
  if (preview || shelfOwner !== store.profile?.userId) return
  for (const shelf of shelves()) {
    const name = shelf.dataset.homeShelf!
    const left = shelf.scrollLeft
    if (left <= 0) { props.shelfPositions.delete(name); continue }
    const right = shelf.getBoundingClientRect().right
    const next = Array.from(shelf.children).findIndex(card => card.getBoundingClientRect().left >= right)
    // Include one card beyond the visible edge so the inert swipe preview can
    // render the saved position even when the user moved past its first group.
    props.shelfPositions.set(name, { left, previewCount: next < 0 ? shelf.children.length : next + 1 })
  }
})
const currentDailyIndex = computed(() => store.homeData.dailyTracks.slice(0, 8).findIndex(track => isCurrentTrack(track, store.playback.track, 'netease:' + (store.profile?.userId || 0))))
function heroPosition(index: number) {
  const length = store.homeData.banners.length
  const delta = (index - props.heroIndex + length) % length
  return delta === 0 ? 'hero-center' : delta === 1 ? 'hero-right' : delta === length - 1 ? 'hero-left' : 'hero-hidden'
}
let heroTouchStart: Touch | undefined
function endHeroSwipe(event: TouchEvent) {
  const start = heroTouchStart, end = event.changedTouches[0]
  heroTouchStart = undefined
  if (!start || !end || start.identifier !== end.identifier) return
  const dx = end.clientX - start.clientX, dy = end.clientY - start.clientY
  if (Math.abs(dx) >= Math.max(35, Math.abs(dy) * 1.35)) emit('heroMove', dx < 0 ? 1 : -1)
}
</script>

<template>
  <section ref="home" class="page home-page">
    <div class="home-greeting"><div><h2>{{ $t('mobile.home.forYou') }}</h2></div><button class="home-search-shortcut" type="button" :aria-label="$t('mobile.shellUi.searchMusic')" @click="emit('navigate', 'search')"><OriginalIcon name="search" /></button></div>
    <div v-if="store.homeData.banners.length" class="hero-carousel" :aria-label="$t('mobile.shellUi.carousel')" @touchstart.passive="heroTouchStart = $event.touches.length === 1 ? $event.touches[0] : undefined" @touchend.passive="endHeroSwipe" @touchcancel="heroTouchStart = undefined">
      <button v-for="entry in heroEntries" :key="`${entry.banner.id}-${entry.index}`" class="hero-card" :class="heroPosition(entry.index)" :tabindex="heroPosition(entry.index) === 'hero-hidden' ? -1 : 0" :aria-hidden="heroPosition(entry.index) === 'hero-hidden'" type="button" @click="emit('hero', entry.index)">
        <CoverImage :src="entry.banner.picLocalUri || entry.banner.picUrl" :remote-src="entry.banner.picUrl" loading="eager" alt="" /><span class="hero-shade"></span><span class="hero-label">{{ entry.banner.typeTitle || $t('mobile.home.daily') }}</span>
      </button>
      <div class="hero-dots"><button v-for="entry in heroEntries" :key="`dot-${entry.banner.id}-${entry.index}`" type="button" :class="{ active: entry.index === heroIndex }" :aria-label="$t('mobile.shellUi.carouselItem', { count: entry.index + 1 })" @click="emit('heroSelect', entry.index)"></button></div>
    </div>

    <div v-if="showQuickHub" class="home-quick-hub" role="navigation" :aria-label="$t('nav.library')">
      <button v-if="mixedSupported" type="button" class="home-quick-card" @click="emit('openMixed')">
        <span class="home-quick-icon accent"><OriginalIcon name="library" /></span>
        <span class="home-quick-copy">
          <b>{{ $t('mobile.mixed.title') }}</b>
          <small>{{ store.mixedPlaylists.length ? $t('mobile.shellUi.playlists', { count: store.mixedPlaylists.length }) : $t('mobile.mixed.quickSubtitle') }}</small>
        </span>
      </button>
      <button v-if="store.onlineAvailable" type="button" class="home-quick-card" @click="emit('openRadio')">
        <span class="home-quick-icon radio"><OriginalIcon name="explore" /></span>
        <span class="home-quick-copy">
          <b>{{ $t('mobile.radio.entry') }}</b>
          <small>{{ $t('mobile.radio.quickSubtitle') }}</small>
        </span>
      </button>
      <button v-if="bilibiliAvailable" type="button" class="home-quick-card" @click="emit('openBilibili')">
        <span class="home-quick-icon bilibili"><OriginalIcon name="play" /></span>
        <span class="home-quick-copy">
          <b>{{ $t('mobile.bilibili.title') }}</b>
          <small>{{ bilibiliSubtitle }}</small>
        </span>
      </button>
    </div>

    <div v-if="!hasRecommendations && !store.homeLoading && !store.error" class="home-empty">
      <OriginalIcon name="logo" />
      <b>{{ $t('mobile.home.discover') }}</b>
      <button class="secondary-button" type="button" @click="emit('refresh')">
        <OriginalIcon name="refresh" />{{ $t('mobile.shellUi.refreshRecommendations') }}
      </button>
    </div>
    <section v-if="store.homeData.playlists.length" class="home-section">
      <div class="home-section-title"><div><h3>{{ $t('home.recommendPlaylist') }}</h3></div>
        <button type="button" class="icon-button playlist-filter-toggle" :aria-expanded="filtering" :aria-label="$t(filtering ? 'mobile.common.close' : 'mobile.shellUi.searchPlaylists')" @click="togglePlaylistFilter"><OriginalIcon :name="filtering ? 'close' : 'search'" /></button>
        <button class="text-button" type="button" @click="emit('navigate', 'library')">{{ $t('mobile.common.more') }}</button></div>
      <label v-if="filtering" class="search-box">
        <span><OriginalIcon name="search" /></span>
        <input ref="playlistField" v-model="playlistFilter" type="search" :placeholder="$t('mobile.shellUi.searchPlaylists')" :aria-label="$t('mobile.shellUi.searchPlaylists')" @keydown.esc.stop="togglePlaylistFilter" />
      </label>
      <p v-if="filtering && !recommendations.length" class="setting-note" role="status">{{ $t('mobile.mobile150.empty') }}</p>
      <div class="horizontal-cards" data-home-shelf="playlists"><OnlinePlaylistCard v-for="item in recommendations" :key="item.id" :playlist="item" :subtitle="item.copywriter || t('mobile.shellUi.songs', { count: item.trackCount ?? 0 })" shelf /></div>
    </section>
    <section v-if="store.homeData.dailyTracks.length" class="home-section">
      <div class="home-section-title"><div><h3>{{ $t('mobile.home.daily') }}</h3></div></div>
      <div class="home-track-strip" data-home-shelf="daily"><div v-for="(track,index) in store.homeData.dailyTracks.slice(0, 8)" :key="track.id" class="home-track-card" :class="{'track-current':index===currentDailyIndex}" :aria-current="index===currentDailyIndex?'true':undefined" role="button" tabindex="0" v-track-menu="preview ? undefined : () => emit('menu', track)" @click="store.play(track)" @keydown.enter.self.prevent="store.play(track)" @keydown.space.self.prevent="store.play(track)"><CoverImage v-if="coverOf(track)" :src="coverOf(track)" :remote-src="track.picUrl" alt="" loading="lazy" /><span v-else class="home-track-fallback"><img class="original-cover-placeholder" :src="originalBrandLogo" alt="" /></span><span><b>{{ track.name }}</b><small>{{ track.artists?.join(' / ') || track.album || t('mobile.shellUi.neteaseMusic') }}</small></span><TrackMenuButton :name="track.name" @open="emit('menu', track)" /></div></div>
    </section>
    <section v-if="store.homeData.artists.length" class="home-section"><div class="home-section-title"><div><h3>{{ $t('mobile.shellUi.recommendedArtists') }}</h3></div></div><div class="horizontal-cards artist-cards" data-home-shelf="artists"><button v-for="item in store.homeData.artists.slice(0, 12)" :key="item.id" class="home-cover-card artist-card" type="button" @click="store.openEntityTracks('artists', item.id, item.name, item.picUrl)"><span class="home-cover artist-cover"><CoverImage v-if="coverOf(item)" :src="coverOf(item)" :remote-src="item.picUrl" alt="" loading="lazy" /><span v-else><img class="original-cover-placeholder" :src="originalBrandLogo" alt="" /></span></span><b>{{ item.name }}</b></button></div></section>
    <section v-if="store.homeData.albums.length" class="home-section"><div class="home-section-title"><div><h3>{{ $t('nav.newAlbum') }}</h3></div></div><div class="horizontal-cards" data-home-shelf="albums"><button v-for="item in store.homeData.albums" :key="item.id" class="home-cover-card" type="button" @click="store.openEntityTracks('albums', item.id, item.name, item.picUrl)"><span class="home-cover"><CoverImage v-if="coverOf(item)" :src="coverOf(item)" :remote-src="item.picUrl" alt="" loading="lazy" /><span v-else><img class="original-cover-placeholder" :src="originalBrandLogo" alt="" /></span></span><b>{{ item.name }}</b><small>{{ item.artists?.map(artist => artist.name).join(' / ') || t('mobile.shellUi.newRelease') }}</small></button></div></section>
    <section v-if="store.homeData.charts.length" class="home-section home-bottom-section"><div class="home-section-title"><div><h3>{{ $t('nav.chart') }}</h3></div></div><div class="horizontal-cards" data-home-shelf="charts"><OnlinePlaylistCard v-for="item in charts" :key="item.id" :playlist="item" :subtitle="item.copywriter || t('mobile.shellUi.neteaseCharts')" shelf /></div></section>
    <div v-if="store.homeLoading" class="home-loading"><i></i><i></i><i></i><span>{{ $t('mobile.home.updating') }}</span></div>
  </section>
</template>

<style scoped>
.playlist-filter-toggle { margin-left: auto; flex-shrink: 0; }
.home-quick-hub {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 8px;
  margin-top: 12px;
}
.home-quick-card {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px;
  border: 0;
  border-radius: var(--radius-card);
  color: var(--ink);
  background: var(--surface);
  text-align: start;
}
.home-quick-card:enabled:active { transform: scale(.97); background: var(--accent-soft); }
.home-quick-icon {
  width: 36px;
  height: 36px;
  flex: 0 0 36px;
  display: grid;
  place-items: center;
  font-size: 20px;
  border-radius: 50%;
  color: var(--accent-ink);
  background: var(--accent-soft);
}
.home-quick-icon.radio {
  font-size: 26px;
  color: color-mix(in srgb, #8061cf 75%, var(--ink));
  background: color-mix(in srgb, #8061cf 15%, var(--surface));
}
.home-quick-icon.bilibili {
  font-size: 15px;
  color: color-mix(in srgb, #ec638a 72%, var(--ink));
  background: color-mix(in srgb, #ec638a 14%, var(--surface));
}
.home-quick-copy { min-width: 0; overflow-wrap: anywhere; text-wrap: balance; }
.home-quick-copy b { display: block; font-size: .84375rem; font-weight: 680; line-height: 1.35; }
.home-quick-copy small { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; margin-top: 3px; color: var(--muted); font-size: .71875rem; line-height: 1.4; }
@media (max-width: 520px) {
  .home-quick-hub:has(> :nth-child(3)) .home-quick-card { flex-direction: column; padding: 10px 4px; text-align: center; gap: 6px; }
  .home-quick-hub:has(> :nth-child(3)) .home-quick-copy { max-width: 100%; }
}
@media (max-width: 359px) {
  .home-quick-card { flex-direction: column; padding: 10px 4px; text-align: center; gap: 6px; }
  .home-quick-copy { max-width: 100%; }
}
@media (max-width: 520px) {
  .home-quick-hub:lang(en):has(> :nth-child(3)) {
    grid-auto-columns: minmax(min(7.5rem, 80%), 1fr);
    margin-inline: calc(-1 * var(--page-gutter));
    padding-inline: var(--page-gutter);
    overflow-x: auto;
    scrollbar-width: none;
    scroll-padding-inline: var(--page-gutter);
    scroll-snap-type: x proximity;
  }
  .home-quick-hub:lang(en) .home-quick-card { scroll-snap-align: start; }
}
</style>
