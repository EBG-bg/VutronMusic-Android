const reasons = [
  'unknown', 'exit_self', 'signal', 'low_memory', 'crash', 'native_crash', 'anr',
  'initialization_failure', 'permission_change', 'resource', 'user_requested',
  'user_stopped', 'dependency', 'other', 'freezer', 'package_state', 'updated',
] as const
export type ProcessExitReason = typeof reasons[number]
const KNOWN_REASONS = new Set<string>(reasons)

export interface ProcessExitEntry {
  timestamp: number
  reasonCode: number
  reason: ProcessExitReason
  status: number
  importance: number
  pssKb: number
  rssKb: number
  mainProcess: boolean
  lastPause?: { timestamp: number; playbackActive: boolean; overlayAttached: boolean }
  crash?: { type: string; frame: string; build: number }
}

export interface ProcessRendererExit {
  timestamp: number
  crashed: boolean
  priority: number
}

export interface ProcessExitDiagnosticsPayload {
  supported: boolean
  overlayDetachedAt?: number
  lastRendererExit?: ProcessRendererExit
  entries: ProcessExitEntry[]
}

export function normalizeExitReason(reason: unknown): ProcessExitReason {
  if (typeof reason === 'string' && KNOWN_REASONS.has(reason)) {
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
