<script setup lang="ts">
import { ref } from 'vue'
import { Download, ExternalLink, FolderOpen } from '@lucide/vue'
import { useModalFocus } from '../composables/modalFocus'
import { useModalIsolation } from '../composables/modalIsolation'
import { vutronPlugin } from '../platform/vutronPlugin'

const props = defineProps<{ skip: boolean }>()
const emit = defineEmits<{ close: []; choose: [skip: boolean] }>()
const dialog = ref<HTMLElement>()
const skipNext = ref(props.skip)
const saving = ref(false)
const status = ref('')
useModalIsolation(dialog)
useModalFocus(dialog, { close: () => emit('close') })

async function saveTool() {
  if (!vutronPlugin.saveDesktopExporter || saving.value) return
  status.value = ''
  saving.value = true
  try {
    const { saved } = await vutronPlugin.saveDesktopExporter()
    if (saved) status.value = 'mobile.mobile150.toolSaved'
  } catch { status.value = 'mobile.mobile150.toolFailed' }
  finally { saving.value = false }
}
</script>
<template>
  <Teleport to="body">
    <div class="import-layer" @click.self="emit('close')">
      <section ref="dialog" class="import-guide" role="dialog" aria-modal="true" aria-labelledby="import-heading" tabindex="-1">
        <h2 id="import-heading">{{ $t('mobile.library.importDesktop') }}</h2>
        <ol>
          <li>{{ $t('mobile.mobile150.exportPc') }}</li>
          <li>{{ $t('mobile.mobile150.exportZip') }}</li>
          <li>{{ $t('mobile.mobile150.importZip') }}</li>
        </ol>
        <div class="tool-links">
          <button v-if="vutronPlugin.saveDesktopExporter" class="secondary-button" type="button" :disabled="saving" @click="saveTool"><Download :size="17" aria-hidden="true" />{{ $t('mobile.mobile150.tool') }}</button>
          <a class="text-button" href="https://github.com/EBG-bg/VutronMusic-Android/tree/main/tools" rel="noopener noreferrer" target="_blank">{{ $t('mobile.mobile150.toolSite') }}<ExternalLink :size="15" aria-hidden="true" /></a>
        </div>
        <p v-if="status" role="status">{{ $t(status) }}</p>
        <label><input v-model="skipNext" type="checkbox" />{{ $t('mobile.mobile150.skipGuide') }}</label>
        <footer>
          <button type="button" class="text-button" @click="emit('close')">{{ $t('mobile.management.cancel') }}</button>
          <button type="button" class="primary-button" :disabled="saving" @click="emit('choose', skipNext)"><FolderOpen :size="17" aria-hidden="true" />{{ $t('mobile.mobile150.chooseZip') }}</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>
<style scoped>
.import-layer {
  position: fixed; inset: 0; display: grid; place-items: center; z-index: 500;
  background: var(--scrim); padding: max(16px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
  grid-template-rows: minmax(0, 1fr);
}
.import-guide {
  width: min(100%, 430px); min-width: 0; max-height: 100%; overflow: auto; overscroll-behavior: contain;
  background: var(--color-body-bg); color: var(--ink); padding: 18px 18px 0; border-radius: var(--radius-sheet);
  font-size: calc(14px * var(--ui-font-scale, 1)); line-height: 1.55; overflow-wrap: anywhere; box-shadow: var(--shadow-float);
}
h2 { margin: 0; font-size: 1.2em; }
ol { padding-inline-start: 1.5em; margin: 12px 0; }
li + li { margin-top: 6px; }
li::marker { color: var(--accent-ink); font-weight: 650; }
.tool-links, footer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
button, a, label { display: inline-flex; min-height: 44px; gap: 7px; align-items: center; white-space: normal; }
label { margin: 4px 0; }
input { accent-color: var(--accent); width: 17px; height: 17px; }
footer { position: sticky; bottom: 0; justify-content: flex-end; padding: 10px 0 14px; border-top: 1px solid var(--line); background: var(--color-body-bg); }
</style>
