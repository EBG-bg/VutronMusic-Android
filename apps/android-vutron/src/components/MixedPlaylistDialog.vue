<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useAndroidShellStore } from '../stores/androidShell'
import { vutronPlugin } from '../platform/vutronPlugin'
import type { PluginContext } from '../plugins/protocol'
import {
  closeMixedPlaylistDialog,
  openCreateMixedPlaylist,
  submitAddToMixedPlaylist,
  submitCreateMixedPlaylist,
  submitEditMixedPlaylist,
  useMixedPlaylistDialog,
} from '../composables/mixedPlaylistActions'
import { actionDialog } from '../platform/actionDialog'
import { localizeCoverError } from '../platform/featureErrors'
import {
  applyPickedCover,
  applyRestoreAutoCover,
  canRestoreAutoCover,
  createCoverDraft,
  resolveCoverPreview,
  resolveCoverSubmission,
  type CoverDraftState,
} from '../platform/playlistCoverDraft'
import { useModalFocus } from '../composables/modalFocus'
import { useModalIsolation } from '../composables/modalIsolation'
import { useSheetDrag } from '../composables/sheetDrag'
import CoverImage from './CoverImage.vue'
import FloatingField from './FloatingField.vue'
import OriginalIcon from './OriginalIcon.vue'
import PluginArtwork from './PluginArtwork.vue'
import SheetDragHandle from './SheetDragHandle.vue'

const store = useAndroidShellStore()
const { dialogState: state, dialogBusy: busy, dialogError: error } = useMixedPlaylistDialog()
const dialog = ref<HTMLElement>()
const name = ref('')
const description = ref('')
const coverDraft = ref<CoverDraftState>()
const pickingCover = ref(false)
const coverError = ref('')

const canPickCover = computed(() => Boolean(vutronPlugin.pickPlaylistCover))
const isBusy = computed(() => busy.value || pickingCover.value)
const open = () => Boolean(state.value)
useModalIsolation(dialog, open)
useModalFocus(dialog, { close: closeMixedPlaylistDialog, open, enabled: () => !actionDialog.value && !isBusy.value })
useSheetDrag(dialog, { close: closeMixedPlaylistDialog, enabled: () => open() && !actionDialog.value && !isBusy.value })

watch(state, value => {
  coverError.value = ''
  pickingCover.value = false
  if (!value) {
    coverDraft.value = undefined
    return
  }
  if (value.kind === 'edit') {
    const playlist = value.playlist
    name.value = playlist.name
    description.value = playlist.description
    coverDraft.value = createCoverDraft({
      playlistId: playlist.id,
      name: playlist.name,
      initialCover: playlist.coverUrl || '',
      automaticCover: playlist.customCover ? '' : (playlist.coverUrl || ''),
      initialCustomCover: Boolean(playlist.customCover),
      coverPluginId: playlist.coverPluginId,
      coverAccountScope: playlist.coverAccountScope,
      coverSourceContext: playlist.coverSourceContext as PluginContext | undefined,
      revision: playlist.revision,
    })
  } else if (value.kind === 'create') {
    name.value = ''
    description.value = ''
    coverDraft.value = createCoverDraft({
      playlistId: '',
      name: '',
      initialCover: '',
      automaticCover: '',
      initialCustomCover: false,
    })
  } else {
    name.value = ''
    description.value = ''
    coverDraft.value = undefined
  }
}, { immediate: true })

const title = computed(() => {
  if (!state.value) return ''
  if (state.value.kind === 'edit') return 'mobile.mixed.edit'
  if (state.value.kind === 'add') return 'mobile.mixed.addTo'
  return 'mobile.mixed.create'
})

const coverPreview = computed(() => coverDraft.value ? resolveCoverPreview(coverDraft.value) : undefined)
const restoreCoverAllowed = computed(() => Boolean(coverDraft.value && canRestoreAutoCover(coverDraft.value)))
const coverStatusKey = computed(() => {
  if (!coverDraft.value) return ''
  if (coverDraft.value.mode === 'custom') return 'mobile.playlistCover.statusPendingCustom'
  if (coverDraft.value.mode === 'auto') return 'mobile.playlistCover.statusPendingAuto'
  return coverDraft.value.snapshot.initialCustomCover ? 'mobile.playlistCover.statusCustom' : 'mobile.playlistCover.statusAuto'
})

async function pickMixedCover() {
  if (isBusy.value || !coverDraft.value || !vutronPlugin.pickPlaylistCover) return
  pickingCover.value = true
  coverError.value = ''
  try {
    const result = await vutronPlugin.pickPlaylistCover()
    if (!state.value || !coverDraft.value) return
    if (!result || result.cancelled || !result.dataUri) return
    coverDraft.value = applyPickedCover(coverDraft.value, result.dataUri)
  } catch (cause) {
    coverError.value = localizeCoverError(cause)
  } finally {
    pickingCover.value = false
  }
}

