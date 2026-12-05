import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { createLibraryReadScope, isLibraryReadCancelled } from '../../platform/libraryReadRequests'
import { vutronPlugin, type VutronProfile } from '../../platform/vutronPlugin'
import type { VutronRadio, VutronRadioListKind, VutronRadioProgram } from '../../platform/radioTypes'

export function createNeteaseRadio(profile: Ref<VutronProfile | undefined>, online: Ref<boolean>, afterPlay: () => Promise<unknown>) {
  const reads = createLibraryReadScope(vutronPlugin, 'radio')
  const radios = ref<VutronRadio[]>([]), radioPrograms = ref<VutronRadioProgram[]>([]), selectedRadio = ref<VutronRadio>()
  const radiosLoading = ref(false), radioProgramsLoading = ref(false), radioMutationBusy = ref(false), radioPlaybackBusy = ref(false)
  const radiosHasMore = ref(false), radioProgramsHasMore = ref(false), radioError = ref(''), radioRefreshRequired = ref(false)
  const radioTotal = ref(0), radioProgramsTotal = ref(0)
  const radioListKind = ref<VutronRadioListKind>('subscribed'), radioKeywords = ref(''), radioAscending = ref(false)
  let listToken = 0, programToken = 0, operationToken = 0, listOffset = 0, programOffset = 0
  let query: { kind: VutronRadioListKind; keywords: string } = { kind: 'subscribed', keywords: '' }, ascending = false
  function owner() {
    const code = !profile.value?.userId ? 'RADIO_LOGIN_REQUIRED' : !online.value ? 'RADIO_OFFLINE' : ''
    if (code) { radioError.value = code; throw new Error(code) }
    return profile.value!.userId
  }
  function valid(id: number) { return id === profile.value?.userId && online.value }
  function failed(error: unknown) { const value = error as { code?: string; message?: string }; radioError.value = value?.code || value?.message || 'RADIO_REQUEST_FAILED' }
  function clearNeteaseRadio() {
    reads.cancel()
    ++listToken; ++programToken; ++operationToken; radios.value = []; radioPrograms.value = []; selectedRadio.value = undefined
    radiosLoading.value = radioProgramsLoading.value = false; radiosHasMore.value = radioProgramsHasMore.value = false
    radioTotal.value = radioProgramsTotal.value = 0; radioError.value = ''; radioRefreshRequired.value = false
    listOffset = programOffset = 0
    query = { kind: 'subscribed', keywords: '' }; ascending = false
    radioListKind.value = 'subscribed'; radioKeywords.value = ''; radioAscending.value = false
  }
  function closeNeteaseRadio() {
    reads.cancel('programs')
    ++programToken; selectedRadio.value = undefined; radioPrograms.value = []
    radioProgramsLoading.value = radioProgramsHasMore.value = false; radioProgramsTotal.value = programOffset = 0
  }
  function suspendNeteaseRadioRequests() { reads.cancel(); ++listToken; ++programToken; radiosLoading.value = radioProgramsLoading.value = false }
  watch(() => profile.value?.userId, clearNeteaseRadio, { flush: 'sync' })
  watch(online, enabled => { if (!enabled) { suspendNeteaseRadioRequests(); ++operationToken } }, { flush: 'sync' })
  onScopeDispose(suspendNeteaseRadioRequests, true)
  async function loadNeteaseRadios(kind: VutronRadioListKind = 'subscribed', keywords = '', append = false) {
    if (append && (!radiosHasMore.value || radiosLoading.value)) return
    const userId = owner(), token = ++listToken
    if (!vutronPlugin.getNeteaseRadios) throw new Error('RADIO_UNSUPPORTED')
    const requestedQuery = append ? query : { kind, keywords }
    radiosLoading.value = true; radioError.value = ''
    try {
      const page = await reads.run('list', requestToken => vutronPlugin.getNeteaseRadios!({ userId, ...requestedQuery, offset: append ? listOffset : 0, limit: 30, requestToken }))
      if (token !== listToken || !valid(userId) || page.userId !== userId) return
      const seen = new Set(append ? radios.value.map(row => row.id) : [])
      radios.value = [...(append ? radios.value : []), ...page.radios.filter(row => !seen.has(row.id) && Boolean(seen.add(row.id)))]
      listOffset = page.nextOffset; radiosHasMore.value = page.hasMore; radioTotal.value = page.total
      query = requestedQuery; radioListKind.value = query.kind; radioKeywords.value = query.keywords
    } catch (error) { if (token !== listToken || !valid(userId) || isLibraryReadCancelled(error)) return; failed(error); throw error }
    finally { if (token === listToken) radiosLoading.value = false }
  }
  async function loadPrograms(radioId: number, append: boolean, token: number, userId: number) {
    if (!vutronPlugin.getNeteaseRadioPrograms) throw new Error('RADIO_UNSUPPORTED')
    const page = await reads.run('programs', requestToken => vutronPlugin.getNeteaseRadioPrograms!({ userId, radioId, offset: append ? programOffset : 0, limit: 30, ascending, requestToken }))
    if (token !== programToken || !valid(userId) || page.userId !== userId || page.radioId !== radioId) return
    const seen = new Set(append ? radioPrograms.value.map(row => row.id) : [])
    radioPrograms.value = [...(append ? radioPrograms.value : []), ...page.programs.filter(row => !seen.has(row.id) && Boolean(seen.add(row.id)))]
    programOffset = page.nextOffset; radioProgramsHasMore.value = page.hasMore; radioProgramsTotal.value = page.total
  }
  async function openNeteaseRadio(radioId: number, oldestFirst = false) {
    const userId = owner(), token = ++programToken
    if (!vutronPlugin.getNeteaseRadioDetail) throw new Error('RADIO_UNSUPPORTED')
    radioProgramsLoading.value = true; radioError.value = ''; ascending = oldestFirst
    radioPrograms.value = []; selectedRadio.value = undefined; radioProgramsHasMore.value = false; radioProgramsTotal.value = 0
    try {
      const result = await reads.run('programs', requestToken => vutronPlugin.getNeteaseRadioDetail!({ userId, radioId, requestToken }))
      if (token !== programToken || !valid(userId) || result.userId !== userId) return
      selectedRadio.value = result.radio
      await loadPrograms(radioId, false, token, userId)
      if (token === programToken && valid(userId)) radioAscending.value = oldestFirst
    } catch (error) { if (token !== programToken || !valid(userId) || isLibraryReadCancelled(error)) return; failed(error); throw error }
    finally { if (token === programToken) radioProgramsLoading.value = false }
  }
  async function loadMoreNeteasePrograms() {
    const radio = selectedRadio.value
    if (!radio || !radioProgramsHasMore.value || radioProgramsLoading.value) return
    const userId = owner(), token = programToken; radioProgramsLoading.value = true; radioError.value = ''
    try { await loadPrograms(radio.id, true, token, userId) }
    catch (error) { if (token !== programToken || !valid(userId) || isLibraryReadCancelled(error)) return; failed(error); throw error }
    finally { if (token === programToken) radioProgramsLoading.value = false }
  }
  async function setNeteaseRadioSubscription(radioId: number, subscribed: boolean) {
    if (radioMutationBusy.value) throw new Error('RADIO_BUSY')
    const userId = owner(), token = operationToken
    if (!vutronPlugin.setNeteaseRadioSubscription) throw new Error('RADIO_UNSUPPORTED')
    radioMutationBusy.value = true; radioError.value = ''; radioRefreshRequired.value = false
    try {
      const result = await vutronPlugin.setNeteaseRadioSubscription({ userId, radioId, subscribed })
      if (token !== operationToken || !valid(userId) || result.userId !== userId) return result
      radioRefreshRequired.value = Boolean(result.refreshFailed)
      if (result.radio) {
        ++listToken; reads.cancel('list'); radiosLoading.value = false
        radios.value = radios.value.map(row => row.id === radioId ? result.radio! : row)
        if (selectedRadio.value?.id === radioId) selectedRadio.value = result.radio
      }
      if (result.committed) try { await loadNeteaseRadios(query.kind, query.keywords) } catch { radioRefreshRequired.value = true }
      return result
    } catch (error) { if (token === operationToken && valid(userId)) failed(error); throw error }
    finally { radioMutationBusy.value = false }
  }
  async function playNeteaseProgram(program: VutronRadioProgram) {
    owner()
    if (!program.track || !program.canAttemptPlayback) throw new Error(program.reason || 'RADIO_AUDIO_UNAVAILABLE')
    if (radioPlaybackBusy.value) return
    radioPlaybackBusy.value = true; radioError.value = ''
    try {
      const queue = radioPrograms.value.flatMap(row => row.track ? [row.track] : [])
      const index = queue.findIndex(row => row.radioProgramId === program.id)
      await vutronPlugin.play({ track: program.track, queue: index < 0 ? [program.track] : queue, index: Math.max(0, index) })
      await afterPlay()
    } catch (error) { failed(error); throw error }
    finally { radioPlaybackBusy.value = false }
  }
  return { radios, radioPrograms, selectedRadio, radiosLoading, radioProgramsLoading, radioMutationBusy, radioPlaybackBusy,
    radioListKind, radioKeywords, radioAscending, closeNeteaseRadio, suspendNeteaseRadioRequests,
    radiosHasMore, radioProgramsHasMore, radioTotal, radioProgramsTotal, radioError, radioRefreshRequired,
    loadNeteaseRadios, loadMoreNeteaseRadios: () => loadNeteaseRadios(query.kind, query.keywords, true),
    openNeteaseRadio, loadMoreNeteasePrograms, setNeteaseRadioSubscription, playNeteaseProgram, clearNeteaseRadio }
}
