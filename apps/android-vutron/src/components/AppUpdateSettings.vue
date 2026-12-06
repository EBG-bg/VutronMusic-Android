<script setup lang="ts">
import { computed, ref } from 'vue'
import CollapsibleSettingsCard from './CollapsibleSettingsCard.vue'
import OriginalIcon from './OriginalIcon.vue'
import {
  acknowledgeAppUpdate, appUpdateAvailable, appUpdateAutomaticPaused, appUpdateBusy,
  appUpdateChannelChanging, appUpdateChannelSupported, appUpdateInstallAllowed, appUpdateSaving, appUpdateState as update,
  appUpdatesSupported, checkAppUpdates, checkPreviewUpdates, checkStableReturn,
  downloadSelectedAppUpdate, exportAppUpdateInstaller, setAppUpdateChannel, setAutomaticAppUpdates, updateApp,
} from '../platform/appUpdates'
import {
  appUpdateActionLabel, appUpdateCompatibilityText, appUpdateSummary, appUpdateWarningText, localizeAppUpdateError,
} from '../platform/appUpdatePresentation'
import { appLocale, translate as t } from '../platform/i18n'

const emit = defineEmits<{ about: [] }>()
const summary = computed(() => appUpdateSummary(update, !appUpdateInstallAllowed.value))
const actionLabel = computed(() => appUpdateActionLabel(update))
const checkedAt = computed(() => update.checkedAt > 0 ? new Date(update.checkedAt).toLocaleString(appLocale.value === 'zh' ? 'zh-CN' : appLocale.value === 'zht' ? 'zh-TW' : 'en') : '')
const channelBusy = computed(() => appUpdateBusy.value || Boolean(appUpdateChannelChanging?.value))
const warnings = computed(() => update.warningCodes ?? [])
const compatibilityHint = computed(() => appUpdateCompatibilityText(update.compatibilityReason))
const reinstallMode = computed(() => update.deliveryMode === 'reinstallRequired')
const selectedChannel = computed(() => update.selectedChannel ?? update.currentChannel ?? 'stable')
const currentChannel = computed(() => update.currentChannel ?? 'stable')
const actionPending = ref(false)
const exportNotice = ref('')
const isBusy = computed(() => channelBusy.value || actionPending.value)

async function runAction(task: () => Promise<unknown>) {
  if (actionPending.value) return
  actionPending.value = true
  exportNotice.value = ''
  try { await task() } catch { /* appUpdates exposes error on appUpdateState */ }
  finally { actionPending.value = false }
}
function chooseChannel(channel: 'stable' | 'preview') {
  if (!setAppUpdateChannel || selectedChannel.value === channel) return
  void runAction(() => setAppUpdateChannel(channel))
}
function triggerPreviewCheck() {
  if (!checkPreviewUpdates) return
  void runAction(() => checkPreviewUpdates())
}
function triggerStableCheck() {
  if (!checkStableReturn) return
  void runAction(() => checkStableReturn())
}
function confirmWarnings() {
  if (!acknowledgeAppUpdate || !update.acknowledgementToken) return
  void runAction(() => acknowledgeAppUpdate(update.acknowledgementToken!))
}
function downloadTarget() {
  if (!downloadSelectedAppUpdate) return
  void runAction(() => downloadSelectedAppUpdate())
}
function exportInstaller() {
  if (!exportAppUpdateInstaller) return
  void runAction(async () => {
    try {
      const result = await exportAppUpdateInstaller()
      if (result.cancelled) exportNotice.value = t('mobile.updatePreview.exportCancelled')
      else if (result.exported) exportNotice.value = t('mobile.updatePreview.exportSuccess')
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : ''
      exportNotice.value = localizeAppUpdateError(code)
    }
  })
}
function openBackupSection() {
  window.dispatchEvent(new CustomEvent('vutron-open-settings-section', { detail: 'user-backup' }))
}
</script>

