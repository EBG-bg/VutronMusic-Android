import type { VutronAppUpdateState } from './vutronPlugin'
import { translate as t } from './i18n'

const updateErrorCodes = new Set([
  'UPDATE_INVALID_CHANNEL',
  'UPDATE_BUSY',
  'UPDATE_SETTINGS_FAILED',
  'UPDATE_TARGET_CHANGED',
  'UPDATE_CONFIRMATION_REQUIRED',
  'UPDATE_CONFIRMATION_FAILED',
  'UPDATE_REINSTALL_REQUIRED',
  'UPDATE_EXPORT_NOT_READY',
  'UPDATE_EXPORT_FAILED',
  'UPDATE_EXPORT_CANCELLED',
  'UPDATE_CHANNEL_UNSUPPORTED',
  'UPDATE_EXPORT_UNSUPPORTED',
  'CHANNEL_UNSUPPORTED',
  'EXPORT_UNSUPPORTED',
])

const updateWarningCodes = new Set([
  'PREVIEW_UNSTABLE',
  'BACKUP_RECOMMENDED',
  'STABLE_RETURN_BACKUP_REQUIRED',
  'RESTORE_NOT_GUARANTEED',
  'UNINSTALL_ERASES_APP_DATA',
  'SAVE_INSTALLER_OUTSIDE_APP',
])

export function localizeAppUpdateError(codeOrMessage?: string): string {
  const value = (codeOrMessage || '').trim()
  if (!value) return ''
  if (updateErrorCodes.has(value)) return t(`mobile.updateErrors.${value}`)
  return value
}

export function appUpdateWarningText(code: string): string {
  return updateWarningCodes.has(code) ? t(`mobile.updateWarnings.${code}`) : code
}

export function appUpdateCompatibilityText(reason?: string): string {
  if (reason === 'LOWER_OR_EQUAL_VERSION_CODE' || reason === 'DATA_COMPATIBILITY_UNKNOWN') {
    return t(`mobile.updatePreview.compatibility_${reason}`)
  }
  return ''
}

export function isNewerAppVersion(candidate: string | undefined, current: string): boolean {
  const parse = (value: string) => /^[0-9]+[.][0-9]+[.][0-9]+$/.test(value) ? value.split('.').map(Number) : undefined
  const next = candidate ? parse(candidate) : undefined
  const installed = parse(current)
  if (!next || !installed || ![...next, ...installed].every(Number.isSafeInteger)) return false
  for (let i = 0; i < 3; i++) {
    if (next[i] !== installed[i]) return next[i] > installed[i]
  }
  return false
}

export function appUpdateSummary(state: VutronAppUpdateState, informationOnly = false): string {
  switch (state.status) {
    case 'checking': return t('mobile.updateStatus.checking')
    case 'available': return t('mobile.updates.found', { version: state.latestVersion ?? '' })
    case 'upToDate': return t(informationOnly ? 'mobile.updateInfo.baselineCurrent' : 'mobile.updateStatus.upToDate')
    case 'noRelease': return t('mobile.updateStatus.noRelease')
    case 'downloading': return t('mobile.updateStatus.downloading', { progress: Math.round(state.progress) })
    case 'ready':
      return state.deliveryMode === 'reinstallRequired'
        ? t('mobile.updatePreview.reinstallReady', { version: state.latestVersion ?? '' })
        : t('mobile.updateStatus.ready')
    case 'permissionRequired': return t('mobile.updateStatus.permission')
    case 'error':
      if (state.error === 'UPDATE_RATE_LIMIT' && state.retryAt) {
        const time = new Date(state.retryAt).toLocaleTimeString()
        return [state.stableHint && t('mobile.mobile150.stable', { version: state.stableHint }), t('mobile.mobile150.rate', { time })].filter(Boolean).join(' · ')
      }
      return localizeAppUpdateError(state.error) || t('mobile.updateStatus.error')
    default: return t('mobile.updateStatus.idle')
  }
}

export function appUpdateActionLabel(state: VutronAppUpdateState): string {
  if (state.status === 'downloading') return t('mobile.updates.downloading')
  if (state.deliveryMode === 'reinstallRequired') {
    return state.canExportInstaller ? t('mobile.updatePreview.exportInstaller') : t('mobile.updatePreview.downloadAndVerify')
  }
  if (state.status === 'permissionRequired') return t('mobile.updates.continueInstall')
  if (state.status === 'ready') return t('mobile.updates.install')
  return t('mobile.updates.download')
}
