<script setup lang="ts">
import { computed, ref } from 'vue'
import CollapsibleSettingsCard from './CollapsibleSettingsCard.vue'
import OriginalIcon from './OriginalIcon.vue'
import {
  acknowledgeAppUpdate, appUpdateAvailable, appUpdateAutomaticPaused, appUpdateBusy,
  appUpdateChannelChanging, appUpdateInstallAllowed, appUpdateSaving, appUpdateState as update,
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
</script>

<template>
  <CollapsibleSettingsCard section-id="app-update" :title="$t('mobile.updates.title')" :subtitle="$t('mobile.updates.current', { version: update.currentVersion })">
    <template #heading>
      <span class="settings-icon coral"><OriginalIcon name="update" /></span>
      <div><h3>{{ $t('mobile.updates.title') }}</h3><p>{{ $t('mobile.updates.current', { version: update.currentVersion }) }}<span v-if="appUpdateAvailable"> · {{ $t('mobile.updates.found', { version: update.latestVersion }) }}</span></p></div>
    </template>
    <dl class="update-versions">
      <div><dt>{{ $t('mobile.updateInfo.installed') }}</dt><dd>{{ update.currentVersion }}</dd></div>
      <div v-if="!appUpdateInstallAllowed"><dt>{{ $t('mobile.updateInfo.baseline') }}</dt><dd>{{ update.comparisonVersion }}</dd></div>
      <div v-if="appUpdateInstallAllowed && update.currentChannel"><dt>{{ $t('mobile.updatePreview.currentChannel') }}</dt><dd>{{ $t('mobile.updatePreview.channel_' + update.currentChannel) }}</dd></div>
      <div v-if="appUpdateInstallAllowed && update.selectedChannel"><dt>{{ $t('mobile.updatePreview.selectedChannel') }}</dt><dd>{{ $t('mobile.updatePreview.channel_' + update.selectedChannel) }}</dd></div>
      <div><dt>{{ $t('mobile.updateInfo.latest') }}</dt><dd>{{ update.latestVersion || $t('mobile.updateInfo.notChecked') }}<template v-if="appUpdateInstallAllowed && update.targetVersionCode"> ({{ update.targetVersionCode }})</template></dd></div>
    </dl>
    <div v-if="appUpdatesSupported && appUpdateInstallAllowed && setAppUpdateChannel" class="update-channel-row">
      <span>{{ $t('mobile.updatePreview.channelLabel') }}</span>
      <div class="update-channel-chips" role="group" :aria-label="$t('mobile.updatePreview.channelLabel')">
        <button type="button" class="text-button" :class="{ selected: selectedChannel === 'stable' }" :aria-pressed="selectedChannel === 'stable'" :disabled="isBusy" @click="chooseChannel('stable')">{{ $t('mobile.updatePreview.channel_stable') }}</button>
        <button type="button" class="text-button" :class="{ selected: selectedChannel === 'preview' }" :aria-pressed="selectedChannel === 'preview'" :disabled="isBusy" @click="chooseChannel('preview')">{{ $t('mobile.updatePreview.channel_preview') }}</button>
      </div>
    </div>
    <div class="settings-detail">
      <span>{{ $t('mobile.updates.automatic') }}</span>
      <button class="switch" :class="{ on: update.autoCheck }" type="button" role="switch" :aria-checked="update.autoCheck" :aria-label="$t('mobile.updates.automatic')" :disabled="!appUpdatesSupported || appUpdateSaving" @click="setAutomaticAppUpdates(!update.autoCheck)"><i></i></button>
    </div>
    <p class="setting-note">{{ $t('mobile.updates.defaultOff') }}</p>
    <p v-if="appUpdateAutomaticPaused" class="setting-note">{{ $t('mobile.updates.localPaused') }}</p>
    <p v-if="!appUpdateInstallAllowed" class="setting-note">{{ $t('mobile.updates.informationOnly') }}</p>
    <p class="setting-note update-source">{{ $t('mobile.updates.source') }}<a href="https://github.com/EBG-bg/VutronMusic-Android/releases" target="_blank" rel="noopener noreferrer">GitHub · EBG-bg/VutronMusic-Android</a></p>
    <p class="setting-note">{{ $t('mobile.updates.migration') }}</p>
    <div class="update-status" :class="{ failed: update.status === 'error' }" role="status" aria-live="polite">{{ appUpdatesSupported ? summary : $t('mobile.updates.androidRequired') }}</div>
    <progress v-if="update.status === 'downloading'" class="update-progress" :value="update.progress" max="100" :aria-label="$t('mobile.updates.progress')"></progress>

    <div v-if="appUpdateInstallAllowed && (warnings.length || update.acknowledgementRequired)" class="update-warning-card">
      <b>{{ $t('mobile.updatePreview.warningsTitle') }}</b>
      <ul v-if="warnings.length">
        <li v-for="code in warnings" :key="code">{{ appUpdateWarningText(code) }}</li>
      </ul>
      <p v-if="compatibilityHint" class="setting-note">{{ compatibilityHint }}</p>
      <p v-if="update.acknowledgementRequired" class="setting-note">{{ $t('mobile.updatePreview.acknowledgementNotice') }}</p>
      <button v-if="update.acknowledgementRequired && update.acknowledgementToken" class="primary-button" type="button" :disabled="isBusy" @click="confirmWarnings">{{ $t('mobile.updatePreview.acknowledgeButton') }}</button>
    </div>

    <div v-if="appUpdateInstallAllowed && reinstallMode && !update.acknowledgementRequired" class="update-reinstall-card">
      <p>{{ $t('mobile.updatePreview.reinstallNotice') }}</p>
      <p v-if="compatibilityHint" class="setting-note">{{ compatibilityHint }}</p>
      <p class="setting-note">{{ $t('mobile.updatePreview.backupReminder') }}</p>
    </div>

    <div class="timer-actions update-actions">
      <button class="secondary-button" type="button" :disabled="!appUpdatesSupported || isBusy" @click="checkAppUpdates(true)">{{ update.status === 'checking' ? $t('mobile.updates.checking') : $t('mobile.updates.title') }}</button>
      <template v-if="appUpdatesSupported && appUpdateInstallAllowed">
        <button v-if="selectedChannel !== 'preview'" class="text-button" type="button" :disabled="isBusy" @click="triggerPreviewCheck">{{ $t('mobile.updatePreview.checkPreview') }}</button>
        <button v-if="update.currentChannel === 'preview' || selectedChannel === 'preview'" class="text-button" type="button" :disabled="isBusy" @click="triggerStableCheck">{{ $t(update.currentChannel === 'preview' ? 'mobile.updatePreview.returnStable' : 'mobile.updatePreview.checkStable') }}</button>
      </template>
      <template v-if="appUpdateAvailable && appUpdateInstallAllowed && !update.acknowledgementRequired">
        <button v-if="reinstallMode && !update.canExportInstaller" class="primary-button" type="button" :disabled="isBusy" @click="downloadTarget">{{ $t('mobile.updatePreview.downloadAndVerify') }}</button>
        <button v-else-if="reinstallMode && update.canExportInstaller" class="primary-button" type="button" :disabled="isBusy" @click="exportInstaller">{{ $t('mobile.updatePreview.exportInstaller') }}</button>
        <button v-else class="primary-button" type="button" :disabled="isBusy" @click="updateApp()">{{ actionLabel }}</button>
      </template>
      <a v-if="!appUpdateInstallAllowed" class="secondary-button release-page-link" href="https://github.com/EBG-bg/VutronMusic-Android/releases/latest" target="_blank" rel="noopener noreferrer">{{ $t('mobile.refinements.releasePage') }}</a>
      <button class="text-button about-entry" type="button" @click="emit('about')">{{ $t('mobile.about.title') }}</button>
    </div>
    <p v-if="exportNotice" class="setting-note" role="status">{{ exportNotice }}</p>
    <p v-if="checkedAt" class="setting-note">{{ $t('mobile.updates.lastCheck', { time: checkedAt }) }}</p>
    <p v-if="appUpdateInstallAllowed && !reinstallMode && update.status === 'permissionRequired'" class="setting-note">{{ $t('mobile.updates.permission') }}</p>
    <details v-if="appUpdateAvailable && update.notes" class="update-notes"><summary>{{ $t('mobile.updates.notes', { version: update.latestVersion }) }}</summary><p>{{ update.notes }}</p></details>
  </CollapsibleSettingsCard>
</template>

<style scoped>
.update-versions { display:grid; gap:8px; margin:0 0 14px; padding:10px 12px; border:1px solid var(--line); border-radius:12px; background:var(--surface); font-size:calc(12px * var(--ui-font-scale, 1)); line-height:1.6; }
.update-versions > div { display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap; }.update-versions dt { color:var(--muted); }.update-versions dd { margin:0; color:var(--ink); font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.update-channel-row { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px; margin:0 0 12px; font-size:calc(13px * var(--ui-font-scale, 1)); }
.update-channel-chips { display:inline-flex; gap:6px; flex-wrap:wrap; }
.update-channel-chips button { min-height:38px; padding:6px 12px; border:1px solid var(--line); border-radius:10px; background:var(--surface); color:var(--ink); }
.update-channel-chips button.selected { border-color:var(--accent-border, var(--accent)); background:var(--accent-soft); color:var(--accent-ink, var(--accent)); font-weight:700; }
.update-warning-card, .update-reinstall-card { display:grid; gap:8px; margin:10px 0 14px; padding:12px; border:1px solid color-mix(in srgb, var(--accent) 30%, var(--line)); border-radius:12px; background:var(--accent-soft); font-size:calc(12px * var(--ui-font-scale, 1)); line-height:1.6; }
.update-warning-card ul { margin:0; padding-left:18px; display:grid; gap:4px; }
.update-warning-card .primary-button { justify-self:start; }
.update-reinstall-card p { margin:0; }
.release-page-link { display:inline-flex; align-items:center; text-decoration:none; }
.update-source a { color: var(--accent); overflow-wrap: anywhere; }
.update-status { margin: 10px 0; color: var(--ink); font-size: calc(12px * var(--ui-font-scale, 1)); line-height: 1.6; overflow-wrap: anywhere; }
.update-status.failed { color: var(--accent); }
.update-progress { display: block; width: 100%; height: 6px; margin: 8px 0 13px; accent-color: var(--accent); border-radius: 8px; overflow: hidden; }
.update-actions { flex-wrap: wrap; }
.update-notes { margin-top: 12px; padding: 10px 12px; border-radius: 12px; background: var(--surface); font-size: calc(11px * var(--ui-font-scale, 1)); }
.update-notes summary { cursor: pointer; color: var(--ink); }
.update-notes p { max-height: 220px; margin: 9px 0 0; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--muted); line-height: 1.7; }
</style>
