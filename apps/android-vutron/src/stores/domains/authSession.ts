import { translate as t } from '../../platform/i18n'
import { computed, ref, type Ref } from 'vue'
import { localOnlyMode, setLocalOnlyPreference } from '../../platform/localOnlyMode'
import { vutronPlugin, type VutronProfile, type VutronNetworkState } from '../../platform/vutronPlugin'

interface AuthSessionOptions {
  loading: Ref<boolean>
  error: Ref<string>
  formatError(cause: unknown, fallback: string): string
  restoreLocalState(): Promise<void>
  loadOnlineState(): Promise<void>
  resetToLocalLibrary(): void
  resetToOnlineHome(): void
  beforeLogout(): Promise<void>
  clearOnlineState(): void
  startPlaybackPolling(): void
  onAutomaticOffline?(): void
}

/** Owns authentication and mode transitions; library/player state stays with its domain. */
export function createAuthSession(options: AuthSessionOptions) {
  const profile = ref<VutronProfile>()
  const localOnly = localOnlyMode
  const manualLocalOnly = ref(localOnly.value)
  const networkConnected = ref(true)
  const networkReason = ref<VutronNetworkState['reason']>(null)
  const connectivityRetrying = ref(false)
  const connectivityError = ref('')
  const loginRequested = ref(false)
  const localModeLoading = ref(false)
  const loggedIn = computed(() => Boolean(profile.value))
  const hasAccess = computed(() => loggedIn.value || localOnly.value)
  const loginVisible = computed(() => loginRequested.value || !hasAccess.value)
  const onlineAvailable = computed(() => loggedIn.value && !localOnly.value)
  const guestSession = ref(false)
  const catalogAvailable = computed(() => onlineAvailable.value || (
    guestSession.value && !loggedIn.value && !manualLocalOnly.value && networkConnected.value
  ))
  const qrLoginKey = ref('')
  const qrLoginImage = ref('')
  const qrLoginStatus = ref('')
  const qrLoginLoading = ref(false)
  let loginGeneration = 0
  let networkRequest = 0, restored = false, networkChangedDuringRestore = false
  let networkListener: { remove(): Promise<void> } | undefined
  let monitoring = false
  let monitorGeneration = 0
  function applyMode(persist = false) {
    setLocalOnlyPreference(manualLocalOnly.value || !networkConnected.value || !profile.value, persist, manualLocalOnly.value)
  }
  function connected(value?: boolean) { return value ?? (typeof navigator === 'undefined' || navigator.onLine !== false) }
  function applyNetwork(mode: VutronNetworkState) {
    networkConnected.value = connected(mode.connected)
    networkReason.value = networkConnected.value ? null : mode.reason ?? 'system'
    if (networkConnected.value) connectivityError.value = ''
  }
  async function initializeNetworkMonitoring() {
    if (monitoring) return
    monitoring = true
    const token = ++monitorGeneration
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('online', onNetworkEvent); window.addEventListener('offline', onNetworkEvent)
    }
    if (vutronPlugin.addListener) {
      try { const listener = await vutronPlugin.addListener('musicNetworkChanged', onNetworkEvent); if (monitoring && token === monitorGeneration) networkListener = listener; else await listener.remove() }
      catch { /* Visibility and browser connectivity events can still refresh the native snapshot. */ }
    }
  }
  function onNetworkEvent() {
    if (!monitoring) return
    if (restored) return refreshConnectivity()
    networkChangedDuringRestore = true
  }
  function disposeNetworkMonitoring() {
    monitoring = false; restored = false; networkRequest++; monitorGeneration++
    if (typeof window !== 'undefined' && window.removeEventListener) {
      window.removeEventListener('online', onNetworkEvent); window.removeEventListener('offline', onNetworkEvent)
    }
    void networkListener?.remove(); networkListener = undefined
  }
  async function refreshConnectivity() {
    const request = ++networkRequest, generation = loginGeneration
    try {
      const mode = await vutronPlugin.getLocalOnly()
      if (request !== networkRequest || generation !== loginGeneration) return
      applyNetwork(mode)
      if (!manualLocalOnly.value && networkConnected.value && !profile.value) {
        const session = await vutronPlugin.getSession()
        if (request !== networkRequest || generation !== loginGeneration) return
        if (session.loggedIn && session.profile) profile.value = session.profile
        guestSession.value = !session.loggedIn && !session.restorePending
      }
      const wasOffline = localOnly.value
      applyMode()
      if (restored && wasOffline !== localOnly.value) {
        if (localOnly.value) (options.onAutomaticOffline || options.resetToLocalLibrary)()
        else void options.loadOnlineState().catch(cause => {
          if (request === networkRequest && generation === loginGeneration) options.error.value = options.formatError(cause, t('mobile.runtimeText.networkReadFailed'))
        })
      }
    } catch (cause) {
      if (request === networkRequest && generation === loginGeneration) options.error.value = options.formatError(cause, t('mobile.runtimeText.networkReadFailed'))
    }
  }

  async function retryConnectivity(): Promise<VutronNetworkState | undefined> {
    if (connectivityRetrying.value || manualLocalOnly.value) return
    connectivityRetrying.value = true
    connectivityError.value = ''
    const generation = loginGeneration
    try {
      const state = vutronPlugin.retryConnectivity ? await vutronPlugin.retryConnectivity() : await vutronPlugin.getLocalOnly()
      // Re-read after the probe, as a native network change can race its completion event.
      if (generation === loginGeneration) await refreshConnectivity()
      return state
    } catch (cause) {
      if (generation === loginGeneration) {
        const fallback = t('mobile.runtimeText.networkReadFailed')
        connectivityError.value = (cause as { code?: string })?.code === 'CONNECTIVITY_CHECK_FAILED' ? fallback : options.formatError(cause, fallback)
      }
      return undefined
    } finally { connectivityRetrying.value = false }
  }

  // Native explicit login can finish after the user has returned to local mode.
  async function reconcileCancelledLogin() {
    if (localOnly.value) {
      try { await vutronPlugin.setLocalOnly({ enabled: true, manual: manualLocalOnly.value }) }
      catch (cause) { options.error.value = options.formatError(cause, t('mobile.runtimeText.localModeRestoreFailed')) }
    }
  }

  async function restore(afterBackup = false) {
    const generation = ++loginGeneration
    restored = false; networkChangedDuringRestore = false; networkRequest++
    guestSession.value = false
    if (afterBackup) loginRequested.value = false
    await initializeNetworkMonitoring()
    try {
      const mode = await vutronPlugin.getLocalOnly()
      if (generation !== loginGeneration) return
      manualLocalOnly.value = mode.manual ?? (mode.enabled || manualLocalOnly.value)
      applyNetwork(mode)
      const session = await vutronPlugin.getSession()
      if (generation !== loginGeneration) return
      if (session.loggedIn && session.profile) profile.value = session.profile
      else if (afterBackup || !session.restorePending) profile.value = undefined
      guestSession.value = !session.loggedIn && !session.restorePending
      applyMode(true)
      const saved = await vutronPlugin.setLocalOnly({ enabled: localOnly.value, manual: manualLocalOnly.value })
      if (generation !== loginGeneration) return
      if (saved?.connected !== undefined) { applyNetwork(saved); applyMode() }
      if (!afterBackup && localOnly.value) options.resetToLocalLibrary()
    } catch (cause) {
      if (generation !== loginGeneration) return
      guestSession.value = false
      setLocalOnlyPreference(true, false)
      if (afterBackup) profile.value = undefined
      if (!afterBackup) options.resetToLocalLibrary()
      options.error.value = options.formatError(cause, t('mobile.runtimeText.nativeBridgeUnavailable'))
      try { await vutronPlugin.setLocalOnly({ enabled: true, manual: manualLocalOnly.value }) }
      catch { /* Keep the original bridge/session failure visible. */ }
    }
    if (generation !== loginGeneration) return
    if (!afterBackup) await options.restoreLocalState()
    if (generation === loginGeneration) {
      restored = true
      if (networkChangedDuringRestore) {
        networkChangedDuringRestore = false
        const previouslyOnline = onlineAvailable.value
        await refreshConnectivity()
        // A transition to online already schedules its own library refresh.
        if (generation !== loginGeneration || !previouslyOnline) return
      }
      if (onlineAvailable.value) {
        if (afterBackup) void options.loadOnlineState()
        else await options.loadOnlineState()
      }
    }
  }

  async function clearQrSession() {
    const key = qrLoginKey.value
    qrLoginKey.value = ''
    qrLoginImage.value = ''
    qrLoginLoading.value = false
    if (key) {
      try { await vutronPlugin.cancelQrLogin?.({ key }) }
      catch { /* Session can expire independently. */ }
    }
  }

  async function cancelQrLogin() {
    ++loginGeneration
    await clearQrSession()
  }

  async function enterLocalOnly() {
    if (localModeLoading.value) return
    localModeLoading.value = true
    const generation = ++loginGeneration
    networkRequest++
    try {
      await vutronPlugin.setLocalOnly({ enabled: true, manual: true })
      if (generation !== loginGeneration) return
      manualLocalOnly.value = true
      setLocalOnlyPreference(true)
      loginRequested.value = false
      options.loading.value = false
      await clearQrSession()
      if (generation !== loginGeneration) return
      options.error.value = ''
      const reset = options.onAutomaticOffline || options.resetToLocalLibrary; reset()
      await options.restoreLocalState()
      options.startPlaybackPolling()
    } catch (cause) {
      if (generation === loginGeneration) options.error.value = options.formatError(cause, t('mobile.runtimeText.localModeEnterFailed'))
    } finally { localModeLoading.value = false }
  }

  async function useAutomaticMode() {
    if (localModeLoading.value) return
    localModeLoading.value = true
    const generation = ++loginGeneration
    networkRequest++
    try {
      await vutronPlugin.setLocalOnly({ enabled: !networkConnected.value || !profile.value, manual: false })
      if (generation !== loginGeneration) return
      manualLocalOnly.value = false
      setLocalOnlyPreference(localOnly.value, true, false)
      await refreshConnectivity()
    } catch (cause) { if (generation === loginGeneration) options.error.value = options.formatError(cause, t('mobile.runtimeText.autoModeRestoreFailed')) }
    finally { localModeLoading.value = false }
  }

  function requestLogin() {
    loginRequested.value = true
    options.error.value = ''
  }

  async function completeLogin(account: VutronProfile, generation: number) {
    if (generation !== loginGeneration) { await reconcileCancelledLogin(); return }
    const mode = await vutronPlugin.setLocalOnly({ enabled: !networkConnected.value, manual: false })
    if (generation !== loginGeneration) { await reconcileCancelledLogin(); return }
    applyNetwork(mode)
    networkRequest++; manualLocalOnly.value = false
    loginRequested.value = false
    guestSession.value = false
    profile.value = account
    applyMode(true)
    if (localOnly.value) options.resetToLocalLibrary()
    else options.resetToOnlineHome()
    qrLoginKey.value = ''
    qrLoginImage.value = ''
    qrLoginStatus.value = t('mobile.runtimeText.loginLoadingLibrary')
    restored = true
    await Promise.all([options.restoreLocalState(), ...(onlineAvailable.value ? [options.loadOnlineState()] : [])])
    if (generation === loginGeneration) options.startPlaybackPolling()
  }

  async function login(cookie: string) {
    if (!cookie.trim()) { options.error.value = t('mobile.runtimeText.cookieRequired'); return }
    options.loading.value = true
    options.error.value = ''
    const generation = ++loginGeneration
    try {
      const result = await vutronPlugin.loginWithCookie({ cookie: cookie.trim() })
      await completeLogin(result.profile, generation)
    } catch (cause) {
      if (generation === loginGeneration) options.error.value = options.formatError(cause, t('mobile.runtimeText.neteaseLoginFailed'))
    } finally { if (generation === loginGeneration) options.loading.value = false }
  }

  async function createQrLogin() {
    if (!vutronPlugin.createQrLogin) { qrLoginStatus.value = t('mobile.runtimeText.qrUnsupported'); return }
    qrLoginLoading.value = true
    const generation = ++loginGeneration
    qrLoginStatus.value = t('mobile.runtimeText.qrLoading')
    const previousKey = qrLoginKey.value
    qrLoginKey.value = ''
    qrLoginImage.value = ''
    try {
      if (previousKey) {
        try { await vutronPlugin.cancelQrLogin?.({ key: previousKey }) }
        catch { /* Old QR session may already be expired. */ }
      }
      if (generation !== loginGeneration) return
      const result = await vutronPlugin.createQrLogin()
      if (generation !== loginGeneration) {
        await vutronPlugin.cancelQrLogin?.({ key: result.key })
        return
      }
      qrLoginKey.value = result.key
      qrLoginImage.value = result.imageData
      qrLoginStatus.value = t('mobile.runtimeText.qrScanHint')
    } catch (cause) {
      if (generation === loginGeneration) qrLoginStatus.value = options.formatError(cause, t('mobile.runtimeText.qrLoadFailed'))
    } finally { if (generation === loginGeneration) qrLoginLoading.value = false }
  }

  async function checkQrLogin() {
    if (!qrLoginKey.value || !vutronPlugin.checkQrLogin || qrLoginLoading.value) return
    qrLoginLoading.value = true
    const key = qrLoginKey.value
    const generation = loginGeneration
    try {
      const result = await vutronPlugin.checkQrLogin({ key })
      if (generation !== loginGeneration || key !== qrLoginKey.value) {
        if (result.loggedIn) await reconcileCancelledLogin()
        return
      }
      if (result.loggedIn && result.profile) await completeLogin(result.profile, generation)
      else if (result.code === 800) {
        qrLoginKey.value = ''
        qrLoginImage.value = ''
        qrLoginStatus.value = t('mobile.runtimeText.qrExpired')
      } else if (result.code === 802) qrLoginStatus.value = t('mobile.runtimeText.qrScanned')
      else if (result.code === 801) qrLoginStatus.value = t('mobile.runtimeText.qrWaiting')
      else qrLoginStatus.value = result.message || t('mobile.runtimeText.qrChecking')
    } catch (cause) {
      if (generation === loginGeneration) qrLoginStatus.value = options.formatError(cause, t('mobile.runtimeText.networkUnavailable')) + t('mobile.runtimeText.qrContinueChecking')
    } finally { if (generation === loginGeneration) qrLoginLoading.value = false }
  }

  async function logout() {
    ++loginGeneration
    await options.beforeLogout()
    await clearQrSession()
    try { await vutronPlugin.logout() }
    catch (cause) { options.error.value = options.formatError(cause, t('mobile.runtimeText.logoutFailed')); return }
    profile.value = undefined
    guestSession.value = true
    options.clearOnlineState()
    options.resetToLocalLibrary()
    await enterLocalOnly()
  }

  return {
    profile, localOnly, manualLocalOnly, networkConnected, networkReason, connectivityRetrying, connectivityError, loginRequested, localModeLoading, loggedIn, hasAccess, loginVisible, onlineAvailable, catalogAvailable,
    qrLoginKey, qrLoginImage, qrLoginStatus, qrLoginLoading,
    restore, enterLocalOnly, useAutomaticMode, refreshConnectivity, retryConnectivity, disposeNetworkMonitoring, requestLogin, login, createQrLogin, checkQrLogin, cancelQrLogin, logout
  }
}