<template>
  <CollapsibleSettingsCard section-id="app-update" :title="$t('mobile.updates.title')" :subtitle="$t('mobile.updates.current', { version: update.currentVersion })">
    <template #heading>
      <span class="settings-icon coral"><OriginalIcon name="update" /></span>
      <div>
        <h3>
          {{ $t('mobile.updates.title') }}
          <span v-if="appUpdateChannelSupported" class="update-channel-pill" :class="{ preview: currentChannel === 'preview' }">{{ $t('mobile.updatePreview.channel_' + currentChannel) }}</span>
        </h3>
        <p>
          {{ $t('mobile.updates.current', { version: update.currentVersion }) }}
          <span v-if="appUpdateAvailable" class="update-found-tag"> · {{ $t('mobile.updates.found', { version: update.latestVersion }) }}</span>
        </p>
      </div>
    </template>

    <!-- Channel Selector -->
    <div v-if="appUpdateChannelSupported && setAppUpdateChannel" class="update-channel-block">
      <div class="update-channel-header">
        <b>{{ $t('mobile.updatePreview.channelLabel') }}</b>
        <span v-if="selectedChannel !== currentChannel" class="update-switch-hint">{{ $t('mobile.updatePreview.currentChannel') }}：{{ $t('mobile.updatePreview.channel_' + currentChannel) }}</span>
      </div>
      <div class="segmented-control" role="group" :aria-label="$t('mobile.updatePreview.channelLabel')">
        <button type="button" :class="{ selected: selectedChannel === 'stable' }" :aria-pressed="selectedChannel === 'stable'" :disabled="isBusy" @click="chooseChannel('stable')">{{ $t('mobile.updatePreview.channel_stable') }}</button>
        <button type="button" :class="{ selected: selectedChannel === 'preview' }" :aria-pressed="selectedChannel === 'preview'" :disabled="isBusy" @click="chooseChannel('preview')">{{ $t('mobile.updatePreview.channel_preview') }}</button>
      </div>
      <p class="setting-note update-channel-desc">{{ $t('mobile.updatePreview.channelHint_' + selectedChannel) }}</p>
      <p v-if="!appUpdateInstallAllowed" class="setting-note update-channel-desc">{{ $t('mobile.updatePreview.channelQueryOnly') }}</p>
    </div>

    <!-- Compact Version & Status Summary -->
    <dl class="update-versions">
      <div><dt>{{ $t('mobile.updateInfo.installed') }}</dt><dd>{{ update.currentVersion }}</dd></div>
      <div v-if="!appUpdateInstallAllowed"><dt>{{ $t('mobile.updateInfo.baseline') }}</dt><dd>{{ update.comparisonVersion }}</dd></div>
      <div>
        <dt>{{ $t('mobile.updateInfo.latest') }}</dt>
        <dd>{{ update.latestVersion || $t('mobile.updateInfo.notChecked') }}<template v-if="appUpdateInstallAllowed && update.targetVersionCode"> ({{ update.targetVersionCode }})</template></dd>
      </div>
      <div v-if="checkedAt"><dt>{{ $t('mobile.updates.lastCheck', { time: '' }).replace(/[:：\s]+$/, '') }}</dt><dd>{{ checkedAt }}</dd></div>
    </dl>

    <div class="update-status" :class="{ failed: update.status === 'error' }" role="status" aria-live="polite">{{ appUpdatesSupported ? summary : $t('mobile.updates.androidRequired') }}</div>
    <progress v-if="update.status === 'downloading'" class="update-progress" :value="update.progress" max="100" :aria-label="$t('mobile.updates.progress')"></progress>

    <!-- Structured Warning Confirmation -->
    <div v-if="appUpdateInstallAllowed && (warnings.length || update.acknowledgementRequired)" class="update-warning-card">
      <b>{{ $t('mobile.updatePreview.warningsTitle') }}</b>
      <ul v-if="warnings.length">
        <li v-for="code in warnings" :key="code">{{ appUpdateWarningText(code) }}</li>
      </ul>
      <p v-if="compatibilityHint" class="setting-note">{{ compatibilityHint }}</p>
      <p v-if="update.acknowledgementRequired" class="setting-note">{{ $t('mobile.updatePreview.acknowledgementNotice') }}</p>
      <button v-if="update.acknowledgementRequired && update.acknowledgementToken" class="primary-button" type="button" :disabled="isBusy" @click="confirmWarnings">{{ $t('mobile.updatePreview.acknowledgeButton') }}</button>
    </div>

    <!-- Step-by-step Reinstall Guide -->
    <div v-if="appUpdateInstallAllowed && reinstallMode && !update.acknowledgementRequired" class="update-reinstall-card">
      <b>{{ $t('mobile.updatePreview.reinstallStepsTitle') }}</b>
      <ol class="update-reinstall-steps">
        <li>{{ $t('mobile.updatePreview.reinstallStep1') }}</li>
        <li>{{ $t('mobile.updatePreview.reinstallStep2') }}</li>
        <li>{{ $t('mobile.updatePreview.reinstallStep3') }}</li>
      </ol>
      <p v-if="compatibilityHint" class="setting-note">{{ compatibilityHint }}</p>
      <button type="button" class="secondary-button update-backup-jump" @click="openBackupSection">
        <OriginalIcon name="storage" /><span>{{ $t('mobile.updatePreview.goBackup') }}</span>
      </button>
    </div>

    <!-- Primary & Contextual Actions -->
    <div class="timer-actions update-actions">
      <template v-if="appUpdateAvailable && appUpdateInstallAllowed && !update.acknowledgementRequired">
        <button v-if="reinstallMode && !update.canExportInstaller" class="primary-button" type="button" :disabled="isBusy" @click="downloadTarget">{{ $t('mobile.updatePreview.downloadAndVerify') }}</button>
        <button v-else-if="reinstallMode && update.canExportInstaller" class="primary-button" type="button" :disabled="isBusy" @click="exportInstaller">{{ $t('mobile.updatePreview.exportInstaller') }}</button>
        <button v-else class="primary-button" type="button" :disabled="isBusy" @click="updateApp()">{{ actionLabel }}</button>
      </template>
      <button class="secondary-button" type="button" :disabled="!appUpdatesSupported || isBusy" @click="checkAppUpdates(true)">{{ update.status === 'checking' ? $t('mobile.updates.checking') : $t('mobile.updates.title') }}</button>
      <template v-if="appUpdateChannelSupported">
        <button v-if="selectedChannel !== 'preview' && currentChannel !== 'preview'" class="text-button" type="button" :disabled="isBusy" @click="triggerPreviewCheck">{{ $t('mobile.updatePreview.checkPreview') }}</button>
        <button v-if="currentChannel === 'preview' || selectedChannel === 'preview'" class="text-button" type="button" :disabled="isBusy" @click="triggerStableCheck">{{ $t(currentChannel === 'preview' ? 'mobile.updatePreview.returnStable' : 'mobile.updatePreview.checkStable') }}</button>
      </template>
      <a v-if="!appUpdateInstallAllowed" class="secondary-button release-page-link" href="https://github.com/EBG-bg/VutronMusic-Android/releases/latest" target="_blank" rel="noopener noreferrer">{{ $t('mobile.refinements.releasePage') }}</a>
      <button class="text-button about-entry" type="button" @click="emit('about')">{{ $t('mobile.about.title') }}</button>
    </div>

    <p v-if="exportNotice" class="setting-note" role="status">{{ exportNotice }}</p>
    <p v-if="appUpdateInstallAllowed && !reinstallMode && update.status === 'permissionRequired'" class="setting-note">{{ $t('mobile.updates.permission') }}</p>
    <details v-if="appUpdateAvailable && update.notes" class="update-notes"><summary>{{ $t('mobile.updates.notes', { version: update.latestVersion }) }}</summary><p>{{ update.notes }}</p></details>

    <!-- Auto-check & Reference Footer -->
    <div class="settings-detail update-auto-row">
      <span>{{ $t('mobile.updates.automatic') }}</span>
      <button class="switch" :class="{ on: update.autoCheck }" type="button" role="switch" :aria-checked="update.autoCheck" :aria-label="$t('mobile.updates.automatic')" :disabled="!appUpdatesSupported || appUpdateSaving" @click="setAutomaticAppUpdates(!update.autoCheck)"><i></i></button>
    </div>
    <div class="update-footnote">
      <p class="setting-note">{{ $t('mobile.updates.defaultOff') }}</p>
      <p v-if="appUpdateAutomaticPaused" class="setting-note">{{ $t('mobile.updates.localPaused') }}</p>
      <p v-if="!appUpdateInstallAllowed" class="setting-note">{{ $t('mobile.updates.informationOnly') }}</p>
      <p class="setting-note update-source">{{ $t('mobile.updates.source') }}<a href="https://github.com/EBG-bg/VutronMusic-Android/releases" target="_blank" rel="noopener noreferrer">GitHub · EBG-bg/VutronMusic-Android</a></p>
      <p class="setting-note">{{ $t('mobile.updates.migration') }}</p>
    </div>
  </CollapsibleSettingsCard>
