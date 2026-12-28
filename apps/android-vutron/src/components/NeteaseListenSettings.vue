<script setup lang="ts">
import { ref, watch } from 'vue'
import { vutronPlugin } from '../platform/vutronPlugin'
import SettingsSwitchRow from './SettingsSwitchRow.vue'
import OriginalIcon from './OriginalIcon.vue'

const props = defineProps<{ userId: number; preview?: boolean }>()
const enabled = ref(false), busy = ref(true), failed = ref(false)
let request = 0

async function refresh(next?: boolean) {
  const token = ++request, userId = props.userId
  busy.value = true
  failed.value = false
  try {
    const result = next === undefined
      ? await vutronPlugin.getNeteaseListenSync({ userId })
      : await vutronPlugin.setNeteaseListenSync({ userId, enabled: next })
    if (token === request) enabled.value = result.enabled
  } catch {
    if (token === request) failed.value = true
  } finally {
    if (token === request) busy.value = false
  }
}

watch(() => [props.userId, props.preview] as const, ([, preview], _, onCleanup) => {
  enabled.value = false
  busy.value = true
  failed.value = false
  if (!preview) void refresh()
  onCleanup(() => { request++ })
}, { immediate: true })
</script>

<template>
  <section class="settings-card listen-sync">
    <div class="settings-title">
      <span class="settings-icon"><OriginalIcon name="refresh" /></span>
      <div>
        <SettingsSwitchRow :label="$t('mobile.advancedPlayback.listenSync')" :checked="enabled" :disabled="busy || failed" @change="refresh" />
        <p>{{ $t('mobile.advancedPlayback.listenSyncHint') }}</p>
        <p v-if="failed" class="inline-error" role="alert">{{ $t('mobile.advancedPlayback.listenSyncFailed') }}
          <button type="button" class="text-button" @click="refresh()">{{ $t('mobile.advancedPlayback.retry') }}</button>
        </p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.listen-sync .settings-title { align-items: flex-start; gap: 10px; margin: -4px 0 2px; }
.settings-icon { margin-top: 6px; }
.settings-switch-row { font-size: .875rem; -webkit-tap-highlight-color: transparent; }
.settings-switch-row :deep(span:first-child) { font-weight: 660; line-height: 1.35; }
.settings-title p { margin-top: 0; }
</style>
