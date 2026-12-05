const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const vue = require('vue')

const root = path.resolve(__dirname, '../src')

function createFallbackLibraryReadRequests() {
  let seq = 0
  return {
    isLibraryReadCancelled(error) {
      if (!error) return false
      const code = typeof error === 'string' ? error : error.code || error.message || ''
      return String(code).includes('REQUEST_CANCELLED')
    },
    createLibraryReadScope(prefix = 'read') {
      const active = new Map()
      return {
        begin(slot = 'default', onCancel) {
          const prev = active.get(slot)
          if (prev) {
            prev.cancelled = true
            try { prev.onCancel?.(prev.requestId) } catch {}
          }
          const token = {
            requestId: `${prefix}:${slot}:${++seq}`,
            cancelled: false,
            onCancel,
            isActive() { return !this.cancelled && active.get(slot) === this },
            finish() { if (active.get(slot) === this) active.delete(slot) },
          }
          active.set(slot, token)
          return token
        },
        cancel(slot) {
          if (slot === undefined) {
            for (const entry of active.values()) {
              entry.cancelled = true
              try { entry.onCancel?.(entry.requestId) } catch {}
            }
            active.clear()
            return
          }
          const entry = active.get(slot)
          if (!entry) return
          entry.cancelled = true
          active.delete(slot)
          try { entry.onCancel?.(entry.requestId) } catch {}
        },
        cancelAll() { this.cancel() },
      }
    },
  }
}

function loadTs(relative, deps = {}, cache = new Map()) {
  const filename = path.join(root, relative)
  if (cache.has(filename)) return cache.get(filename).exports
  const module = { exports: {} }
  cache.set(filename, module)
  const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const requireDependency = name => {
    if (name === 'vue') return vue
    for (const [suffix, value] of Object.entries(deps)) {
      if (name === suffix || name.endsWith(suffix)) return value
    }
    if (name.endsWith('/libraryReadRequests')) {
      return fs.existsSync(path.join(root, 'platform/libraryReadRequests.ts'))
        ? loadTs('platform/libraryReadRequests.ts', deps, cache)
        : createFallbackLibraryReadRequests()
    }
    if (name.endsWith('/vutronPlugin')) return { vutronPlugin: {} }
    if (name.endsWith('/bridge')) return { musicPluginBridge: {} }
    if (name.endsWith('/i18n')) return { translate: key => key }
    if (name.startsWith('.')) {
      const resolved = path.resolve(path.dirname(filename), name.endsWith('.ts') ? name : name + '.ts')
      if (resolved.startsWith(root + path.sep) && fs.existsSync(resolved)) {
        return loadTs(path.relative(root, resolved), deps, cache)
      }
    }
    throw new Error('Unexpected dependency: ' + name)
  }
  vm.runInNewContext(output, {
    module, exports: module.exports, require: requireDependency,
    console, Error, TypeError, RangeError, Date, Number, Math, Set, Map, WeakMap,
    String, Boolean, Object, Array, Promise, Symbol, RegExp, JSON,
    setTimeout, clearTimeout, queueMicrotask,
    AbortController: globalThis.AbortController,
    AbortSignal: globalThis.AbortSignal,
    DOMException: globalThis.DOMException,
    crypto: globalThis.crypto,
    performance: globalThis.performance,
  })
  return module.exports
}

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