</template>

<style scoped>
.update-channel-pill { display: inline-flex; align-items: center; margin-left: 6px; padding: 1px 7px; border-radius: 6px; border: 1px solid var(--line); background: var(--surface); color: var(--muted); font-size: calc(10.5px * var(--ui-font-scale, 1)); font-weight: 650; vertical-align: middle; }
.update-channel-pill.preview { border-color: var(--accent-border, var(--accent)); background: var(--accent-soft); color: var(--accent-ink); }
.update-found-tag { color: var(--accent-ink); font-weight: 650; }
.update-channel-block { display: grid; gap: 8px; margin-bottom: 14px; }
.update-channel-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: calc(13px * var(--ui-font-scale, 1)); }
.update-switch-hint { font-size: calc(11.5px * var(--ui-font-scale, 1)); color: var(--accent-ink); }
.update-channel-desc { margin: 0; }
.update-versions { display:grid; gap:7px; margin:0 0 12px; padding:10px 12px; border:1px solid var(--line); border-radius:12px; background:var(--surface); font-size:calc(12px * var(--ui-font-scale, 1)); line-height:1.55; }
.update-versions > div { display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap; }
.update-versions dt { color:var(--muted); }
.update-versions dd { margin:0; color:var(--ink); font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.update-warning-card, .update-reinstall-card { display:grid; gap:8px; margin:10px 0 14px; padding:12px; border:1px solid color-mix(in srgb, var(--accent) 30%, var(--line)); border-radius:12px; background:var(--accent-soft); font-size:calc(12px * var(--ui-font-scale, 1)); line-height:1.6; }
.update-warning-card ul, .update-reinstall-steps { margin:0; padding-left:18px; display:grid; gap:4px; }
.update-warning-card .primary-button, .update-backup-jump { justify-self:start; display:inline-flex; align-items:center; gap:6px; }
.release-page-link { display:inline-flex; align-items:center; text-decoration:none; }
.update-source a { color: var(--accent); overflow-wrap: anywhere; }
.update-status { margin: 8px 0 10px; color: var(--ink); font-size: calc(12.5px * var(--ui-font-scale, 1)); line-height: 1.55; overflow-wrap: anywhere; }
.update-status.failed { color: var(--accent); }
.update-progress { display: block; width: 100%; height: 6px; margin: 6px 0 12px; accent-color: var(--accent); border-radius: 8px; overflow: hidden; }
.update-actions { flex-wrap: wrap; gap: 8px; }
.update-notes { margin-top: 12px; padding: 10px 12px; border-radius: 12px; background: var(--surface); font-size: calc(11px * var(--ui-font-scale, 1)); }
.update-notes summary { cursor: pointer; color: var(--ink); }
.update-notes p { max-height: 220px; margin: 9px 0 0; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--muted); line-height: 1.7; }
.update-auto-row { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--line); }
.update-footnote { display: grid; gap: 4px; margin-top: 8px; }
.update-footnote .setting-note { margin: 0; font-size: calc(11px * var(--ui-font-scale, 1)); }
</style>
