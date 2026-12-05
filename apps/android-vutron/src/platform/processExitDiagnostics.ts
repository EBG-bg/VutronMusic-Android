export type ProcessExitReason =
  | 'crash'
  | 'native_crash'
  | 'anr'
  | 'low_memory'
  | 'signal'
  | 'user_requested'
  | 'permission_change'
  | 'other'

export interface ProcessExitEntry {
  timestamp: number
  reasonCode: number
  reason: ProcessExitReason
  status: number
  importance: number
  pssKb: number
  rssKb: number
  mainProcess: boolean
}

export interface ProcessRendererExit {
  timestamp: number
  crashed: boolean
  priority: number
}

export interface ProcessExitDiagnosticsPayload {
  supported: boolean
  lastRendererExit?: ProcessRendererExit
  entries: ProcessExitEntry[]
}

const KNOWN_REASONS = new Set<ProcessExitReason>([
  'crash',
  'native_crash',
  'anr',
  'low_memory',
  'signal',
  'user_requested',
  'permission_change',
  'other',
])

export function normalizeExitReason(reason: unknown): ProcessExitReason {
  if (typeof reason === 'string' && KNOWN_REASONS.has(reason as ProcessExitReason)) {
    return reason as ProcessExitReason
  }
  return 'other'
}

export function formatMemoryMb(kb?: number): string {
  if (typeof kb !== 'number' || !Number.isFinite(kb) || kb <= 0) return ''
  const mb = kb / 1024
  return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`
}

export function formatExitTimestamp(timestamp?: number): string {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) return ''
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}