test('featureErrors normalizes bracketed codes and maps radio/bilibili/mixed/request/process-exit errors cleanly', () => {
  const zh = JSON.parse(fs.readFileSync(path.join(root, 'locales/zh-hans.json'), 'utf8'))
  const translate = key => {
    const parts = key.replace(/^mobile\./, '').split('.')
    let cur = zh
    for (const p of parts) cur = cur?.[p]
    return typeof cur === 'string' ? cur : key
  }
  const mod = loadTs('platform/featureErrors.ts', { '/i18n': { translate } })

  assert.equal(mod.normalizeErrorCode('[BILIBILI_INVALID_RESPONSE] BILIBILI_INVALID_RESPONSE'), 'BILIBILI_INVALID_RESPONSE')
  assert.equal(mod.normalizeErrorCode('[MIXED_CONFLICT] revision mismatch'), 'MIXED_CONFLICT')
  assert.equal(mod.normalizeErrorCode('[REQUEST_TIMEOUT] timed out'), 'REQUEST_TIMEOUT')
  assert.equal(mod.normalizeErrorCode('REQUEST_BUSY: queue saturated'), 'REQUEST_BUSY')
  assert.equal(mod.localizeBilibiliError('[BILIBILI_INVALID_RESPONSE] BILIBILI_INVALID_RESPONSE'), zh.bilibiliErrors.requestFailed)
  assert.equal(mod.localizeBilibiliError({ code: 'BILIBILI_TIMEOUT' }), zh.bilibiliErrors.requestTimeout)
  assert.equal(mod.localizeBilibiliError({ code: 'REQUEST_TIMEOUT' }), zh.bilibiliErrors.requestTimeout)
  assert.equal(mod.localizeBilibiliError('[REQUEST_BUSY] busy'), zh.bilibiliErrors.requestBusy)
  assert.equal(mod.localizeBilibiliError('REQUEST_CANCELLED'), '')
  assert.equal(mod.localizeRadioError('RADIO_RESPONSE_INVALID'), zh.radioErrors.responseInvalid)
  assert.equal(mod.localizeRadioError('[RADIO_RESPONSE_INVALID] bad json'), zh.radioErrors.responseInvalid)
  assert.equal(mod.localizeRadioError('RADIO_INVALID_ID'), zh.radioErrors.invalidParams)
  assert.equal(mod.localizeRadioError('REQUEST_TIMEOUT'), zh.radioErrors.requestTimeout)
  assert.equal(mod.localizeRadioError('RADIO_TIMEOUT'), zh.radioErrors.requestTimeout)
  assert.equal(mod.localizeRadioError('REQUEST_BUSY'), zh.radioErrors.requestBusy)
  assert.equal(mod.localizeRadioError('REQUEST_CANCELLED'), '')
  assert.equal(mod.localizeMixedError('REQUEST_TIMEOUT'), zh.mixedErrors.REQUEST_TIMEOUT)
  assert.equal(mod.localizeMixedError('REQUEST_BUSY'), zh.mixedErrors.REQUEST_BUSY)
  assert.equal(mod.localizeMixedError('REQUEST_CANCELLED'), '')
  assert.equal(mod.localizeProcessExitError('PROCESS_EXIT_UNAVAILABLE'), zh.about.diagnosticsUnavailable)
  assert.equal(mod.localizeProcessExitError(new Error()), zh.about.diagnosticsUnavailable)
  assert.equal(mod.localizeProcessExitError('REQUEST_CANCELLED'), '')
})