function restoreMixedCover() {
  if (isBusy.value || !coverDraft.value || !restoreCoverAllowed.value) return
  coverError.value = ''
  coverDraft.value = applyRestoreAutoCover(coverDraft.value)
}

async function submitForm() {
  if (!state.value || isBusy.value) return
  coverError.value = ''
  const submission = coverDraft.value ? resolveCoverSubmission(coverDraft.value) : { shouldSubmit: false, cover: undefined }
  const cover = submission.shouldSubmit ? submission.cover : undefined
  if (state.value.kind === 'create') {
    await submitCreateMixedPlaylist(name.value, description.value, state.value.pendingItems, cover)
  } else if (state.value.kind === 'edit') {
    await submitEditMixedPlaylist(state.value.playlist, name.value, description.value, cover)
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
      <div v-if="state" class="online-dialog-layer" :inert="Boolean(actionDialog)" @click.self="!isBusy && closeMixedPlaylistDialog()">
        <section ref="dialog" class="online-playlist-dialog mixed-playlist-dialog" tabindex="-1" role="dialog" aria-modal="true" :aria-label="$t(title)">
          <SheetDragHandle @close="!isBusy && closeMixedPlaylistDialog()" />
          <header>
            <h2>{{ $t(title) }}</h2>
            <button class="icon-button" type="button" :disabled="isBusy" :aria-label="$t('mobile.common.close')" @click="closeMixedPlaylistDialog"><OriginalIcon name="close" /></button>
          </header>

          <p v-if="error || coverError" class="inline-error" role="alert">{{ error || coverError }}</p>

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
            <fieldset :disabled="isBusy">
              <div v-if="canPickCover && coverDraft" class="mixed-cover-editor">
                <span class="mixed-cover-thumb">
                  <img v-if="coverPreview?.uri && coverPreview.isCustom && !coverPreview.usePluginArtwork" :src="coverPreview.uri" alt="" />
                  <PluginArtwork
                    v-else-if="coverPreview?.uri && coverPreview.usePluginArtwork && coverPreview.pluginId"
                    :plugin-id="coverPreview.pluginId"
                    :account-scope="coverPreview.accountScope"
                    :uri="coverPreview.uri"
                    :source-context="coverPreview.sourceContext"
                    eager
                  />
                  <CoverImage
                    v-else-if="coverPreview?.uri"
                    :src="coverPreview.uri"
                    :remote-src="coverPreview.uri.startsWith('http') ? coverPreview.uri : undefined"
                    loading="eager"
                    alt=""
                  />
                  <span v-else class="cover-fallback"><OriginalIcon name="list" /></span>
                </span>
                <div class="mixed-cover-controls">
                  <p class="setting-note mixed-cover-status">{{ coverStatusKey ? $t(coverStatusKey) : '' }}</p>
                  <div class="mixed-cover-buttons">
                    <button type="button" class="secondary-button" :disabled="isBusy" @click="pickMixedCover">
                      {{ pickingCover ? $t('mobile.playlistCover.picking') : $t('mobile.playlistCover.chooseImage') }}
                    </button>
                    <button type="button" class="text-button" :disabled="isBusy || !restoreCoverAllowed" @click="restoreMixedCover">
                      {{ $t('mobile.playlistCover.restoreAuto') }}
                    </button>
                  </div>
                </div>
              </div>
              <FloatingField :label="$t('mobile.mixed.name')" :value="name">
                <input v-model="name" type="text" required maxlength="80" autocomplete="off" :placeholder="$t('mobile.mixed.namePlaceholder')" />
              </FloatingField>
              <FloatingField :label="$t('mobile.mixed.description')" :value="description" multiline>
                <textarea v-model="description" rows="3" maxlength="500" :placeholder="$t('mobile.mixed.descriptionPlaceholder')" />
              </FloatingField>
            </fieldset>
            <footer>
              <button class="text-button" type="button" :disabled="isBusy" @click="closeMixedPlaylistDialog">{{ $t('mobile.management.cancel') }}</button>
              <button class="primary-button" type="submit" :disabled="isBusy || !name.trim()">{{ $t('mobile.mixed.save') }}</button>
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
.mixed-cover-editor { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface); }
.mixed-cover-thumb { flex: 0 0 68px; width: 68px; height: 68px; border-radius: 12px; overflow: hidden; display: grid; place-items: center; background: var(--color-body-bg); border: 1px solid var(--line); }
.mixed-cover-thumb img, .mixed-cover-thumb :deep(img), .mixed-cover-thumb :deep(.plugin-artwork) { display: block; width: 100%; height: 100%; object-fit: cover; }
.mixed-cover-thumb .cover-fallback { display: grid; place-items: center; width: 100%; height: 100%; color: var(--accent); font-size: 24px; }
.mixed-cover-controls { flex: 1; min-width: 0; display: grid; gap: 6px; }
.mixed-cover-status { margin: 0; font-size: calc(11.5px * var(--ui-font-scale, 1)); }
.mixed-cover-buttons { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.mixed-cover-buttons button { min-height: 40px; }
</style>
