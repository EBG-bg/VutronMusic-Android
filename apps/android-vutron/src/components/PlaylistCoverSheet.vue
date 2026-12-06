<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { musicPluginBridge } from '../plugins/bridge'
import { vutronPlugin } from '../platform/vutronPlugin'
import { actionDialog } from '../platform/actionDialog'
import { localizeCoverError } from '../platform/featureErrors'
import {
  applyPickedCover,
  applyRestoreAutoCover,
  canRestoreAutoCover,
  createCoverDraft,
  isCoverTargetValid,
  resolveCoverPreview,
  resolveCoverSubmission,
  type CoverDraftState,
  type CoverTargetSnapshot,
} from '../platform/playlistCoverDraft'
import { useModalFocus } from '../composables/modalFocus'
import { useModalIsolation } from '../composables/modalIsolation'
import { useSheetDrag } from '../composables/sheetDrag'
import CoverImage from './CoverImage.vue'
import OriginalIcon from './OriginalIcon.vue'
import PluginArtwork from './PluginArtwork.vue'
import SheetDragHandle from './SheetDragHandle.vue'

const props = withDefaults(defineProps<{
  open: boolean
  target?: CoverTargetSnapshot
  pickerMode?: 'plugin' | 'mixed'
  currentPluginId?: string
  currentAccountScope?: string
  pluginEnabled?: boolean
  busy?: boolean
  save: (cover: string) => Promise<boolean | void>
}>(), {
  pickerMode: 'plugin',
  pluginEnabled: true,
  busy: false,
})

const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()

const sheet = ref<HTMLElement>()
const draft = ref<CoverDraftState>()
const picking = ref(false)
const saving = ref(false)
const sheetError = ref('')

const isBusy = computed(() => props.busy || picking.value || saving.value)
const isOpen = () => Boolean(props.open && draft.value)

function requestClose() {
  if (isBusy.value) return
  sheetError.value = ''
  emit('close')
}

useModalIsolation(sheet, isOpen)
useModalFocus(sheet, { close: requestClose, open: isOpen, enabled: () => !actionDialog.value && !isBusy.value })
useSheetDrag(sheet, { close: requestClose, enabled: () => isOpen() && !actionDialog.value && !isBusy.value })

watch(() => [props.open, props.target] as const, ([open, target]) => {
  if (open && target) {
    draft.value = createCoverDraft(target)
    sheetError.value = ''
    picking.value = false
    saving.value = false
  } else if (!open) {
    draft.value = undefined
    sheetError.value = ''
    picking.value = false
    saving.value = false
  }
}, { immediate: true })

watch(() => [props.currentPluginId, props.currentAccountScope, props.pluginEnabled] as const, ([pluginId, accountScope, enabled]) => {
  if (!props.open || !draft.value) return
  if (!isCoverTargetValid(draft.value.snapshot, pluginId, accountScope, enabled)) {
    draft.value = undefined
    sheetError.value = ''
    emit('close')
  }
})

const preview = computed(() => draft.value ? resolveCoverPreview(draft.value) : undefined)
const restoreAllowed = computed(() => Boolean(draft.value && canRestoreAutoCover(draft.value)))
const statusKey = computed(() => {
  if (!draft.value) return ''
  if (draft.value.mode === 'custom') return 'mobile.playlistCover.statusPendingCustom'
  if (draft.value.mode === 'auto') return 'mobile.playlistCover.statusPendingAuto'
  return draft.value.snapshot.initialCustomCover ? 'mobile.playlistCover.statusCustom' : 'mobile.playlistCover.statusAuto'
})

async function pickImage() {
  if (isBusy.value || !draft.value) return
  const picker = props.pickerMode === 'mixed' ? vutronPlugin.pickPlaylistCover : musicPluginBridge.pickPlaylistCover
  if (!picker) {
    sheetError.value = localizeCoverError('COVER_UNSUPPORTED')
    return
  }
  picking.value = true
  sheetError.value = ''
  try {
    const result = await picker()
    if (!props.open || !draft.value) return
    if (!result || result.cancelled || !result.dataUri) return
    draft.value = applyPickedCover(draft.value, result.dataUri)
  } catch (cause) {
    if (props.open) sheetError.value = localizeCoverError(cause)
  } finally {
    picking.value = false
  }
}

function restoreAuto() {
  if (isBusy.value || !draft.value || !restoreAllowed.value) return
  sheetError.value = ''
  draft.value = applyRestoreAutoCover(draft.value)
}

async function submit() {
  if (isBusy.value || !draft.value) return
  if (!isCoverTargetValid(draft.value.snapshot, props.currentPluginId, props.currentAccountScope, props.pluginEnabled)) {
    sheetError.value = localizeCoverError('PLUGIN_ACCOUNT_CHANGED')
    return
  }
  const submission = resolveCoverSubmission(draft.value)
  if (!submission.shouldSubmit || submission.cover === undefined) {
    emit('close')
    return
  }
  saving.value = true
  sheetError.value = ''
  try {
    const ok = await props.save(submission.cover)
    if (ok !== false) emit('close')
  } catch (cause) {
    sheetError.value = localizeCoverError(cause)
  } finally {
    saving.value = false
  }
}