test('processExitDiagnostics helpers normalize unknown reasons and format memory and timestamps', () => {
  const mod = loadTs('platform/processExitDiagnostics.ts')
  assert.equal(mod.normalizeExitReason('low_memory'), 'low_memory')
  assert.equal(mod.normalizeExitReason('something_new'), 'other')
  assert.equal(mod.formatMemoryMb(143360), '140 MB')
  assert.equal(mod.formatMemoryMb(5120), '5.0 MB')
  assert.equal(mod.formatMemoryMb(0), '')
  assert.match(mod.formatExitTimestamp(1733300000000), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  assert.equal(mod.formatExitTimestamp(undefined), '')
})

test('mixedLibrary setMixedTrackSort short-circuits unchanged sorts and forwards custom/auto sorts', async () => {
  const mutations = []
  const api = {
    getMixedPlaylistTracks: async () => ({
      playlist: { id: 'm1', name: 'Mix', description: '', trackCount: 2, revision: 3, createTime: 1, updatedAt: 2, sortMode: 'custom', sortDescending: false },
      tracks: [{ id: 1, mixedEntryId: 'e1' }, { id: 2, mixedEntryId: 'e2' }],
      offset: 0,
      nextOffset: 2,
      hasMore: false,
    }),
    manageMixedPlaylist: async req => {
      mutations.push(req)
      return {
        changed: true,
        playlist: { id: 'm1', name: 'Mix', description: '', trackCount: 2, revision: 4, createTime: 1, updatedAt: 3, sortMode: req.sortMode, sortDescending: Boolean(req.descending) },
      }
    },
  }
  const store = loadTs('stores/domains/mixedLibrary.ts', {
    '/vutronPlugin': { vutronPlugin: api },
    '/playlistOrdering': { recordPlaylistPlayback() {} },
  }).createMixedLibrary(async () => {})

  await store.openMixedPlaylist('m1')
  const noop = await store.setMixedTrackSort('custom', true)
  assert.equal(noop.changed, false)
  assert.equal(mutations.length, 0)

  const changed = await store.setMixedTrackSort('title', true)
  assert.equal(changed.changed, true)
  assert.equal(mutations.length, 1)
  assert.equal(mutations[0].action, 'sort')
  assert.equal(mutations[0].sortMode, 'title')
  assert.equal(mutations[0].descending, true)
})

test('neteaseRadio tracks radioListKind/radioAscending and releases loading on suspend/close', async () => {
  const pending = deferred()
  const profile = vue.ref({ userId: 7 }), online = vue.ref(true)
  const api = {
    getNeteaseRadios: async req => {
      if (req.kind === 'search') return pending.promise
      return { userId: 7, radios: [{ id: 101, name: 'Rec Show' }], offset: 0, nextOffset: 1, total: 1, hasMore: false }
    },
    getNeteaseRadioDetail: async () => ({ userId: 7, radio: { id: 101, name: 'Rec Show', programCount: 1 } }),
    getNeteaseRadioPrograms: async () => ({ userId: 7, radioId: 101, ascending: true, programs: [{ id: 501 }], offset: 0, nextOffset: 1, total: 1, hasMore: false }),
  }
  const store = loadTs('stores/domains/neteaseRadio.ts', {
    '/vutronPlugin': { vutronPlugin: api },
  }).createNeteaseRadio(profile, online, async () => {})

  await store.loadNeteaseRadios('recommended')
  assert.equal(store.radioListKind.value, 'recommended')
  await store.openNeteaseRadio(101, true)
  assert.equal(store.radioAscending.value, true)
  store.closeNeteaseRadio()
  assert.equal(store.selectedRadio.value, undefined)
  assert.equal(store.radioPrograms.value.length, 0)

  const searchPromise = store.loadNeteaseRadios('search', 'jazz')
  assert.equal(store.radiosLoading.value, true)
  store.suspendNeteaseRadioRequests()
  assert.equal(store.radiosLoading.value, false)
  pending.resolve({ userId: 7, radios: [{ id: 999, name: 'Stale' }], offset: 0, nextOffset: 1, total: 1, hasMore: false })
  await searchPromise
  assert.equal(store.radioListKind.value, 'recommended')
  assert.equal(store.radios.value[0].id, 101)
})

test('bilibiliLibrary updates bilibiliOwnerId/visibility only on success and suspend frees loading', async () => {
  const pending = deferred()
  const manual = vue.ref(false), connected = vue.ref(true)
  const api = {
    listMusicPlugins: async () => ({ plugins: [{ id: 'bilibili', enabled: true, accountScope: 'u1' }] }),
    callMusicPlugin: async req => {
      if (req.method === 'getAccount') return { code: 200, loggedIn: true, user: { userId: 'u1' } }
      if (req.method === 'userPlaylist' && req.params?.ownerId === '999') {
        return { code: 200, playlists: [{ id: 'f999', name: 'Other Fav' }] }
      }
      if (req.method === 'getPlaylistDetail') return pending.promise
      return { code: 200, playlists: [] }
    },
  }
  const protocol = loadTs('plugins/protocol.ts')
  const store = loadTs('stores/domains/bilibiliLibrary.ts', {
    '/bridge': { musicPluginBridge: api },
    '/useMusicSources': { notifyMusicSourcesChanged() {} },
    '/protocol': protocol,
  }).createBilibiliLibrary(manual, connected, async () => {})

  await store.refreshBilibiliSession()
  await store.loadBilibiliFavorites({ ownerId: '999', visibility: 'public' })
  assert.equal(store.bilibiliOwnerId.value, '999')
  assert.equal(store.bilibiliVisibility.value, 'public')

  const opening = store.openBilibiliFavorite('f999')
  assert.equal(store.bilibiliTracksLoading.value, true)
  store.suspendBilibiliRequests()
  assert.equal(store.bilibiliTracksLoading.value, false)
  pending.resolve({ code: 200, data: { id: 'f999', name: 'Late', tracks: [] } })
  await opening
  assert.equal(store.selectedBilibiliFavorite.value, undefined)
})

test('zh-hans, zh-hant, and en locales have identical key structures', () => {
  const keysOf = (obj, prefix = '') => Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' && !Array.isArray(v) ? keysOf(v, prefix + k + '.') : [prefix + k]
  ).sort()
  const zhHans = keysOf(JSON.parse(fs.readFileSync(path.join(root, 'locales/zh-hans.json'), 'utf8')))
  const zhHant = keysOf(JSON.parse(fs.readFileSync(path.join(root, 'locales/zh-hant.json'), 'utf8')))
  const en = keysOf(JSON.parse(fs.readFileSync(path.join(root, 'locales/en.json'), 'utf8')))
  assert.deepEqual(zhHans, zhHant)
  assert.deepEqual(zhHans, en)
})
