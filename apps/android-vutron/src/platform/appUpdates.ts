import { translate as t } from './i18n'
import { computed, reactive, ref } from 'vue'
import { App } from '@capacitor/app'
import { Capacitor, type PluginListenerHandle } from '@capacitor/core'
import { buildInfo } from './buildInfo'
import { localOnlyMode } from './localOnlyMode'
import { vutronPlugin, type VutronAppUpdateState, type VutronReleaseChannel } from './vutronPlugin'
import { isNewerAppVersion } from './appUpdatePresentation'

export const appUpdatesSupported = Capacitor.isNativePlatform()
/** Viewing/selecting a channel is also available in personal builds; installation is a separate capability. */
export const appUpdateChannelSupported = appUpdatesSupported && typeof vutronPlugin.setAppUpdateChannel === 'function'
export const appUpdateState = reactive<VutronAppUpdateState>({
  currentVersion: buildInfo.version, comparisonVersion: buildInfo.comparisonVersion, currentVersionCode: 0, autoCheck: false, status: 'idle',
  currentChannel: buildInfo.releaseChannel ?? 'stable', selectedChannel: 'stable', deliveryMode: 'unknown',
  releaseUrl: 'https://github.com/EBG-bg/VutronMusic-Android/releases', notes: '', progress: 0,
  downloadedBytes: 0, totalBytes: 0, error: '', checkedAt: 0, canInstall: false
})
export const appUpdateBusy = computed(() => appUpdateState.status === 'checking' || appUpdateState.status === 'downloading')
export const appUpdateAvailable = computed(() => appUpdateState.updateAvailable ?? isNewerAppVersion(appUpdateState.latestVersion, appUpdateState.comparisonVersion || appUpdateState.currentVersion))
export const appUpdateInstallAllowed = computed(() => buildInfo.edition === 'mobile' && appUpdateState.installAllowed !== false)
export const appUpdateAutomaticPaused = computed(() => localOnlyMode.value || appUpdateState.autoCheckPaused === true)
export const appUpdateSaving = ref(false)
export const appUpdateChannelChanging = ref(false)
const automaticNotice = ref(false)
const dismissedVersion = ref('')
export const showAppUpdateNotice = computed(() => !appUpdateAutomaticPaused.value && automaticNotice.value && appUpdateAvailable.value
  && dismissedVersion.value !== appUpdateState.latestVersion)
let initialization: Promise<void> | undefined
let stateListener: PluginListenerHandle | undefined
let resumeListener: PluginListenerHandle | undefined
let generation = 0
let channelGeneration = 0

function applyState(state: VutronAppUpdateState) {
  if (state.stateSession && state.stateSession === appUpdateState.stateSession
    && (state.stateRevision ?? 0) < (appUpdateState.stateRevision ?? 0)) return
  Object.assign(appUpdateState, state)
}
function showError(cause: unknown) {
  appUpdateState.status = 'error'
  appUpdateState.error = cause instanceof Error ? cause.message : t('mobile.runtimeText.updateFailed')
}

export async function checkAppUpdates(manual = true) {
  if (!appUpdatesSupported || appUpdateBusy.value || appUpdateChannelChanging.value) return
  if (!manual && (!appUpdateState.autoCheck || appUpdateAutomaticPaused.value)) return
  if (manual) automaticNotice.value = false
  const token = generation
  const channelToken = channelGeneration
  try {
    const state = await vutronPlugin.checkAppUpdate({ manual })
    if (token !== generation || channelToken !== channelGeneration) return
    applyState(state)
    if (!manual && appUpdateState.autoCheck && appUpdateAvailable.value) automaticNotice.value = true
  } catch (cause) { if (token === generation && channelToken === channelGeneration) showError(cause) }
}

/** Called only from an explicit frontend choice; does not enable automatic checks. */
export async function setAppUpdateChannel(channel: VutronReleaseChannel) {
  if (!appUpdateChannelSupported || !vutronPlugin.setAppUpdateChannel) throw new Error('UPDATE_CHANNEL_UNSUPPORTED')
  if (appUpdateBusy.value || appUpdateChannelChanging.value) throw new Error('UPDATE_BUSY')
  appUpdateChannelChanging.value = true
  try {
    const state = await vutronPlugin.setAppUpdateChannel({ channel })
    ++channelGeneration; automaticNotice.value = false; dismissedVersion.value = ''
    applyState(state)
  } catch (cause) { showError(cause); throw cause }
  finally { appUpdateChannelChanging.value = false }
}

