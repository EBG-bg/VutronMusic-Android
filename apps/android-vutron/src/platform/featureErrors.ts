import { translate as t } from './i18n'

const mixedCodes = new Set([
  'MIXED_CONFLICT',
  'MIXED_NOT_FOUND',
  'MIXED_INVALID_TRACK',
  'MIXED_INVALID_NAME',
  'MIXED_INVALID_ORDER',
  'MIXED_LIMIT',
  'MIXED_FORMAT',
  'MIXED_READ_FAILED',
  'MIXED_WRITE_FAILED',
  'MIXED_PLAY_FAILED',
  'MIXED_NEEDS_RELINK',
  'MIXED_MISSING_LOCAL',
  'MIXED_SOURCE_MISMATCH',
  'MIXED_ACCOUNT_CHANGED',
  'MIXED_BUSY',
  'MIXED_UNSUPPORTED',
  'MIXED_PLAY_CANCELLED',
  'MIXED_OPERATION_FAILED',
])

const bilibiliCodeMap: Record<string, string> = {
  BILIBILI_LOGIN_REQUIRED: 'loginRequired',
  BILIBILI_QR_EXPIRED: 'qrExpired',
  QR_EXPIRED: 'qrExpired',
  BILIBILI_QR_WAITING: 'qrWaiting',
  QR_WAITING: 'qrWaiting',
  BILIBILI_QR_CONFIRM: 'qrConfirm',
  QR_CONFIRM: 'qrConfirm',
  BILIBILI_QR_SUCCESS: 'qrSuccess',
  QR_SUCCESS: 'qrSuccess',
  BILIBILI_FORBIDDEN: 'forbidden',
  FORBIDDEN: 'forbidden',
  BILIBILI_UNAVAILABLE: 'unavailable',
  UNAVAILABLE: 'unavailable',
  BILIBILI_AUDIO_UNAVAILABLE: 'audioUnavailable',
  AUDIO_UNAVAILABLE: 'audioUnavailable',
  BILIBILI_RESTRICTED_AUDIO: 'restrictedAudio',
  RESTRICTED_AUDIO: 'restrictedAudio',
  BILIBILI_RATE_LIMITED: 'rateLimited',
  RATE_LIMITED: 'rateLimited',
  BILIBILI_OFFLINE: 'offline',
  OFFLINE: 'offline',
  BILIBILI_REQUEST_FAILED: 'requestFailed',
  REQUEST_FAILED: 'requestFailed',
  BILIBILI_BUSY: 'busy',
  BUSY: 'busy',
  BILIBILI_SOURCE_MISMATCH: 'sourceMismatch',
  SOURCE_MISMATCH: 'sourceMismatch',
  PLUGIN_DISABLED: 'pluginDisabled',
  PLUGIN_OFFLINE: 'offline',
  PLUGIN_UNSUPPORTED: 'unsupported',
}

const radioCodeMap: Record<string, string> = {
  RADIO_LOGIN_REQUIRED: 'loginRequired',
  RADIO_ACCOUNT_CHANGED: 'accountChanged',
  RADIO_OFFLINE: 'offline',
  RADIO_BUSY: 'busy',
  RADIO_REQUEST_FAILED: 'requestFailed',
  RADIO_AUDIO_UNAVAILABLE: 'audioUnavailable',
  RADIO_UNSUPPORTED: 'unsupported',
}

export function extractErrorCode(cause: unknown): string {
  if (typeof cause === 'string') return cause.trim()
  if (cause && typeof cause === 'object') {
    const code = (cause as { code?: unknown }).code
    if (typeof code === 'string' && code.trim()) return code.trim()
    const message = (cause as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message.trim()
  }
  return ''
}

export function localizeMixedError(cause: unknown): string {
  const code = extractErrorCode(cause)
  if (!code) return ''
  if (mixedCodes.has(code)) return t(`mobile.mixedErrors.${code}`)
  if (code.startsWith('MIXED_')) return t('mobile.mixedErrors.MIXED_OPERATION_FAILED')
  return code
}

export function localizeBilibiliError(cause: unknown): string {
  const code = extractErrorCode(cause)
  if (!code) return ''
  const mapped = bilibiliCodeMap[code]
  if (mapped) return t(`mobile.bilibiliErrors.${mapped}`)
  if (/^(BILIBILI_API_|BILIBILI_REQUEST_|BILIBILI_INVALID_|BILIBILI_MEDIA_|BILIBILI_SESSION_|BILIBILI_QR_|PLUGIN_)/.test(code)) {
    return t('mobile.bilibiliErrors.requestFailed')
  }
  return code
}

export function bilibiliQrStatusLabel(status?: 800 | 801 | 802 | 803): string {
  if (status === 801) return t('mobile.bilibiliErrors.qrWaiting')
  if (status === 802) return t('mobile.bilibiliErrors.qrConfirm')
  if (status === 803) return t('mobile.bilibiliErrors.qrSuccess')
  if (status === 800) return t('mobile.bilibiliErrors.qrExpired')
  return ''
}

export function localizeRadioError(cause: unknown): string {
  const code = extractErrorCode(cause)
  if (!code) return ''
  const mapped = radioCodeMap[code]
  if (mapped) return t(`mobile.radioErrors.${mapped}`)
  if (code.startsWith('RADIO_INVALID_')) return t('mobile.radioErrors.invalidParams')
  if (code.startsWith('RADIO_')) return t('mobile.radioErrors.requestFailed')
  return code
}