function handleBack(): boolean {
  if (!props.open) return false
  if (!isBusy.value) requestClose()
  return true
}

defineExpose({ handleBack })
</script>

<template>
  <Teleport to="body">
    <Transition name="online-dialog">
      <div v-if="open && draft" class="cover-sheet-layer" :inert="Boolean(actionDialog)" @click.self="requestClose">
        <section
          ref="sheet"
          class="cover-sheet-panel"
          tabindex="-1"
          role="dialog"
          aria-modal="true"
          :aria-label="$t('mobile.playlistCover.title')"
        >
          <SheetDragHandle @close="requestClose" />
          <header class="cover-sheet-header">
            <h3>{{ $t('mobile.playlistCover.title') }}</h3>
            <button
              class="icon-button"
              type="button"
              :disabled="isBusy"
              :aria-label="$t('mobile.common.close')"
              @click="requestClose"
            >
              <OriginalIcon name="close" />
            </button>
          </header>

          <p v-if="sheetError" class="inline-error" role="alert">{{ sheetError }}</p>

          <div class="cover-preview-card">
            <span class="cover-preview-box">
              <img v-if="preview?.uri && preview.isCustom && !preview.usePluginArtwork" :src="preview.uri" alt="" />
              <PluginArtwork
                v-else-if="preview?.uri && preview.usePluginArtwork && preview.pluginId"
                :plugin-id="preview.pluginId"
                :account-scope="preview.accountScope"
                :uri="preview.uri"
                :source-context="preview.sourceContext"
                eager
              />
              <CoverImage
                v-else-if="preview?.uri"
                :src="preview.uri"
                :remote-src="preview.uri.startsWith('http') ? preview.uri : undefined"
                loading="eager"
                alt=""
              />
              <span v-else class="cover-fallback"><OriginalIcon name="library" /></span>
            </span>
            <div class="cover-preview-meta">
              <b>{{ draft.snapshot.name }}</b>
              <p class="setting-note">{{ statusKey ? $t(statusKey) : '' }}</p>
              <p class="setting-note cover-local-hint">{{ $t('mobile.playlistCover.localOnlyHint') }}</p>
            </div>
          </div>

          <div class="cover-draft-actions">
            <button type="button" class="secondary-button" :disabled="isBusy" @click="pickImage">
              {{ picking ? $t('mobile.playlistCover.picking') : $t('mobile.playlistCover.chooseImage') }}
            </button>
            <button type="button" class="text-button" :disabled="isBusy || !restoreAllowed" @click="restoreAuto">
              {{ $t('mobile.playlistCover.restoreAuto') }}
            </button>
          </div>

          <footer class="cover-sheet-footer">
            <button type="button" class="text-button" :disabled="isBusy" @click="requestClose">{{ $t('mobile.management.cancel') }}</button>
            <button type="button" class="primary-button" :disabled="isBusy" @click="submit">
              {{ saving ? $t('mobile.playlistCover.saving') : $t('mobile.playlistCover.save') }}
            </button>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.cover-sheet-layer {
  position: fixed;
  inset: 0;
  z-index: 460;
  display: grid;
  align-items: end;
  padding: 12px;
  background: var(--scrim);
  backdrop-filter: blur(5px);
  -webkit-backdrop-filter: blur(5px);
}
.cover-sheet-panel {
  width: min(100%, 440px);
  max-height: calc(100dvh - 32px);
  overflow: auto;
  box-sizing: border-box;
  margin: 0 auto;
  padding: 16px 18px calc(16px + env(safe-area-inset-bottom));
  border: 1px solid var(--line);
  border-radius: 22px;
  background: var(--color-body-bg);
  color: var(--ink);
  box-shadow: var(--shadow-float);
  display: grid;
  gap: 14px;
}
.cover-sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line);
}
.cover-sheet-header h3 {
  margin: 0;
  font-size: calc(16.5px * var(--ui-font-scale, 1));
  font-weight: 700;
}
.cover-sheet-header .icon-button {
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  border-radius: 12px;
}
.cover-preview-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
}
.cover-preview-box {
  flex: 0 0 88px;
  width: 88px;
  height: 88px;
  border-radius: 14px;
  overflow: hidden;
  display: grid;
  place-items: center;
  background: var(--surface-card, var(--color-body-bg));
  border: 1px solid var(--line);
}
.cover-preview-box img,
.cover-preview-box :deep(img),
.cover-preview-box :deep(.plugin-artwork) {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.cover-preview-box .cover-fallback {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  color: var(--accent);
  font-size: 28px;
}
.cover-preview-meta {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 4px;
}
.cover-preview-meta b {
  font-size: calc(14px * var(--ui-font-scale, 1));
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cover-preview-meta .setting-note {
  margin: 0;
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.cover-local-hint {
  opacity: 0.85;
}
.cover-draft-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.cover-draft-actions button {
  min-height: 44px;
}
.cover-sheet-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--line);
}
.cover-sheet-footer button {
  min-height: 44px;
}
</style>
