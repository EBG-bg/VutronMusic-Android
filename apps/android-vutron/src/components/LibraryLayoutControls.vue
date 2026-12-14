<script setup lang="ts">
import { playlistView, playlistColumns } from '../platform/libraryLayout'
import OriginalIcon from './OriginalIcon.vue'
import AppSelect from './AppSelect.vue'
const columns = ['auto', 1, 2, 3, 4, 5, 6] as const
</script>
<template>
  <div class="library-layout-controls" role="group" :aria-label="$t('mobile.refinements.layout')">
    <button type="button" :aria-label="$t('mobile.refinements.cards')" :title="$t('mobile.refinements.cards')" :aria-pressed="playlistView === 'cards'" :class="{ selected: playlistView === 'cards' }" @click="playlistView = 'cards'"><OriginalIcon name="grid" /><span class="layout-label">{{ $t('mobile.refinements.cards') }}</span></button>
    <button type="button" :aria-label="$t('mobile.refinements.list')" :title="$t('mobile.refinements.list')" :aria-pressed="playlistView === 'list'" :class="{ selected: playlistView === 'list' }" @click="playlistView = 'list'"><OriginalIcon name="rows" /><span class="layout-label">{{ $t('mobile.refinements.list') }}</span></button>
    <Transition name="layout-count"><div v-if="playlistView === 'cards'" class="layout-count-control" :title="$t('mobile.refinements.columns')"><span class="layout-label">{{ $t('mobile.refinements.columns') }}</span><AppSelect v-model="playlistColumns" :label="$t('mobile.refinements.columns')" :options="columns.map(value => ({ value, label: value === 'auto' ? $t('mobile.refinements.autoColumns') : String(value) }))" /></div></Transition>
  </div>
</template>

<style scoped>
.library-layout-controls > button { transition: background-color 125ms ease-out, color 125ms ease-out, transform .2s ease; }
.library-layout-controls > button .original-icon { font-size: 17px; }
@media (max-width: 619px) {
  .playlist-toolbar .layout-label { display: none; }
  .playlist-toolbar .library-layout-controls > button {
    justify-content: center;
    width: 40px;
    min-height: 40px;
    padding: 0;
    background: transparent;
    border: 0;
  }
  .playlist-toolbar .library-layout-controls > button.selected { background: var(--accent-soft); }
}
.layout-count-enter-active, .layout-count-leave-active { transition: opacity 125ms ease-out, transform 125ms ease-out; }
.layout-count-enter-from, .layout-count-leave-to { opacity: 0; transform: translateX(8px); }
html[data-motion="reduced"] .library-layout-controls > button, html[data-motion="reduced"] .layout-count-enter-active, html[data-motion="reduced"] .layout-count-leave-active { transition: none; }
</style>
