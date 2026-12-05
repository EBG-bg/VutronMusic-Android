<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { vutronPlugin } from '../platform/vutronPlugin'
import { localizeProcessExitError } from '../platform/featureErrors'
import {
  formatExitTimestamp,
  formatMemoryMb,
  normalizeExitReason,
  type ProcessExitDiagnosticsPayload,
  type ProcessExitEntry,
} from '../platform/processExitDiagnostics'
import OriginalIcon from './OriginalIcon.vue'

const loading = ref(false)
const error = ref('')
const data = ref<ProcessExitDiagnosticsPayload>()

function memoryText(entry: ProcessExitEntry): { pss: string; rss: string } | undefined {
  const pss = formatMemoryMb(entry.pssKb)
  const rss = formatMemoryMb(entry.rssKb)
  if (!pss && !rss) return undefined
  return { pss: pss || '-', rss: rss || '-' }
}

async function loadDiagnostics() {
  if (loading.value) return
  if (!vutronPlugin.getProcessExitDiagnostics) {
    data.value = { supported: false, entries: [] }
    error.value = ''
    return
  }
  loading.value = true
  error.value = ''
  try {
    data.value = await vutronPlugin.getProcessExitDiagnostics({ limit: 5 })
  } catch (cause) {
    error.value = localizeProcessExitError(cause)
  } finally {
    loading.value = false
  }
}

onMounted(() => { void loadDiagnostics() })
</script>

<template>
  <div class="exit-diagnostics">
    <div class="exit-diag-head">
      <p class="setting-note">{{ $t('mobile.about.diagnosticsHint') }}</p>
      <button type="button" class="text-button exit-diag-refresh" :disabled="loading" @click="loadDiagnostics">
        <OriginalIcon name="refresh" /><span>{{ $t('mobile.about.diagnosticsRefresh') }}</span>
      </button>
    </div>

    <p v-if="loading && !data" class="setting-note" role="status">{{ $t('mobile.about.diagnosticsLoading') }}</p>
    <p v-else-if="error" class="inline-error" role="alert">{{ error }}</p>

    <template v-else-if="data">
      <div v-if="data.lastRendererExit" class="exit-diag-card renderer-card">
        <div class="exit-diag-row">
          <b>{{ $t('mobile.about.diagnosticsRendererTitle') }}</b>
          <span class="exit-badge" :class="{ danger: data.lastRendererExit.crashed }">
            {{ $t(data.lastRendererExit.crashed ? 'mobile.about.diagnosticsRendererCrashed' : 'mobile.about.diagnosticsRendererKilled') }}
          </span>
        </div>
        <small v-if="formatExitTimestamp(data.lastRendererExit.timestamp)">
          {{ formatExitTimestamp(data.lastRendererExit.timestamp) }}
        </small>
      </div>

      <p v-if="!data.supported" class="setting-note">{{ $t('mobile.about.diagnosticsUnsupported') }}</p>
      <p v-else-if="!data.entries.length" class="setting-note">{{ $t('mobile.about.diagnosticsEmpty') }}</p>
      <div v-else class="exit-diag-list">
        <div v-for="(entry, idx) in data.entries" :key="entry.timestamp + ':' + idx" class="exit-diag-card">
          <div class="exit-diag-row">
            <b>{{ $t('mobile.about.exitReason_' + normalizeExitReason(entry.reason)) }}</b>
            <span class="exit-badge">{{ $t(entry.mainProcess ? 'mobile.about.diagnosticsMainProcess' : 'mobile.about.diagnosticsSubProcess') }}</span>
          </div>
          <small v-if="formatExitTimestamp(entry.timestamp)">{{ formatExitTimestamp(entry.timestamp) }}</small>
          <small v-if="memoryText(entry)">{{ $t('mobile.about.diagnosticsMemory', memoryText(entry)!) }}</small>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.exit-diagnostics { display: grid; gap: 10px; }
.exit-diag-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.exit-diag-head .setting-note { margin: 0; flex: 1 1 0; }
.exit-diag-refresh { display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto; white-space: nowrap; }
.exit-diag-list { display: grid; gap: 8px; }
.exit-diag-card {
  display: grid;
  gap: 3px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
}
.exit-diag-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; }
.exit-diag-row b { font-size: calc(13px * var(--ui-font-scale, 1)); }
.exit-diag-card small { color: var(--muted); font-size: calc(11.5px * var(--ui-font-scale, 1)); font-variant-numeric: tabular-nums; }
.exit-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 6px;
  border: 1px solid var(--line);
  background: var(--surface-card);
  color: var(--muted);
  font-size: calc(10.5px * var(--ui-font-scale, 1));
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}
.exit-badge.danger { color: var(--danger); border-color: color-mix(in srgb, var(--danger) 35%, var(--line)); }
</style>