export async function checkPreviewUpdates() {
  await setAppUpdateChannel('preview')
  await checkAppUpdates(true)
}

/** Selects the stable candidate; assessment becomes final after verified download. */
export async function checkStableReturn() {
  await setAppUpdateChannel('stable')
  await checkAppUpdates(true)
}

/** Frontend must show all warningCodes, then submit this token after explicit confirmation. */
export async function acknowledgeAppUpdate(token: string) {
  if (!vutronPlugin.acknowledgeAppUpdate) throw new Error('UPDATE_CHANNEL_UNSUPPORTED')
  try { applyState(await vutronPlugin.acknowledgeAppUpdate({ token })) }
  catch (cause) { showError(cause); throw cause }
}

export async function downloadSelectedAppUpdate() {
  if (!appUpdatesSupported || !appUpdateInstallAllowed.value || appUpdateBusy.value || appUpdateChannelChanging.value || !appUpdateAvailable.value) return
  if (appUpdateState.acknowledgementRequired) throw new Error('UPDATE_CONFIRMATION_REQUIRED')
  try { applyState(await vutronPlugin.downloadAppUpdate()) }
  catch (cause) { showError(cause); throw cause }
}

export async function exportAppUpdateInstaller() {
  if (!vutronPlugin.exportAppUpdateInstaller) throw new Error('UPDATE_EXPORT_UNSUPPORTED')
  try {
    const result = await vutronPlugin.exportAppUpdateInstaller()
    if (result.state) applyState(result.state)
    return result
  } catch (cause) { showError(cause); throw cause }
}

export async function setAutomaticAppUpdates(enabled: boolean) {
  if (!appUpdatesSupported || appUpdateSaving.value) return
  appUpdateSaving.value = true
  try {
    applyState(await vutronPlugin.setAutoCheckUpdates({ enabled }))
    if (!enabled) automaticNotice.value = false
    else await checkAppUpdates(false)
  } catch (cause) { showError(cause) }
  finally { appUpdateSaving.value = false }
}

export async function updateApp() {
  if (!appUpdatesSupported || !appUpdateInstallAllowed.value || appUpdateBusy.value || appUpdateChannelChanging.value || !appUpdateAvailable.value) return
  try {
    if (appUpdateState.acknowledgementRequired) throw new Error('UPDATE_CONFIRMATION_REQUIRED')
    if (appUpdateState.status !== 'ready' && appUpdateState.status !== 'permissionRequired') {
      applyState(await vutronPlugin.downloadAppUpdate())
    }
    if (appUpdateState.status === 'ready' || appUpdateState.status === 'permissionRequired') {
      // Reinstall requires external APK export + user-managed backup/uninstall. Never invoke an impossible downgrade.
      if (appUpdateState.deliveryMode === 'reinstallRequired' || appUpdateState.acknowledgementRequired) return
      applyState(await vutronPlugin.installAppUpdate())
    }
  } catch (cause) { showError(cause) }
}

export function dismissAppUpdateNotice() { dismissedVersion.value = appUpdateState.latestVersion ?? '' }

export function initializeAppUpdates(): Promise<void> {
  if (!appUpdatesSupported) return Promise.resolve()
  if (initialization) return initialization
  const token = ++generation
  initialization = (async () => {
    try {
      const listener = await vutronPlugin.addListener('appUpdateChanged', state => { if (token === generation) applyState(state) })
      if (token !== generation) { await listener.remove(); return }
      stateListener = listener
      const resumed = await App.addListener('appStateChange', async event => {
        if (!event.isActive || token !== generation) return
        try {
          const state = await vutronPlugin.getAppUpdateState()
          if (token !== generation) return
          applyState(state)
          if (appUpdateState.status !== 'ready' && appUpdateState.status !== 'permissionRequired') await checkAppUpdates(false)
        } catch (cause) { showError(cause) }
      })
      if (token !== generation) { await resumed.remove(); return }
      resumeListener = resumed
      const state = await vutronPlugin.getAppUpdateState()
      if (token !== generation) return
      applyState(state)
      if (token === generation) await checkAppUpdates(false)
    } catch (cause) { if (token === generation) showError(cause) }
  })()
  return initialization
}

export function disposeAppUpdates() {
  ++generation
  void stateListener?.remove()
  void resumeListener?.remove()
  stateListener = undefined
  resumeListener = undefined
  initialization = undefined
}
