<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useAndroidShellStore } from '../stores/androidShell'
import {
  closeMixedPlaylistDialog,
  openCreateMixedPlaylist,
  submitAddToMixedPlaylist,
  submitCreateMixedPlaylist,
  submitEditMixedPlaylist,
  useMixedPlaylistDialog,
} from '../composables/mixedPlaylistActions'
import { actionDialog } from '../platform/actionDialog'
import { useModalFocus } from '../composables/modalFocus'
import { useModalIsolation } from '../composables/modalIsolation'
import { useSheetDrag } from '../composables/sheetDrag'
import FloatingField from './FloatingField.vue'
import OriginalIcon from './OriginalIcon.vue'
import SheetDragHandle from './SheetDragHandle.vue'

const store = useAndroidShellStore()
const { dialogState: state, dialogBusy: busy, dialogError: error } = useMixedPlaylistDialog()
const dialog = ref<HTMLElement>()
const name = ref('')
const description = ref('')

const open = () => Boolean(state.value)
useModalIsolation(dialog, open)
useModalFocus(dialog, { close: closeMixedPlaylistDialog, open, enabled: () => !actionDialog.value && !busy.value })
useSheetDrag(dialog, { close: closeMixedPlaylistDialog, enabled: () => open() && !actionDialog.value && !busy.value })

watch(state, value => {
  if (!value) return
  if (value.kind === 'edit') {
    name.value = value.playlist.name
    description.value = value.playlist.description
  } else {
    name.value = ''
    description.value = ''
  }
}, { immediate: true })

const title = computed(() => {
  if (!state.value) return ''
  if (state.value.kind === 'edit') return 'mobile.mixed.edit'
  if (state.value.kind === 'add') return 'mobile.mixed.addTo'
  return 'mobile.mixed.create'
})

async function submitForm() {
  if (!state.value) return
  if (state.value.kind === 'create') {
    await submitCreateMixedPlaylist(name.value, description.value, state.value.pendingItems)
  } else if (state.value.kind === 'edit') {
    await submitEditMixedPlaylist(state.value.playlist, name.value, description.value)
  }
}

function switchToCreateAndAdd() {
  if (state.value?.kind !== 'add') return
  openCreateMixedPlaylist(state.value.items, state.value.itemLabel)
}
</script>

<template>
  <Teleport to="body">
    <Transition name="online-dialog">
      <div v-if="state" class="online-dialog-layer" :inert="Boolean(actionDialog)" @click.self="closeMixedPlaylistDialog">
        <section ref="dialog" class="online-playlist-dialog mixed-playlist-dialog" tabindex="-1" role="dialog" aria-modal="true" :aria-label="$t(title)">
          <SheetDragHandle @close="closeMixedPlaylistDialog" />
          <header>
            <h2>{{ $t(title) }}</h2>
            <button class="icon-button" type="button" :disabled="busy" :aria-label="$t('mobile.common.close')" @click="closeMixedPlaylistDialog"><OriginalIcon name="close" /></button>
          </header>

          <p v-if="error" class="inline-error" role="alert">{{ error }}</p>

          <div v-if="state.kind === 'add'" class="online-playlist-picker">
            <p class="setting-note">{{ state.itemLabel }}</p>
            <p class="setting-note">{{ $t('mobile.mixed.addHeading') }}</p>
            <button type="button" class="secondary-button mixed-create-add" :disabled="busy" @click="switchToCreateAndAdd"><OriginalIcon name="plus" />{{ $t('mobile.mixed.createAndAdd') }}</button>
            <p v-if="store.mixedPlaylistsLoading && !store.mixedPlaylists.length" class="setting-note" role="status">{{ $t('mobile.mixed.loading') }}</p>
            <button v-for="playlist in store.mixedPlaylists" :key="playlist.id" class="online-playlist-choice" type="button" :disabled="busy" @click="submitAddToMixedPlaylist(playlist, state.items)">
              <OriginalIcon name="library" />
              <span><b>{{ playlist.name }}</b><small>{{ $t('mobile.common.tracks', { count: playlist.trackCount }) }}</small></span>
              <OriginalIcon name="plus" />
            </button>
            <p v-if="!store.mixedPlaylistsLoading && !store.mixedPlaylists.length" class="setting-note">{{ $t('mobile.mixed.empty') }}</p>
          </div>

          <form v-else @submit.prevent="submitForm">
            <p v-if="state.kind === 'create' && state.itemLabel" class="setting-note">{{ state.itemLabel }}</p>
            <p v-if="state.kind === 'create'" class="setting-note">{{ $t('mobile.mixed.createHint') }}</p>
            <fieldset :disabled="busy">
              <FloatingField :label="$t('mobile.mixed.name')" :value="name">
                <input v-model="name" type="text" required maxlength="80" autocomplete="off" :placeholder="$t('mobile.mixed.namePlaceholder')" />
              </FloatingField>
              <FloatingField :label="$t('mobile.mixed.description')" :value="description" multiline>
                <textarea v-model="description" rows="3" maxlength="500" :placeholder="$t('mobile.mixed.descriptionPlaceholder')" />
              </FloatingField>
            </fieldset>
            <footer>
              <button class="text-button" type="button" :disabled="busy" @click="closeMixedPlaylistDialog">{{ $t('mobile.management.cancel') }}</button>
              <button class="primary-button" type="submit" :disabled="busy || !name.trim()">{{ $t('mobile.mixed.save') }}</button>
            </footer>
          </form>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.online-dialog-layer { position: fixed; inset: 0; z-index: 450; display: grid; align-items: center; padding: 16px; background: var(--scrim); backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px); }
.online-playlist-dialog { width: min(100%, 440px); max-height: calc(100dvh - 40px); overflow: auto; box-sizing: border-box; margin: auto; padding: 18px; border: 1px solid var(--line); border-radius: 22px; background: var(--color-body-bg); color: var(--ink); box-shadow: var(--shadow-float); }
header { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-bottom: 10px; margin-bottom: 14px; border-bottom: 1px solid var(--line); }
header .icon-button { flex: 0 0 44px; width: 44px; height: 44px; border-radius: 12px; }
h2 { margin: 0; font-size: calc(17px * var(--ui-font-scale, 1)); font-weight: 700; overflow-wrap: anywhere; }
fieldset { display: grid; gap: 12px; border: 0; padding: 0; margin: 10px 0 0; min-width: 0; }
footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.online-playlist-picker { display: grid; gap: 8px; }
.mixed-create-add { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; }
.online-playlist-choice { display: flex; align-items: center; gap: 10px; width: 100%; padding: 11px 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface-card); color: var(--ink); text-align: left; }
.online-playlist-choice span { flex: 1; min-width: 0; }
.online-playlist-choice b, .online-playlist-choice small { display: block; overflow: hidden; text-overflow: ellipsis; }
.online-playlist-choice small { margin-top: 3px; color: var(--muted); font-size: calc(11px * var(--ui-font-scale, 1)); font-variant-numeric: tabular-nums; }
</style>
