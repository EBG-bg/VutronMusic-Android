import { computed, getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue'
import {
  vutronPlugin,
  type VutronSleepTimerMode,
  type VutronSleepTimerOptions,
  type VutronSleepTimerState,
} from '../../platform/vutronPlugin'
import { timerDeadline, timerLabel, timerRemaining } from '../../utils/sleepTimer'
import type { ShellTab } from './shellTypes'

export interface ShellSleepTimerOptions {
  activeTab: Ref<ShellTab>
  error: Ref<string>
  t(key: string): string
  formatError(cause: unknown, fallback: string): string
}

/** Owns the sleep timer's native mutations and settings-page countdown. */
export function createShellSleepTimer(options: ShellSleepTimerOptions) {
  const { activeTab, error, t, formatError } = options
  const sleepTimerDeadline = ref(0)
  const sleepTimerNow = ref(Date.now())
  const sleepTimerBusy = ref(false)
  const sleepTimerMinutes = ref(30)
  const sleepWaiting = ref<'track' | 'playlist' | ''>('')
  const sleepTimerMode = ref<VutronSleepTimerMode>('duration')
  const sleepTimerRemainingTracks = ref(0)
  const sleepTimerFadeSeconds = ref(0)
  const sleepTimerRequestedActive = ref(false)
  let sleepTimerRevision = 0
  let sleepClock: ReturnType<typeof setInterval> | undefined

  const sleepTimerRemainingMs = computed(() => timerRemaining(sleepTimerDeadline.value, sleepTimerNow.value))
  const sleepTimerLabel = computed(() => timerLabel(sleepTimerRemainingMs.value))
  const sleepTimerActive = computed(() => sleepTimerRequestedActive.value && (sleepTimerMode.value !== 'duration' || sleepTimerRemainingMs.value > 0))

  function stopSleepClock() {
    if (sleepClock !== undefined) clearInterval(sleepClock)
    sleepClock = undefined
  }

  function startSleepClock() {
    if (activeTab.value !== 'settings' || sleepClock !== undefined || sleepTimerDeadline.value <= Date.now() || document.visibilityState === 'hidden') return
    sleepClock = setInterval(() => {
      sleepTimerNow.value = Date.now()
      if (!sleepTimerRemainingMs.value) stopSleepClock()
    }, 250)
  }

  function syncSleepTimer(sample: VutronSleepTimerState) {
    sleepTimerNow.value = Date.now()
    sleepWaiting.value = sample.waiting && (sample.afterDeadline === 'track' || sample.afterDeadline === 'playlist') ? sample.afterDeadline : ''
    sleepTimerMode.value = sample.mode ?? 'duration'
    sleepTimerRemainingTracks.value = sample.remainingTracks ?? 0
    sleepTimerFadeSeconds.value = sample.fadeSeconds ?? 0
    sleepTimerRequestedActive.value = sample.active ?? sample.remainingMs > 0
    sleepTimerDeadline.value = timerDeadline(sample, sleepTimerNow.value)
    if (sleepTimerDeadline.value > sleepTimerNow.value) startSleepClock()
    else stopSleepClock()
  }

  // The native deadline owns pausing playback. This clock only paints the
  // settings countdown and has no consumers on other pages.
  watch(activeTab, () => {
    stopSleepClock()
    sleepTimerNow.value = Date.now()
    startSleepClock()
  }, { flush: 'sync' })
  if (getCurrentScope()) onScopeDispose(stopSleepClock)

  async function setSleepTimer(minutes: number) {
    await setSleepTimerSeconds(minutes * 60)
  }

  async function setSleepTimerSeconds(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 18000) return false
    return setSleepTimerSettings({ mode: 'duration', durationMs: Math.round(seconds * 1000) })
  }

  async function setSleepTimerSettings(settings: VutronSleepTimerOptions) {
    if (sleepTimerBusy.value || !vutronPlugin.setSleepTimer) return false
    sleepTimerBusy.value = true; ++sleepTimerRevision; error.value = ''
    try { syncSleepTimer(await vutronPlugin.setSleepTimer(settings)); return true }
    catch (cause) { error.value = formatError(cause, t('mobile.runtimeText.timerSaveFailed')); return false }
    finally { sleepTimerBusy.value = false }
  }

  async function clearSleepTimer() {
    if (sleepTimerBusy.value || !vutronPlugin.clearSleepTimer) return
    sleepTimerBusy.value = true; ++sleepTimerRevision
    try { syncSleepTimer(await vutronPlugin.clearSleepTimer()) }
    catch (cause) { error.value = formatError(cause, t('mobile.runtimeText.timerCancelFailed')) }
    finally { sleepTimerBusy.value = false }
  }

  /** Protect the visible timer from a read that started before a local edit. */
  function captureTimerRevision(): number { return sleepTimerRevision }

  function trySyncTimer(sample: VutronSleepTimerState, capturedRevision: number): void {
    if (capturedRevision === sleepTimerRevision && !sleepTimerBusy.value) syncSleepTimer(sample)
  }

  return {
    sleepTimerDeadline, sleepTimerNow, sleepTimerBusy, sleepTimerMinutes, sleepWaiting,
    sleepTimerMode, sleepTimerRemainingTracks, sleepTimerFadeSeconds, sleepTimerActive,
    sleepTimerRemainingMs, sleepTimerLabel,
    stopSleepClock, startSleepClock, syncSleepTimer,
    setSleepTimer, setSleepTimerSeconds, setSleepTimerSettings, clearSleepTimer,
    captureTimerRevision, trySyncTimer,
  }
}
