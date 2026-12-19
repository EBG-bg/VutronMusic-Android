const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const vue = require('vue')
const root = path.resolve(__dirname, '../src')
const plain = value => JSON.parse(JSON.stringify(value))

function load(relative, native = {}, plugins = {}, cache = new Map()) {
  const filename = path.join(root, relative)
  if (cache.has(filename)) return cache.get(filename).exports
  const module = { exports: {} }
  cache.set(filename, module)
  const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText
  const requireDependency = name => {
    if (name === 'vue') return vue
    if (name.endsWith('/vutronPlugin')) return { vutronPlugin: native }
    if (name.endsWith('/bridge')) return { musicPluginBridge: plugins }
    if (name.endsWith('/useMusicSources')) return { notifyMusicSourcesChanged() {} }
    if (name.endsWith('/playlistOrdering')) return { recordPlaylistPlayback() {} }
    if (name.endsWith('/protocol')) return load('plugins/protocol.ts', native, plugins, cache)
    if (name.endsWith('/i18n')) return { translate: key => key }
    if (name.endsWith('/libraryReadRequests')) {
      return load('platform/libraryReadRequests.ts', native, plugins, cache)
    }
    if (name.startsWith('.')) {
      const resolved = path.resolve(path.dirname(filename), name.endsWith('.ts') ? name : name + '.ts')
      if (resolved.startsWith(root + path.sep) && fs.existsSync(resolved)) {
        return load(path.relative(root, resolved), native, plugins, cache)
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
    window: { scrollY: 0, scrollTo() {} },
  })
  return module.exports
}

function deferred() { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
const header = (id, revision = 1) => ({ id, revision, name: id, trackCount: 1 })
const page = id => ({ playlist: header(id), tracks: [{ id: 1, mixedEntryId: id + ':1' }], hasMore: true, nextOffset: 1 })

test('plugin bridge aliases the single Capacitor proxy and does not register it again', () => {
  const registrations = []
  const evaluate = (relative, requireDependency) => {
    const filename = path.join(root, relative), module = { exports: {} }
    const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText
    new Function('exports', 'require', output)(module.exports, requireDependency)
    return module.exports
  }
  const native = evaluate('platform/vutronPlugin.ts', name => {
    assert.equal(name, '@capacitor/core')
    return { registerPlugin: name => { registrations.push(name); return { registeredAs: name } } }
  })
  const bridge = evaluate('plugins/bridge.ts', name => {
    assert.equal(name, '../platform/vutronPlugin')
    return { vutronPlugin: native.vutronPlugin }
  })
  assert.deepEqual(registrations, ['VutronMusic'])
  assert.equal(bridge.musicPluginBridge, native.vutronPlugin)
})

test('mixed pages ignore late responses, send the current revision and retain loaded tracks on conflicts', async () => {
  const old = deferred(), requests = []
  const api = { getMixedPlaylistTracks: async request => {
    requests.push(plain(request))
    if (request.offset) throw new Error('MIXED_CONFLICT')
    return request.playlistId === 'old' ? old.promise : page('new')
  } }
  const store = load('stores/domains/mixedLibrary.ts', api).createMixedLibrary(async () => {})
  const first = store.openMixedPlaylist('old')
  await store.openMixedPlaylist('new')
  old.resolve(page('old')); await first
  assert.equal(store.selectedMixedPlaylist.value.id, 'new')
  await assert.rejects(store.loadMoreMixedTracks(), /MIXED_CONFLICT/)
  assert.equal(store.mixedTracks.value[0].mixedEntryId, 'new:1')
  assert.equal(store.mixedError.value, 'MIXED_CONFLICT')
  assert.equal(store.mixedTracksLoading.value, false)
  assert.equal(requests.at(-1).expectedRevision, 1)
})

test('unchanged mixed mutations avoid refreshes and playback keeps playlist/entry revision identity', async () => {
  let reads = 0, played
  const api = {
    getMixedPlaylistTracks: async () => { reads++; return page('mixed:one') },
    manageMixedPlaylist: async () => ({ changed: false, playlist: header('mixed:one') }),
    playMixedPlaylist: async request => { played = plain(request) }
  }
  const store = load('stores/domains/mixedLibrary.ts', api).createMixedLibrary(async () => {})
  await store.openMixedPlaylist('mixed:one')
  await store.manageMixedPlaylist({ action: 'edit', playlistId: 'mixed:one', expectedRevision: 1, name: 'mixed:one' })
  assert.equal(reads, 1)
  await store.playMixedEntry('mixed:one:1', 3500)
  assert.deepEqual(played, { playlistId: 'mixed:one', expectedRevision: 1, entryId: 'mixed:one:1', position: 3500 })
})

test('radio accounts fence pending reads and playback sends the complete mainSong track', async () => {
  const profile = vue.ref({ userId: 1 }), online = vue.ref(true), pending = deferred()
  let played
  const api = { getNeteaseRadios: async () => pending.promise, play: async request => { played = plain(request) } }
  const store = load('stores/domains/neteaseRadio.ts', api).createNeteaseRadio(profile, online, async () => {})
  const reading = store.loadNeteaseRadios()
  profile.value = { userId: 2 }
  pending.resolve({ userId: 1, radios: [{ id: 7 }], nextOffset: 1, total: 1, hasMore: false })
  await reading
  assert.equal(store.radios.value.length, 0)
  assert.equal(store.radiosLoading.value, false)
  const program = { id: 42, canAttemptPlayback: true, track: { id: 99, name: 'Episode', radioProgramId: 42, radioId: 7 } }
  store.radioPrograms.value = [program]
  await store.playNeteaseProgram(program)
  assert.equal(played.track.id, 99)
  assert.equal(played.queue[0].radioProgramId, 42)
  online.value = false
  await assert.rejects(store.playNeteaseProgram(program), /RADIO_OFFLINE/)
})

test('a committed radio subscription with failed refresh is not replayed as a failed mutation', async () => {
  let writes = 0
  const api = {
    setNeteaseRadioSubscription: async () => { writes++; return { userId: 1, radioId: 7, committed: true, refreshFailed: true } },
    getNeteaseRadios: async () => { throw new Error('offline') }
  }
  const store = load('stores/domains/neteaseRadio.ts', api).createNeteaseRadio(vue.ref({ userId: 1 }), vue.ref(true), async () => {})
  const result = await store.setNeteaseRadioSubscription(7, true)
  assert.equal(result.committed, true)
  assert.equal(writes, 1)
  assert.equal(store.radioRefreshRequired.value, true)
  assert.equal(store.radioMutationBusy.value, false)
})

test('Bilibili depends on its own source/account, drops old-account favourites and honors manual offline', async () => {
  const pending = deferred(), manual = vue.ref(false), connected = vue.ref(true)
  let scope = 'account-1', calls = 0
  const api = {
    listMusicPlugins: async () => ({ plugins: [{ id: 'bilibili', enabled: true, accountScope: scope }] }),
    callMusicPlugin: async request => {
      calls++
      if (request.method === 'getAccount') return { code: 200, loggedIn: true, user: { userId: scope } }
      assert.equal(request.method, 'userPlaylist')
      return pending.promise
    }
  }
  const store = load('stores/domains/bilibiliLibrary.ts', {}, api).createBilibiliLibrary(manual, connected, async () => {}, async () => true)
  assert.equal(calls, 0)
  await store.refreshBilibiliSession()
  assert.equal(store.bilibiliLoggedIn.value, true)
  const reading = store.loadBilibiliFavorites()
  scope = 'account-2'
  await store.refreshBilibiliSession()
  pending.resolve({ code: 200, playlists: [{ id: 'private-old-account' }] })
  await reading
  assert.equal(store.bilibiliFavorites.value.length, 0)
  assert.equal(store.bilibiliProfile.value.userId, 'account-2')
  manual.value = true
  const previous = calls
  await assert.rejects(store.loadBilibiliFavorites(), /BILIBILI_OFFLINE/)
  assert.equal(calls, previous)
})

test('Bilibili covers recover once, custom art survives and playback gets only its own next cursor', async () => {
  const plugin = { id: 'bilibili', enabled: true, accountScope: 'own' }
  const song = id => ({ id, pluginId: 'bilibili', name: id, picUrl: 'picture-' + id, sourceContext: {} })
  const folders = [{ id: '11', name: 'Own', trackCount: 40, picUrl: 'broken' },
    { id: '12', name: 'Custom', trackCount: 2, picUrl: 'private', customCover: true },
    { id: '13', name: 'Missing', trackCount: 1, picUrl: '' }]
  const plays = [], reads = []
  const bridge = {
    listMusicPlugins: async () => ({ plugins: [plugin] }),
    playMusicPlugin: async value => { plays.push(plain(value)) },
    callMusicPlugin: async ({ method, params }) => {
      if (method === 'getAccount') return { code: 200, loggedIn: true, user: { userId: 'own' } }
      if (method === 'userPlaylist') return { code: 200, playlists: folders }
      if (method === 'getPlaylistDetail') {
        const id = params.id || params.mediaId
        reads.push(id)
        return { code: 200, data: { ...folders.find(row => row.id === id), picUrl: id === '13' ? 'good' : 'broken',
          tracks: [song('first'), { ...song('unavailable'), playable: false }],
          sourceContext: { mediaId: id, pn: 2, hasMore: true } } }
      }
      assert.equal(method, 'getPlaylistTracks')
      return { code: 200, data: [song('first'), song('second'), song('second')], hasMore: false,
        sourceContext: { mediaId: '11', pn: 3, hasMore: false } }
    },
  }
  const scope = vue.effectScope()
  const store = scope.run(() => load('stores/domains/bilibiliLibrary.ts', {}, bridge).createBilibiliLibrary(vue.ref(false), vue.ref(true), async () => {}, async () => true))
  try {
    await store.refreshBilibiliSession()
    await store.loadBilibiliFavorites()
    store.requestBilibiliCover('11', true, 'broken')
    store.requestBilibiliCover('12', true, 'private')
    store.requestBilibiliCover('13', true)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(plain(store.bilibiliFavorites.value.map(row => row.picUrl)), ['picture-first', 'private', 'good'])
    store.requestBilibiliCover('11', true, 'picture-first')
    assert.deepEqual(reads, ['11', '13'])
    await store.openBilibiliFavorite('11')
    await store.playBilibiliTrack(store.bilibiliTracks.value[0])
    assert.equal(plays[0].queue.length, 1)
    assert.deepEqual(plays[0].favoriteCursor, { mediaId: '11', pn: 2, hasMore: true })
    await store.playBilibiliTrack(song('part'), [song('part')])
    assert.equal(plays[1].favoriteCursor, undefined)
    await store.loadMoreBilibiliTracks()
    assert.deepEqual(plain(store.bilibiliTracks.value.map(row => row.id)), ['first', 'unavailable', 'second'])
    assert.equal(store.bilibiliHasMore.value, false)
  } finally { scope.stop() }
})

test('Bilibili retries interrupted covers and never advances on a different folder or a repeated cursor', async () => {
  const scope = vue.effectScope()
  const connected = vue.ref(true)
  const plugin = { id: 'bilibili', enabled: true, accountScope: 'own' }
  const item = { id: '17', name: 'Own', trackCount: 80 }
  const song = id => ({ id, name: id, pluginId: 'bilibili' })
  let cancel, covers = 0, pages = 0
  const bridge = {
    listMusicPlugins: async () => ({ plugins: [plugin] }),
    callMusicPlugin: async ({ method, params }) => {
      if (method === 'getAccount') return { code: 200, loggedIn: true, user: { userId: 'own' } }
      if (method === 'userPlaylist') return { code: 200, playlists: [item] }
      if (method === 'getPlaylistDetail') {
        if (++covers === 1) return new Promise(resolve => { cancel = resolve })
        return { code: 200, data: { ...item, picUrl: 'recovered', tracks: [song('first')],
          sourceContext: { mediaId: '17', pn: 2, hasMore: true } } }
      }
      assert.equal(method, 'getPlaylistTracks')
      pages++
      assert.equal(params.pn, pages <= 3 ? 2 : 3)
      if (pages === 1) return { code: 200, data: [song('wrong')], hasMore: true, sourceContext: { mediaId: '18', pn: 3 } }
      if (pages === 2) return { code: 200, data: [], hasMore: true, sourceContext: { mediaId: '17', pn: 2 } }
      if (pages === 3) return { code: 200, data: [song('first')], hasMore: true, sourceContext: { mediaId: '17', pn: 3 } }
      return { code: 200, data: [song('last')], hasMore: false, sourceContext: { mediaId: '17', pn: 4 } }
    },
  }
  const store = scope.run(() => load('stores/domains/bilibiliLibrary.ts', {}, bridge).createBilibiliLibrary(vue.ref(false), connected, async () => {}, async () => true))
  try {
    await store.refreshBilibiliSession()
    await store.loadBilibiliFavorites()
    store.requestBilibiliCover('17', true)
    await new Promise(resolve => setImmediate(resolve))
    connected.value = false
    connected.value = true
    store.requestBilibiliCover('17', true)
    cancel({ code: 200, data: { ...item, picUrl: 'expired' } })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(store.bilibiliFavorites.value[0].picUrl, 'recovered')
    assert.equal(covers, 2)
    await store.openBilibiliFavorite('17')
    for (let i = 0; i < 2; i++) {
      await assert.rejects(store.loadMoreBilibiliTracks(), /BILIBILI_INVALID_RESPONSE/)
      assert.equal(store.bilibiliHasMore.value, true)
      assert.equal(store.bilibiliTracks.value.length, 1)
    }
    await store.loadMoreBilibiliTracks()
    assert.equal(pages, 4)
    assert.deepEqual(plain(store.bilibiliTracks.value.map(row => row.id)), ['first', 'last'])
    assert.equal(store.bilibiliHasMore.value, false)
  } finally { scope.stop() }
})

test('local cover edits synchronize Bilibili, generic detail, history and unmounted snapshots without stale reads undoing them', async () => {
  const modules = new Map(), pending = deferred(), offline = vue.ref(false)
  const plugin = { id: 'bilibili', name: 'Bilibili', type: 'library', enabled: true, accountScope: 'account-a', methods: ['userPlaylist', 'getPlaylistDetail', 'getPlaylistTracks'] }
  const folder = () => ({ id: '11', name: 'Folder', pluginId: 'bilibili', picUrl: 'automatic', automaticPicUrl: 'automatic', coverAccountScope: 'account-a', sourceContext: { mediaId: '11' } })
  let delayed = false, writes = 0, calls = 0
  const bridge = {
    listMusicPlugins: async () => ({ plugins: [plugin] }),
    callMusicPlugin: async ({ method }) => {
      calls++
      if (method === 'getAccount') return { code: 200, loggedIn: false, user: null }
      if (method === 'userPlaylist') return { code: 200, playlists: [folder()], hasMore: false }
      if (delayed) return pending.promise
      return { code: 200, data: { ...folder(), tracks: [{ id: 'song', name: 'Song', sourceContext: {} }], trackCount: 1 } }
    },
    setMusicPluginPlaylistCover: async ({ cover }) => { writes++; return { changed: true, cover, customCover: Boolean(cover) } }
  }
  const factory = load('plugins/usePluginLibrary.ts', {}, bridge, modules).usePluginLibrary
  const scope = vue.effectScope(), api = scope.run(() => factory(vue.ref('bilibili'), vue.ref(false), bridge))
  const biliScope = vue.effectScope(), bili = biliScope.run(() => load('stores/domains/bilibiliLibrary.ts', {}, bridge, modules).createBilibiliLibrary(offline, vue.ref(true), async () => {}, async () => true))
  await api.initialize(true); await api.open(api.rows.value[0], 'playlists')
  await bili.refreshBilibiliSession(); await bili.loadBilibiliFavorites(); await bili.openBilibiliFavorite(bili.bilibiliFavorites.value[0])
  delayed = true
  const oldRead = api.open(api.detail.value, 'playlists'), readsBefore = calls
  offline.value = true
  await bili.setBilibiliFavoriteCover(bili.selectedBilibiliFavorite.value, 'data:image/jpeg;base64,fixture')
  assert.equal(calls, readsBefore, 'A local edit does not fetch remote playlists')
  assert.equal(api.detail.value.picUrl, 'data:image/jpeg;base64,fixture')
  assert.equal(api.history.value[0].rows[0].picUrl, api.detail.value.picUrl)
  assert.equal(bili.bilibiliFavorites.value[0].picUrl, api.detail.value.picUrl)
  assert.equal(bili.bilibiliTracks.value[0].id, 'song')
  pending.resolve({ code: 200, data: { ...folder(), tracks: [] } }); await oldRead
  assert.equal(api.detail.value.customCover, true)
  scope.stop()
  await bili.setBilibiliFavoriteCover(bili.selectedBilibiliFavorite.value, '')
  const restoredScope = vue.effectScope(), restored = restoredScope.run(() => factory(vue.ref('bilibili'), vue.ref(false), bridge))
  await restored.initialize(true)
  assert.equal(restored.restored.value, true)
  assert.equal(restored.detail.value.picUrl, 'automatic')
  assert.equal(restored.detail.value.customCover, false)
  restored.back()
  assert.equal(restored.rows.value[0].picUrl, 'automatic')
  assert.equal(writes, 2)
  const afterRestore = calls
  load('plugins/protocol.ts', {}, bridge, modules).publishPlaylistCovers([
    { pluginId: 'bilibili', accountScope: 'account-a', playlistId: '11', cover: 'restored-cover' },
    { pluginId: 'bilibili', accountScope: 'another-account', playlistId: '11', cover: 'private-other-account' }
  ])
  assert.equal(restored.rows.value[0].picUrl, 'restored-cover')
  assert.equal(bili.selectedBilibiliFavorite.value.picUrl, 'restored-cover')
  assert.equal(calls, afterRestore, 'Restored covers update matching account pages without remote reads')
  restoredScope.stop(); biliScope.stop()
})

test('failed cover writes preserve the visible cover and late old-account writes cannot repaint a new account', async () => {
  const pending = deferred(), plugin = { id: 'example', enabled: true, type: 'library', name: 'Example', accountScope: 'old', methods: ['userPlaylist'] }
  let fail = true, writes = 0
  const bridge = {
    listMusicPlugins: async () => ({ plugins: [{ ...plugin }] }),
    callMusicPlugin: async () => ({ code: 200, playlists: [{ id: 'same', name: 'Folder', picUrl: plugin.accountScope, coverAccountScope: plugin.accountScope, sourceContext: {} }] }),
    setMusicPluginPlaylistCover: async () => { writes++; if (fail) throw new Error('COVER_WRITE_FAILED'); return pending.promise }
  }
  const scope = vue.effectScope(), api = scope.run(() => load('plugins/usePluginLibrary.ts', {}, bridge).usePluginLibrary(vue.ref('example'), vue.ref(false), bridge))
  await api.initialize()
  const oldItem = api.rows.value[0]
  await assert.rejects(api.setPlaylistCover(oldItem, 'manual'), /COVER_WRITE_FAILED/)
  assert.equal(api.rows.value[0].picUrl, 'old'); assert.equal(api.busy.value, false)
  fail = false
  const writing = api.setPlaylistCover(oldItem, 'manual')
  plugin.accountScope = 'new'; await api.initialize()
  pending.resolve({ changed: true, cover: 'manual', customCover: true }); await writing
  assert.equal(api.rows.value[0].picUrl, 'new')
  await assert.rejects(api.setPlaylistCover(oldItem, 'manual'), /PLUGIN_ACCOUNT_CHANGED/)
  assert.equal(writes, 2); scope.stop()
})

test('an empty playlist detail reuses its already-requested track page artwork and preserves paging context', async () => {
  const methods = [], folder = { id: '1', name: 'Folder', picUrl: '', automaticPicUrl: '', sourceContext: { folder: true } }
  const bridge = {
    listMusicPlugins: async () => ({ plugins: [{ id: 'source', enabled: true, type: 'library', name: 'Source', accountScope: 'a', methods: ['userPlaylist', 'getPlaylistTracks'] }] }),
    callMusicPlugin: async ({ method }) => {
      methods.push(method)
      if (method === 'userPlaylist') return { code: 200, playlists: [folder] }
      if (method === 'getPlaylistDetail') return { code: 200, data: { ...folder, tracks: [], trackCount: 2, sourceContext: { cursor: 1 } } }
      return { code: 200, data: [{ id: 1, name: 'No image', picUrl: 'http://localhost:41830/local-asset/default-cover?v=1', sourceContext: {} },
        { id: 2, name: 'Song', picUrl: 'vutron://track', sourceContext: { image: 2 } }], sourceContext: { cursor: 2 }, hasMore: true }
    }
  }
  const scope = vue.effectScope(), api = scope.run(() => load('plugins/usePluginLibrary.ts', {}, bridge).usePluginLibrary(vue.ref('source'), vue.ref(false), bridge))
  await api.initialize(); await api.open(api.rows.value[0], 'playlists')
  assert.deepEqual(methods, ['userPlaylist', 'getPlaylistDetail', 'getPlaylistTracks'])
  assert.equal(api.detail.value.picUrl, 'vutron://track')
  assert.equal(api.detail.value.coverSourceContext.image, 2)
  assert.equal(api.context.value.cursor, 2)
  assert.equal(api.history.value[0].rows[0].picUrl, 'vutron://track')
  assert.equal(api.history.value[0].rows[0].sourceContext.folder, true)
  scope.stop()
})

test('a committed mixed cover remains in directory and detail when the follow-up reload fails', async () => {
  let reads = 0, request
  const initial = { ...header('mixed:one'), coverUrl: 'automatic' }
  const api = {
    getMixedPlaylistTracks: async () => { if (reads++) throw new Error('refresh unavailable'); return { playlist: initial, tracks: [{ id: 1 }], hasMore: false } },
    manageMixedPlaylist: async options => { request = plain(options); return { changed: true, playlist: { ...initial, revision: 2, coverUrl: 'manual', customCover: true } } }
  }
  const store = load('stores/domains/mixedLibrary.ts', api).createMixedLibrary(async () => {})
  await store.openMixedPlaylist(initial.id)
  const result = await store.setMixedPlaylistCover(store.selectedMixedPlaylist.value, 'manual')
  assert.equal(result.changed, true)
  assert.deepEqual(request, { action: 'edit', playlistId: initial.id, expectedRevision: 1, cover: 'manual' })
  assert.equal(store.selectedMixedPlaylist.value.coverUrl, 'manual')
  assert.equal(store.mixedPlaylists.value[0].coverUrl, 'manual')
  assert.equal(store.mixedError.value, 'refresh unavailable')
  assert.equal(store.mixedMutationBusy.value, false)
})

test('a committed remote deletion remains successful when cover cleanup and follow-up refresh fail', async () => {
  let deleted = false, writes = 0
  const bridge = {
    listMusicPlugins: async () => ({ plugins: [{ id: 'source', enabled: true, type: 'library', name: 'Source', accountScope: 'a', methods: ['userPlaylist'] }] }),
    callMusicPlugin: async ({ method }) => {
      if (method === 'deletePlaylist') { writes++; deleted = true; return { code: 200, coverCleanupFailed: true } }
      if (deleted) throw new Error('refresh unavailable')
      return { code: 200, playlists: [{ id: '1', name: 'Folder', sourceContext: {} }] }
    }
  }
  const scope = vue.effectScope(), api = scope.run(() => load('plugins/usePluginLibrary.ts', {}, bridge).usePluginLibrary(vue.ref('source'), vue.ref(false), bridge))
  await api.initialize()
  assert.equal(await api.mutate('deletePlaylist', { id: '1' }), true)
  assert.equal(api.error.value, 'COVER_CLEANUP_FAILED')
  assert.equal(api.busy.value, false); assert.equal(writes, 1)
  scope.stop()
})
