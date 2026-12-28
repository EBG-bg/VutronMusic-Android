const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const ts = require('typescript')
const vue = require('vue')
const pinia = require('pinia')
const mobileI18n = require('./helpers/i18n.cjs').loadMobileI18n()

const appRoot = path.resolve(__dirname, '..')
const account = { userId: 123, nickname: '测试账号', avatarUrl: '' }
const localTrack = { id: 51, name: '本地歌曲', localUri: 'content://music/51', source: 'local' }
const cachedTrack = { id: 61, name: '离线歌曲', localUri: 'file:///cache/61.audio', source: 'cache', cached: true }
const cachedPlaylist = { id: 71, name: '离线歌单', trackCount: 1 }

function deferred() {
  let resolve, reject
  const promise = new Promise((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

function fixture({ nativeMode = false, preference = false, sessionProfile, connected = true, handlers = {} } = {}) {
  const calls = []
  const nativeState = { mode: nativeMode, manual: nativeMode, connected, account: sessionProfile }
  const listeners = new Map()
  const localStorageValues = new Map([['vutron.mobile.local-only', String(preference)]])
  const timers = new Map()
  let nextTimer = 0
  const count = name => calls.filter(call => call.name === name).length
  const argsFor = name => calls.filter(call => call.name === name).map(call => call.argument)
  const method = (name, fallback) => async argument => {
    calls.push({ name, argument: argument === undefined ? undefined : JSON.parse(JSON.stringify(argument)) })
    const result = await (handlers[name] || fallback)(argument, nativeState)
    if (name === 'loginWithCookie' || name === 'checkQrLogin' && result.loggedIn) {
      nativeState.account = result.profile
      nativeState.mode = false
    }
    return result
  }
  const native = {
    async addListener(name, callback) { listeners.set(name, callback); return { async remove() { listeners.delete(name) } } },
    getLocalOnly: method('getLocalOnly', () => {
      nativeState.mode = nativeState.manual || !nativeState.connected || !nativeState.account
      return { enabled: nativeState.mode, manual: nativeState.manual, connected: nativeState.connected }
    }),
    setLocalOnly: method('setLocalOnly', argument => { nativeState.mode = argument.enabled; nativeState.manual = argument.manual ?? argument.enabled; return { enabled: nativeState.mode, manual: nativeState.manual, connected: nativeState.connected } }),
    getSession: method('getSession', () => ({ loggedIn: Boolean(nativeState.account), profile: nativeState.account })),
    loginWithCookie: method('loginWithCookie', () => ({ profile: account })),
    createQrLogin: method('createQrLogin', () => ({ key: 'qr-test', url: 'https://example.invalid/qr', imageData: 'data:image/png;base64,test' })),
    checkQrLogin: method('checkQrLogin', () => ({ code: 801, loggedIn: false })),
    cancelQrLogin: method('cancelQrLogin', () => undefined),
    logout: method('logout', () => { nativeState.account = undefined }),
    restorePlayback: method('restorePlayback', () => undefined),
    play: method('play', () => undefined),
    getPlaybackState: method('getPlaybackState', () => ({ playing: false, trackId: 0, position: 0, duration: 0, error: '' })),
    getPlaybackQueue: method('getPlaybackQueue', () => ({ tracks: [], index: -1, upNext: [], mode: 0 })),
    getCachedPlaylists: method('getCachedPlaylists', () => ({ playlists: [cachedPlaylist] })),
    getCachedTracks: method('getCachedTracks', () => ({ tracks: [cachedTrack] })),
    getLocalMusicIndex: method('getLocalMusicIndex', () => ({ tracks: [localTrack], indexed: true, updatedAt: Date.now() })),
    scanLocalMusic: method('scanLocalMusic', () => ({ tracks: [localTrack] })),
    getLocalLibrary: method('getLocalLibrary', () => ({ folders: [{ id: 'folder:main', name: '本地目录', trackCount: 1 }], playlists: [] })),
    getCacheStatus: method('getCacheStatus', () => ({ capacityMb: 512, usedBytes: 1024, trackCount: 1, enabled: true, artworkCapacityMb: 96 })),
    getSourceSettings: method('getSourceSettings', () => ({ autoMatch: false })),
    getLyricOverlaySettings: method('getLyricOverlaySettings', () => ({ enabled: false, locked: true, fontSize: 26, permissionGranted: false })),
    getPlaylists: method('getPlaylists', () => {
      assert.equal(nativeState.mode, false, 'local mode cannot request online playlists')
      return { playlists: [{ id: 81, name: '网易云歌单' }] }
    }),
    getHomeData: method('getHomeData', () => {
      assert.equal(nativeState.mode, false, 'local mode cannot request online home data')
      return { banners: [], playlists: [], artists: [], albums: [], charts: [], dailyTracks: [] }
    }),
    search: method('search', () => { throw new Error('Unexpected online search') }),
    cancelLibraryRead: method('cancelLibraryRead', () => ({ cancelled: true })),
    getEntityTracks: method('getEntityTracks', () => { throw new Error('Unexpected online entity') })
  }
  for (const name of ['getSleepTimer', 'setSleepTimer', 'clearSleepTimer', 'retryConnectivity',
    'setTrackVolume', 'setPlaylistVolume', 'setLyricOffset', 'setCacheCapacity',
    'appendToPlaybackQueue', 'addToPlayNext', 'removeQueueTrack', 'undoPlaybackQueue', 'playQueueIndex', 'queueMusicPlugin',
    'playMixedPlaylist', 'playMusicPlugin']) {
    if (handlers[name]) native[name] = method(name, handlers[name])
  }
  const modules = new Map()
  const motionPreference = vue.ref('full')
  const motionStub = { motionPreference, reducedMotion: vue.computed(() => motionPreference.value === 'reduced') }
  const globals = {
    Error, Date, console, setTimeout, clearTimeout,
    setInterval(callback, interval) { const id = ++nextTimer; timers.set(id, { callback, interval }); return id },
    clearInterval(id) { timers.delete(id) },
    window: { scrollY: 0, addEventListener() {}, removeEventListener() {} },
    document: { visibilityState: 'visible' },
    localStorage: {
      getItem: key => localStorageValues.get(key) ?? null,
      setItem: (key, value) => localStorageValues.set(key, value)
    }
  }

  function load(filename) {
    if (filename === path.join(appRoot, 'src/platform/i18n.ts')) return mobileI18n
    if (filename === path.join(appRoot, 'src/platform/vutronPlugin.ts')) return { vutronPlugin: native }
    if (filename === path.join(appRoot, 'src/plugins/bridge.ts')) return { musicPluginBridge: {
      listMusicPlugins: method('listMusicPlugins', () => ({ plugins: [] })),
      playMusicPlugin: native.playMusicPlugin,
      callMusicPlugin: method('callMusicPlugin', () => { throw new Error('Unexpected plugin execution') })
    } }
    if (filename === path.join(appRoot, 'src/platform/motion.ts')) return motionStub
    if (modules.has(filename)) return modules.get(filename).exports
    const module = { exports: {} }
    modules.set(filename, module)
    const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true }
    }).outputText
    const requireModule = name => {
      if (name === 'vue') return vue
      if (name === 'pinia') return pinia
      if (name === '@vutronmusic/core/lyrics') return load(path.resolve(appRoot, '../../packages/core/src/lyrics.ts'))
      if (name.startsWith('.')) return load(path.resolve(path.dirname(filename), name + '.ts'))
      throw new Error('Unexpected dependency: ' + name)
    }
    new vm.Script(output, { filename }).runInNewContext({ ...globals, module, exports: module.exports, require: requireModule })
    return module.exports
  }

  const instance = pinia.createPinia()
  pinia.setActivePinia(instance)
  const store = load(path.join(appRoot, 'src/stores/androidShell.ts')).useAndroidShellStore(instance)
  return {
    store, count, argsFor, nativeState, timers, localStorageValues, listeners,
    undo: () => load(path.join(appRoot, 'src/platform/undo.ts')).performUndo(),
    publishCover: change => load(path.join(appRoot, 'src/plugins/protocol.ts')).publishPlaylistCover(change),
    publishCovers: changes => load(path.join(appRoot, 'src/plugins/protocol.ts')).publishPlaylistCovers(changes),
    async emitNetwork() { await listeners.get('musicNetworkChanged')?.({}) },
    pageRefresh: libraryMode => load(path.join(appRoot, 'src/composables/pageRefresh.ts')).usePageRefresh(store, libraryMode),
    libraryPresentation: load(path.join(appRoot, 'src/composables/libraryPresentation.ts')),
    dispose() { store.disposeNetworkMonitoring(); store.stopPlaybackPolling(); store.$dispose() }
  }
}

function assertLocalData(store) {
  assert.equal(store.localTracks[0].id, localTrack.id)
  assert.equal(store.cachedTracks[0].id, cachedTrack.id)
  assert.equal(store.cachedPlaylists[0].id, cachedPlaylist.id)
  assert.equal(store.cacheCapacityMb, 512)
  assert.equal(store.overlaySettings.fontSize, 26)
  assert.equal(store.autoMatchSources, false)
}

test('batch queue actions check playlist membership once and keep URI, order and owner boundaries', async () => {
  let reads = 0
  const songs = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1, name: 'Track ' + i, artists: ['Artist'] }))
  const snapshot = () => ({ queueToken: 'batch', tracks: [], upNext: [], index: -1, mode: 0 })
  const f = fixture({ sessionProfile: account, handlers: { addToPlayNext: snapshot, appendToPlaybackQueue: snapshot } })
  try {
    f.store.activeTab = 'playlist'
    f.store.selectedPlaylist = { id: 42, name: 'Original playlist', cacheOwnerId: 123 }
    f.store.tracks = songs.map(song => ({ ...song, get id() { reads++; return song.id } }))
    const other = { ...songs[0], localUri: 'content://other/1', playlistVolumeKey: 'local:folder' }
    const batch = [...songs].reverse().concat(other)
    for (const [action, method] of [['append', 'appendToPlaybackQueue'], ['next', 'addToPlayNext']]) {
      reads = 0
      assert.equal(await f.store.queueTracks(batch, action), true)
      const queued = f.argsFor(method).at(-1).tracks
      assert.equal(queued.length, 1001)
      assert.equal(queued[0].id, 1000)
      assert.equal(queued[999].id, 1)
      assert.equal(queued[999].playlistVolumeKey, 'netease:42')
      assert.equal(queued[999].playlistOrderScope, 'netease:123')
      assert.equal(queued[999].playlistOrderKey, '123:42')
      assert.equal(queued[1000].playlistVolumeKey, 'local:folder')
      assert.equal(queued[1000].playlistOrderKey, undefined)
      assert.ok(reads <= 1000, 'Playlist id reads: ' + reads)
    }
  } finally { f.dispose() }
})

test('startup restores a queue summary and only the open panel asks for the five thousand rows', async () => {
  const songs = Array.from({length:5000}, (_, i) => ({id:i+1, name:'Track ' + i, artists:['Artist']}))
  const state = { trackId: 3018, track: songs[3017], queueToken: 'restored', queueIndex: 3017,
    queueCount: songs.length, upNextCount: 0, mode: 2, position: 1000, playing: true }
  const result = { queueToken:'restored', tracks:songs, index:3017, upNext:[], mode:2 }
  let pending
  const f = fixture({sessionProfile: account, handlers:{
    getPlaybackState: () => ({...state}),
    getPlaybackQueue: () => pending ? pending.promise : result
  }})
  try {
    await f.store.restore()
    f.store.stopPlaybackPolling()
    assert.equal(f.store.playback.trackId, 3018)
    assert.equal(f.store.playback.queueCount, 5000)
    assert.equal(f.count('getPlaybackQueue'), 0)
    pending = deferred()
    const opening = f.store.showPlaybackQueue()
    assert.equal(f.store.queueLoading, true)
    state.position += 2000
    await f.store.refreshPlaybackState()
    assert.equal(f.count('getPlaybackQueue'), 1)
    assert.equal(f.argsFor('getPlaybackQueue')[0].resolveArtwork, false)
    pending.resolve(result)
    await opening
    assert.equal(f.store.queueLoading, false)
    assert.equal(f.store.playbackQueue.tracks.length, 5000)
    assert.equal(f.store.playbackQueue.index, 3017)
    assert.equal(f.store.playback.position, 3000)
    assert.equal(f.store.playbackQueue.tracks.filter(row => vue.isReactive(row)).length, 0)
    let changedMode
    const stop = vue.watch(() => f.store.playbackQueue.mode, mode => { changedMode = mode }, {flush:'sync'})
    f.store.playbackQueue.mode = 1
    stop()
    assert.equal(changedMode, 1, 'The queue header still observes a mode change')
  } finally { f.dispose() }
})

test('switching playback sources drops stale rows and ignores a late response after closing the queue', async () => {
  let token = 'old', waiting
  const snapshot = () => ({ queueToken: token, tracks: [token === 'old' ? localTrack : cachedTrack], upNext: [], index: 0, mode: 0 })
  const f = fixture({ handlers: {
    getPlaybackState: () => ({ trackId: snapshot().tracks[0].id, track: snapshot().tracks[0], queueToken: token,
      queueIndex: 0, queueCount: 1, upNextCount: 0, mode: 0 }),
    getPlaybackQueue: () => waiting ? waiting.promise : snapshot()
  } })
  try {
    await f.store.restore()
    f.store.stopPlaybackPolling()
    await f.store.showPlaybackQueue()
    assert.equal(f.store.playbackQueue.tracks[0].id, localTrack.id)
    const old = snapshot()
    waiting = deferred()
    const late = f.store.showPlaybackQueue()
    f.store.queueOpen = false
    token = 'new'
    await f.store.refreshPlaybackState()
    assert.equal(f.store.playbackQueue.tracks.length, 0, 'Old songs should not be actionable while the new list is loading')
    assert.equal(f.store.queueLoading, false)
    assert.equal(f.count('getPlaybackQueue'), 2, 'No full list is needed while closed')
    waiting.resolve(old)
    await late
    assert.equal(f.store.playbackQueue.tracks.length, 0)
    waiting = deferred()
    const opening = f.store.showPlaybackQueue()
    assert.equal(f.store.queueLoading, true)
    assert.equal(f.store.playbackQueue.index, -1)
    waiting.resolve(snapshot())
    await opening
    assert.equal(f.store.playbackQueue.tracks[0].id, cachedTrack.id)
    assert.equal(f.store.queueLoading, false)
  } finally { f.dispose() }
})

test('radio, mixed and plugin playback only request the full queue while the panel is open', async () => {
  let token = 'restored'
  const f = fixture({ sessionProfile: account, handlers: {
    getPlaybackState: () => ({ trackId: cachedTrack.id, track: cachedTrack, queueToken: token,
      queueIndex: 0, queueCount: 1, upNextCount: 0, mode: 0 }),
    getPlaybackQueue: () => ({ queueToken: token, tracks: [cachedTrack], upNext: [], index: 0, mode: 0 }),
    play: () => { token = 'radio' },
    playMixedPlaylist: () => { token = 'mixed' },
    playMusicPlugin: () => { token = 'plugin' }
  } })
  try {
    await f.store.restore()
    f.store.stopPlaybackPolling()
    const program = { id: 22, canAttemptPlayback: true, track: { ...cachedTrack, radioProgramId: 22 } }
    await f.store.playNeteaseProgram(program)
    assert.equal(f.store.playback.queueToken, 'radio')
    f.store.selectedMixedPlaylist = { id: 'solo', revision: 1 }
    await f.store.playMixedEntry('entry')
    assert.equal(f.store.playback.queueToken, 'mixed')
    f.store.bilibiliPlugin = { id: 'bilibili', accountScope: 'bili-a', enabled: true }
    await f.store.playBilibiliTrack({ id: 'track', name: 'Song', pluginId: 'bilibili', playable: true })
    assert.equal(f.store.playback.queueToken, 'plugin')
    assert.equal(f.count('getPlaybackQueue'), 0)
    await f.store.showPlaybackQueue()
    assert.equal(f.count('getPlaybackQueue'), 1)
    await f.store.playNeteaseProgram(program)
    assert.equal(f.store.playbackQueue.queueToken, 'radio')
    assert.equal(f.count('getPlaybackQueue'), 2, 'Switching while open reads the new queue exactly once')
  } finally { f.dispose() }
})

test('legacy restore still loads the queue when the host has no queue counts', async () => {
  const f = fixture({ handlers: {
    getPlaybackQueue: () => ({ tracks:[localTrack], upNext:[], index:0, mode:0 })
  } })
  try {
    await f.store.restore()
    assert.equal(f.count('getPlaybackQueue'), 1)
    assert.equal(f.store.playbackQueue.tracks[0].id, localTrack.id)
  } finally { f.dispose() }
})

test('an open queue reuses only the matching response of the current edit', async () => {
  let token = 'queue-1', tracks = [cachedTrack, localTrack], upNext = [], removed
  const snapshot = () => ({ queueToken: token, tracks: tracks.slice(), upNext: upNext.slice(), index: 0, mode: 0 })
  const f = fixture({ sessionProfile: account, handlers: {
    getPlaybackState: () => ({ trackId: tracks[0].id, track: tracks[0], queueToken: token,
      queueIndex: 0, queueCount: tracks.length, upNextCount: upNext.length, mode: 0 }),
    getPlaybackQueue: snapshot,
    appendToPlaybackQueue: ({ track }) => { tracks.push(track); return snapshot() },
    addToPlayNext: ({ track }) => { upNext.push(track); return snapshot() },
    removeQueueTrack: ({ index }) => { removed = tracks.splice(index, 1)[0]; return { ...snapshot(), undoToken: 'undo' } },
    undoPlaybackQueue: ({ undoToken }) => { assert.equal(undoToken, 'undo'); tracks.splice(1, 0, removed); return snapshot() }
  } })
  try {
    await f.store.restore()
    await f.store.showPlaybackQueue()
    const initial = f.count('getPlaybackQueue')
    await f.store.appendTrackToQueue({ ...cachedTrack, id: 62 })
    await f.store.queueTrackNext({ ...cachedTrack, id: 63 })
    await f.store.removeQueueTrack(1)
    assert.equal(f.store.playbackQueue.tracks.length, 2)
    assert.equal(await f.undo(), true)
    assert.equal(f.store.playbackQueue.tracks[1].id, 51)
    assert.equal(f.store.playbackQueue.upNext[0].id, 63)
    await f.store.refreshPlaybackState()
    assert.equal(f.count('getPlaybackQueue'), initial)
    token = 'queue-2'
    tracks[1] = { ...localTrack, id: 52 }
    await f.store.refreshPlaybackState()
    assert.equal(f.count('getPlaybackQueue'), initial + 1)
    assert.equal(f.store.playbackQueue.tracks[1].id, 52)
    assert.equal(f.store.error, '')
  } finally { f.dispose() }
})

test('missing or inconsistent queue identity always reloads even for a same-length replacement', async () => {
  let tracks = [cachedTrack], change
  const snapshot = () => ({ queueToken: 'now', tracks: tracks.slice(), upNext: [], index: 0, mode: 0 })
  const f = fixture({ sessionProfile: account, handlers: {
    getPlaybackState: () => ({ trackId: cachedTrack.id, track: cachedTrack, queueToken: 'now',
      queueIndex: 0, queueCount: tracks.length, upNextCount: 0, mode: 0 }),
    getPlaybackQueue: snapshot,
    appendToPlaybackQueue: ({ track }) => { tracks.push(track); return change(snapshot()) }
  } })
  try {
    await f.store.restore()
    await f.store.showPlaybackQueue()
    for (change of [q => ({ ...q, queueToken: undefined }), q => ({ ...q, queueToken: '' }),
      q => ({ ...q, queueToken: 'old', tracks: q.tracks.map((t, i) => i ? localTrack : t) }),
      q => ({ ...q, index: 1 }), q => ({ ...q, mode: 1 }), q => ({ ...q, tracks: q.tracks.slice(1) }),
      q => ({ ...q, upNext: [localTrack] }), q => ({ ...q, tracks: q.tracks.map(t => ({ ...t, localUri: 'file:///other' })) })]) {
      const initial = f.count('getPlaybackQueue')
      await f.store.appendTrackToQueue({ ...cachedTrack, id: 62 })
      assert.equal(f.count('getPlaybackQueue'), initial + 1)
      assert.equal(f.store.playbackQueue.tracks.at(-1).id, 62)
      await f.store.refreshPlaybackState()
      assert.equal(f.count('getPlaybackQueue'), initial + 1)
    }
  } finally { f.dispose() }
})

test('overlapping queue reads cannot overwrite a newer edit or a concurrent skip', async () => {
  let tracks = [cachedTrack, localTrack], index = 0, delayRead, delayEdit
  const snapshot = () => ({ queueToken: 'queue', tracks: tracks.slice(), upNext: [], index, mode: 0 })
  const f = fixture({ sessionProfile: account, handlers: {
    getPlaybackState: () => ({ trackId: tracks[index].id, track: tracks[index], queueToken: 'queue',
      queueIndex: index, queueCount: tracks.length, upNextCount: 0, mode: 0 }),
    getPlaybackQueue: () => delayRead ? delayRead.promise : snapshot(),
    appendToPlaybackQueue: ({ track }) => { tracks.push(track); return delayEdit ? delayEdit.promise : snapshot() }
  } })
  try {
    await f.store.restore()
    await f.store.showPlaybackQueue()
    const old = snapshot()
    delayRead = deferred()
    const first = f.store.loadPlaybackQueue()
    await f.store.appendTrackToQueue({ ...cachedTrack, id: 63 })
    delayRead.resolve(old)
    await first
    delayRead = undefined
    assert.equal(f.store.playbackQueue.tracks.length, 3)
    delayEdit = deferred()
    const second = f.store.appendTrackToQueue({ ...cachedTrack, id: 64 })
    const late = snapshot()
    index = 1
    await f.store.refreshPlaybackState()
    assert.equal(f.store.playbackQueue.index, 1)
    delayEdit.resolve(late)
    await second
    assert.equal(f.store.playbackQueue.index, 1)
    assert.equal(f.store.playbackQueue.tracks.at(-1).id, 64)
    assert.equal(f.store.error, '')
  } finally { f.dispose() }
})

test('a closed queue still reconciles out-of-order full reads and late selection replies', async () => {
  let tracks = [cachedTrack, localTrack], index = 0, pendingRead, pendingEdit
  const pendingSelection = deferred()
  const snapshot = () => ({ queueToken: 'queue', tracks: tracks.slice(), upNext: [], index, mode: 0 })
  const f = fixture({ sessionProfile: account, handlers: {
    getPlaybackState: () => ({ trackId: tracks[index].id, track: tracks[index], queueToken: 'queue',
      queueIndex: index, queueCount: tracks.length, upNextCount: 0, mode: 0 }),
    getPlaybackQueue: () => pendingRead ? pendingRead.promise : snapshot(),
    playQueueIndex: ({ index: next }) => { index = next; return pendingSelection.promise },
    appendToPlaybackQueue: ({ track }) => { tracks.push(track); return pendingEdit ? pendingEdit.promise : snapshot() }
  } })
  try {
    await f.store.restore()
    pendingRead = deferred()
    const old = snapshot()
    const showing = f.store.showPlaybackQueue()
    f.store.queueOpen = false
    pendingEdit = deferred()
    const editing = f.store.appendTrackToQueue({ ...cachedTrack, id: 64 })
    pendingRead.resolve(old)
    await showing
    pendingRead = undefined
    pendingEdit.resolve(snapshot())
    await editing
    pendingEdit = undefined
    assert.equal(f.store.playbackQueue.tracks.at(-1).id, 64)
    const selection = f.store.playQueueIndex(1)
    const delayed = snapshot()
    await f.store.appendTrackToQueue({ ...cachedTrack, id: 65 })
    pendingSelection.resolve(delayed)
    await selection
    assert.equal(f.store.playbackQueue.index, 1)
    assert.equal(f.store.playbackQueue.tracks.at(-1).id, 65)
    assert.equal(f.store.queueOpen, false)
    assert.equal(f.store.error, '')
  } finally { f.dispose() }
})

test('a cancelled home refresh stays silent and a late reply cannot replace data after recovery', async () => {
  const pending = deferred()
  let reads = 0
  const fresh = { banners: [], playlists: [{ id: 83, name: 'New' }], artists: [], albums: [], charts: [], dailyTracks: [] }
  const f = fixture({ sessionProfile: account, handlers: { getHomeData: () => {
    if (++reads === 1) throw Object.assign(new Error('cancelled during network change'), { code: 'REQUEST_CANCELLED' })
    if (reads === 2) return pending.promise
    if (reads === 3) return fresh
    throw new Error('Home service unavailable')
  } } })
  try {
    await f.store.restore()
    assert.equal(f.store.error, '')
    assert.equal(f.store.homeLoading, false)
    const old = f.store.loadHomeData()
    assert.equal(f.store.homeLoading, true)
    f.nativeState.connected = false
    await f.emitNetwork()
    f.nativeState.connected = true
    await f.emitNetwork()
    await new Promise(setImmediate)
    assert.equal(reads, 3)
    assert.equal(f.store.homeData.playlists[0].id, 83)
    pending.resolve({ ...fresh, playlists: [{ id: 84, name: 'Old' }] })
    await old
    assert.equal(f.store.homeData.playlists[0].id, 83)
    await f.store.loadHomeData()
    assert.match(f.store.error, /Home service unavailable/)
    assert.equal(f.store.homeData.playlists[0].id, 83)
  } finally { f.dispose() }
})

test('local cover notifications refresh offline directory, current detail and back navigation without networking or stale results', async () => {
  const pending = deferred()
  let image = 'file:///automatic.jpg', reads = 0
  const snapshot = () => ({ id: -71, name: 'Plugin playlist', pluginId: 'bilibili', pluginAccountScope: 'scope-a', pluginCacheKey: 'cache-a', coverLocalUri: image, trackCount: 1 })
  const f = fixture({ nativeMode: true, handlers: {
    getCachedPlaylists: async () => ++reads === 2 ? pending.promise : { playlists: [snapshot()] }
  } })
  const change = { pluginId: 'bilibili', accountScope: 'scope-a', playlistId: '11', cover: 'data:image/jpeg;base64,fixture' }
  try {
    f.store.syncOfflinePlaylistSources([{ id: 'bilibili', enabled: true, accountScope: 'scope-a' }])
    await f.store.loadOfflinePlaylists()
    f.store.selectedPlaylist = f.store.cachedPlaylists[0]
    f.store.activeTab = 'playlist'; f.store.tracks = [cachedTrack]
    const old = snapshot(), staleRead = f.store.loadOfflinePlaylists()
    image = change.cover; f.publishCover(change)
    await new Promise(setImmediate)
    pending.resolve({ playlists: [old] }); await staleRead
    assert.equal(f.store.cachedPlaylists[0].coverLocalUri, image)
    assert.equal(f.store.selectedPlaylist.coverLocalUri, image)
    assert.equal(f.store.tracks[0].id, cachedTrack.id)
    f.store.navigateTo('settings')
    image = 'file:///automatic.jpg'; f.publishCover({ ...change, cover: '' })
    await new Promise(setImmediate)
    f.store.navigateBack()
    assert.equal(f.store.selectedPlaylist.coverLocalUri, image)
    assert.equal(f.store.tracks[0].id, cachedTrack.id)
    const beforeBatch = reads
    image = 'data:image/jpeg;base64,restored'
    f.publishCovers([{ ...change, cover: image }, { ...change, playlistId: '12', cover: 'second' }])
    await new Promise(setImmediate)
    assert.equal(reads, beforeBatch + 1, 'A backup batch rereads the local index once')
    assert.equal(f.store.selectedPlaylist.coverLocalUri, image)
    assert.equal(f.count('callMusicPlugin'), 0)
    assert.equal(f.count('getPlaylists'), 0)
  } finally { f.dispose() }
  const finished = reads
  f.publishCover(change); await new Promise(setImmediate)
  assert.equal(reads, finished, 'Disposing the store releases its cover subscription')
})

test('failed folder scans retain rows, show the folder warning, and respect the automatic retry window', async () => {
  const f = fixture({ nativeMode: true, handlers: {
    getLocalMusicIndex: async () => ({ tracks: [localTrack], indexed: true, updatedAt: 0, incomplete: true, retryAfter: Date.now() + 300000 }),
    scanLocalMusic: async () => ({ tracks: [localTrack], complete: false, warnings: [{ folderId: 'folder:main', message: '子目录读取失败，旧索引已保留' }] })
  } })
  try {
    await f.store.restore()
    assert.equal(f.count('scanLocalMusic'), 0)
    await f.store.loadLocalMusic(true)
    assert.equal(f.store.localTracks[0].id, localTrack.id)
    assert.match(f.store.error, /本地目录.*旧索引已保留/)
    await f.store.loadLocalMusic()
    assert.equal(f.count('scanLocalMusic'), 1)
  } finally { f.dispose() }
})

test('drafts cancel stale search results and do not record unsubmitted text', async () => {
  const pending = deferred()
  const f = fixture({ sessionProfile: account, handlers: { search: () => pending.promise } })
  try {
    await f.store.restore()
    const read = f.store.runSearch('tracks', 'Alpha')
    await Promise.resolve()
    f.store.updateSearchDraft('Beta')
    pending.resolve({ items: [{ id: 42, name: 'Alpha' }], count: 1, page: 1, nextPage: 2 })
    await read
    assert.equal(f.store.searchKeywords, 'Beta')
    assert.equal(f.store.submittedSearch.keywords, '')
    assert.equal(f.store.searchLoading, false)
    assert.equal(f.store.searchResults.length, 0)
    assert.equal(f.store.searchNextPage, 0)
    assert.equal(f.store.recentSearches.length, 0)
    assert.equal(f.count('search'), 1)
    const [request] = f.argsFor('search')
    assert.match(request.requestToken, /^search:/)
    assert.deepEqual(f.argsFor('cancelLibraryRead'), [{ requestToken: request.requestToken }])
  } finally { f.dispose() }
})

test('navigation cancels native search reads while a committed category reuses its own pending preview', async () => {
  const warm = deferred(), later = deferred()
  const f = fixture({ sessionProfile: account, handlers: {
    search: q => q.category === 'albums' ? warm.promise : q.category === 'artists' ? later.promise : { items: [], nextPage: 0, count: 0 },
  } })
  try {
    await f.store.restore()
    f.store.navigateTo('search')
    await f.store.runSearch('tracks', 'Piano')
    f.store.warmSearchCategory('albums')
    const selected = f.store.runSearch('albums', 'Piano', true, true)
    assert.equal(f.count('cancelLibraryRead'), 0)
    warm.resolve({ items: [{ id: 1, name: 'Album' }], nextPage: 0, count: 1 })
    await selected
    assert.equal(f.count('search'), 2)
    assert.equal(f.store.searchResults[0].name, 'Album')
    f.store.warmSearchCategory('artists')
    const last = f.argsFor('search').at(-1)
    f.store.navigateTo('library')
    assert.deepEqual(f.argsFor('cancelLibraryRead'), [{ requestToken: last.requestToken }])
    later.resolve({ items: [{ id: 2, name: 'Late artist' }], nextPage: 0, count: 1 })
    await new Promise(setImmediate)
    assert.equal(f.store.adjacentSearch, undefined)
    assert.equal(f.store.searchResults[0].name, 'Album')
    assert.equal(f.store.searchLoading, false)
  } finally { f.dispose() }
})

test('recent searches stay within the current account and session, capped and normalized', async () => {
  const f = fixture({ sessionProfile: account })
  try {
    await f.store.restore()
    for (let i = 0; i < 9; i++) f.store.rememberSearch('Song ' + i)
    f.store.rememberSearch('  Ｓong 2  ')
    assert.equal(f.store.recentSearches.join(','), 'Ｓong 2,Song 8,Song 7,Song 6,Song 5,Song 4,Song 3,Song 1')
    assert.equal(f.count('search'), 0)
    f.store.profile = { userId: 400, nickname: 'Another listener' }
    assert.equal(f.store.recentSearches.length, 0)
  } finally { f.dispose() }
})

test('pagination keeps the submitted query while an unsubmitted draft is edited', async () => {
  const f = fixture({ sessionProfile: account, handlers: {
    search: async q => ({ items: [{ id: q.page, name: q.keywords + q.page }], count: 5, page: q.page, nextPage: q.page + 1 })
  } })
  try {
    await f.store.restore()
    await f.store.runSearch('tracks', 'Alpha', true)
    f.store.searchKeywords = 'Beta'
    await f.store.loadMoreSearch()
    assert.deepEqual(f.argsFor('search').map(q => [q.keywords,q.page]), [['Alpha',1],['Alpha',2]])
    assert.equal(f.store.searchKeywords, 'Beta')
    assert.equal(f.store.searchResults.map(row => row.name).join(','), 'Alpha1,Alpha2')
    await f.store.runSearch('tracks', 'Beta', true)
    assert.equal(f.store.searchResults.map(row => row.name).join(','), 'Beta1')
  } finally { f.dispose() }
})

test('an open queue only fetches its full contents when queue state changes or a new source is played', async () => {
  const state = { trackId: 0, playing: false, position: 0, duration: 0, error: '', queueIndex: 0, queueCount: 2000, upNextCount: 0, mode: 0 }
  const f = fixture({ handlers: { getPlaybackState: () => ({ ...state }) } })
  f.store.queueOpen = true
  await f.store.refreshPlaybackState()
  assert.equal(f.count('getPlaybackQueue'), 1)
  state.position = 2000
  await f.store.refreshPlaybackState()
  await f.store.refreshPlaybackState()
  assert.equal(f.count('getPlaybackQueue'), 1)
  for (const [field, value] of [['queueIndex', 1], ['queueCount', 2001], ['upNextCount', 1], ['mode', 2], ['queueToken', 'another-source']]) {
    const previous = f.count('getPlaybackQueue')
    state[field] = value
    await f.store.refreshPlaybackState()
    assert.equal(f.count('getPlaybackQueue'), previous + 1)
  }
  const previous = f.count('getPlaybackQueue')
  await f.store.play(localTrack, 'local:folder', [localTrack])
  assert.equal(f.count('getPlaybackQueue'), previous + 1)
  f.dispose()
})

test('steady progress needs one full track, and the same numeric ID can acquire a new cover or account', async () => {
  let metadata = { id: 901, name: 'Track', artists: ['Artist'], pluginAccountScope: 'alpha', pluginId: 'fixture',
    pluginTrackId: 'track-a', pluginSourceContext: { nested: ['fixture'] }, picLocalUri: 'file://cover-a' }
  let revision = 'first', full = 0, position = 0, legacy = false
  const f = fixture({ handlers: { getPlaybackState: options => {
    const state = { trackId: 901, playing: true, position, duration: 180000, error: '' }
    if (legacy) return { ...state, track: structuredClone(metadata) }
    if (options?.knownTrackRevision === revision) return { ...state, trackRevision: revision }
    full++
    return { ...state, track: structuredClone(metadata), trackRevision: revision }
  } } })
  try {
    await f.store.refreshPlaybackState()
    const first = f.store.playback.track
    for (let i = 0; i < 12; i++) {
      position += 2000
      await f.store.refreshPlaybackState()
      assert.equal(f.store.playback.position, position)
      assert.equal(f.store.playback.track, first)
    }
    assert.equal(full, 1)
    metadata.picLocalUri = 'file://cover-b'; revision = 'new-cover'
    await f.store.refreshPlaybackState()
    assert.equal(f.store.playback.track.picLocalUri, 'file://cover-b')
    metadata.pluginAccountScope = 'beta'; revision = 'different-account'
    await f.store.refreshPlaybackState()
    assert.equal(f.store.playback.track.pluginAccountScope, 'beta')
    assert.notEqual(f.store.playback.track.pluginSourceContext, first.pluginSourceContext)
    assert.equal(full, 3)
    legacy = true; metadata.name = 'Older host'
    await f.store.refreshPlaybackState()
    assert.equal(f.store.playback.track.name, 'Older host')
    assert.equal(f.store.playback.trackRevision, undefined)
    legacy = false
    await f.store.refreshPlaybackState()
    assert.equal(full, 4)
  } finally { f.dispose() }
})

test('a new play supersedes a slow poll, including its eventual error', async () => {
  for (const reject of [false, true]) {
    const old = deferred()
    let reads = 0
    const f = fixture({handlers: { getPlaybackState: () => ++reads === 1 ? old.promise
      : { trackId: localTrack.id, track: localTrack, title: localTrack.name, position: 4200, playing: true, error: '' } }})
    try {
      const poll = f.store.refreshPlaybackState()
      await f.store.refreshPlaybackState()
      assert.equal(reads, 1, 'Two ordinary polls coalesce')
      await f.store.play(localTrack, 'local:folder', [localTrack])
      if (reject) old.reject(new Error('stale playback read'))
      else old.resolve({ trackId: cachedTrack.id, track: cachedTrack, title: cachedTrack.name, position: 55 })
      await poll
      assert.equal(reads, 2)
      assert.equal(f.store.playback.trackId, localTrack.id)
      assert.equal(f.store.playback.position, 4200)
      assert.equal(f.store.error, '')
    } finally { f.dispose() }
  }
})

test('progress polls preserve equal track branches while publishing live state and changed metadata', async () => {
  const state = { trackId: 901, playing: false, position: 1000, duration: 180000, error: '',
    track: { id: 901, name: 'Track', artists: ['Artist'], album: 'Album', pluginId: 'fixture', pluginAccountScope: 'a', pluginTrackId: 'song',
      picUrl: 'https://fixture.invalid/a.jpg', pluginSourceContext: { id: 'song', nested: { hash: 'old' } }, cached: true } }
  const f=fixture({handlers:{getPlaybackState:()=>JSON.parse(JSON.stringify(state))}})
  try {
    await f.store.refreshPlaybackState()
    const initial=f.store.playback,track=initial.track,artists=track.artists,context=track.pluginSourceContext
    state.position=3000;state.playing=true;state.rate=1.5;state.quality='FLAC'
    await f.store.refreshPlaybackState()
    assert.notEqual(f.store.playback,initial)
    assert.equal(f.store.playback.track,track)
    assert.equal(f.store.playback.position,3000);assert.equal(f.store.playback.playing,true);assert.equal(f.store.playback.rate,1.5);assert.equal(f.store.playback.quality,'FLAC')
    const paused=f.store.playback
    await f.store.refreshPlaybackState();assert.equal(f.store.playback,paused,'A completely equal snapshot does not publish a replacement')
    state.track.name='Retagged';state.track.album='New album';state.track.cached=false
    await f.store.refreshPlaybackState()
    assert.equal(f.store.playback.track.name,'Retagged');assert.equal(f.store.playback.track.album,'New album');assert.equal(f.store.playback.track.cached,false)
    assert.equal(f.store.playback.track.artists,artists);assert.equal(f.store.playback.track.pluginSourceContext,context)
    state.track.pluginSourceContext.nested.hash='new'
    await f.store.refreshPlaybackState()
    assert.notEqual(f.store.playback.track.pluginSourceContext,context)
    assert.equal(f.store.playback.track.pluginSourceContext.nested.hash,'new')
    const previousContext=f.store.playback.track.pluginSourceContext
    state.track.pluginAccountScope='b'
    await f.store.refreshPlaybackState();assert.notEqual(f.store.playback.track.pluginSourceContext,previousContext,'Accounts do not share an authenticated context identity')
    delete state.track.picUrl;delete state.track.cached
    await f.store.refreshPlaybackState();assert.equal('picUrl' in f.store.playback.track,false);assert.equal('cached' in f.store.playback.track,false)
    state.trackId=0;delete state.track
    await f.store.refreshPlaybackState();assert.equal(f.store.playback.track,undefined)
  } finally {f.dispose()}
})

test('sleep timer native reads are limited to visible settings and calibrate on entry', async () => {
  const deadline=Date.now()+120000
  const f=fixture({handlers:{getSleepTimer:()=>({remainingMs:deadline-Date.now(),deadlineMs:deadline})}})
  try {
    await f.store.restore()
    for(let sample=0;sample<8;sample++)await f.store.refreshPlaybackState()
    assert.equal(f.count('getSleepTimer'),0)
    f.store.navigateTo('settings');await vue.nextTick();await new Promise(resolve=>setImmediate(resolve))
    assert.equal(f.count('getSleepTimer'),1)
    assert.ok(f.store.sleepTimerRemainingMs>110000)
    f.store.navigateTo('player');await vue.nextTick()
    await f.store.refreshPlaybackState();assert.equal(f.count('getSleepTimer'),1)
    f.store.navigateTo('settings');await vue.nextTick();await new Promise(resolve=>setImmediate(resolve))
    assert.equal(f.count('getSleepTimer'),2)
    assert.ok(f.store.sleepTimerRemainingMs>110000)
  }finally{f.dispose()}
})

test('paged offline playback receives all sorted matches instead of only the first rendered batch', async () => {
  const f = fixture()
  const scope = vue.effectScope()
  try {
    f.store.cachedTracks = Array.from({ length: 2000 }, (_, id) => ({ id: id + 1, name: 'Track ' + (2000 - id), localUri: 'file:///cache/' + id }))
    const { useSortedTracks, useProgressiveTracks } = f.libraryPresentation
    const sorted = useSortedTracks(vue.computed(() => f.store.cachedTracks), vue.ref('title'))
    const page = scope.run(() => useProgressiveTracks(sorted, vue.ref('cache')))
    assert.equal(page.visible.value.length, 80)
    await f.store.play(page.visible.value[0], 'cache:all', sorted.value)
    const request = f.argsFor('play')[0]
    assert.equal(request.queue.length, 2000)
    assert.equal(request.queue[0].name, 'Track 1')
    assert.equal(request.queue[1999].name, 'Track 2000')
    assert.equal(request.index, 0)
    assert.equal(f.store.cachedTracks[0].name, 'Track 2000')
  } finally { scope.stop(); f.dispose() }
})

test('page refresh: home updates displayed recommendations, keeps content while busy and ignores repeated clicks', async () => {
  const pending = deferred()
  const f = fixture({ handlers: { getHomeData: () => pending.promise } })
  f.store.profile = account
  f.store.homeData.banners = [{ id: 1 }]
  const refresh = f.pageRefresh(vue.ref('playlists'))
  assert.equal(refresh.headerRefreshLabel.value, '刷新首页')
  const task = refresh.refreshCurrentView()
  assert.equal(refresh.headerRefreshing.value, true)
  assert.equal(f.store.homeData.banners[0].id, 1)
  await refresh.refreshCurrentView()
  await f.store.loadHomeData()
  assert.equal(f.count('getHomeData'), 1)
  pending.resolve({ banners: [{ id: 2 }], playlists: [{ id: 3 }], artists: [], albums: [], charts: [], dailyTracks: [{ id: 4 }] })
  await task
  assert.equal(f.store.homeData.banners[0].id, 2)
  assert.equal(f.store.homeData.playlists[0].id, 3)
  assert.equal(f.store.homeData.dailyTracks[0].id, 4)
  assert.equal(f.count('getPlaylists'), 0)
  assert.equal(refresh.headerRefreshing.value, false)
  assert.match(f.store.queueNotice, /首页已刷新/)
  f.dispose()
})

test('page refresh: playlist root refreshes its collection instead of the homepage and deduplicates requests', async () => {
  const pending = deferred()
  const f = fixture({ handlers: { getPlaylists: () => pending.promise } })
  f.store.profile = account
  f.store.activeTab = 'library'
  const refresh = f.pageRefresh(vue.ref('playlists'))
  assert.equal(refresh.headerRefreshLabel.value, '刷新歌单')
  const task = refresh.refreshCurrentView()
  assert.equal(refresh.headerRefreshing.value, true)
  await refresh.refreshCurrentView()
  await f.store.loadPlaylists()
  assert.equal(f.count('getPlaylists'), 1)
  pending.resolve({ playlists: [{ id: 91, name: 'Updated playlist' }] })
  await task
  assert.equal(f.store.playlists[0].id, 91)
  assert.equal(f.count('getHomeData'), 0)
  assert.equal(refresh.headerRefreshing.value, false)
  assert.match(f.store.queueNotice, /歌单列表已刷新/)
  f.dispose()
})

test('page refresh: unrelated screens, playlist details and local-only mode do not expose a misleading refresh', async () => {
  const f = fixture()
  const mode = vue.ref('playlists')
  const refresh = f.pageRefresh(mode)
  f.store.profile = account
  for (const tab of ['settings', 'player', 'search', 'entity', 'localCollection']) {
    f.store.activeTab = tab
    assert.equal(refresh.headerRefreshLabel.value, '')
    await refresh.refreshCurrentView()
  }
  f.store.activeTab = 'library'
  for (const value of ['local', 'offline']) {
    mode.value = value
    assert.equal(refresh.headerRefreshLabel.value, '')
    await refresh.refreshCurrentView()
  }
  mode.value = 'playlists'
  f.store.selectedPlaylist = cachedPlaylist
  assert.equal(refresh.headerRefreshLabel.value, '')
  await refresh.refreshCurrentView()
  f.store.activeTab = 'home'
  f.store.localOnly = true
  assert.equal(refresh.headerRefreshLabel.value, '')
  await refresh.refreshCurrentView()
  f.store.localOnly = false
  f.store.profile = undefined
  assert.equal(refresh.headerRefreshLabel.value, '')
  await refresh.refreshCurrentView()
  assert.equal(f.count('getHomeData'), 0)
  assert.equal(f.count('getPlaylists'), 0)
  f.dispose()
})

test('page refresh: home failure keeps existing content, shows the error and allows a retry', async () => {
  let fail = true
  const f = fixture({ handlers: { getHomeData: () => {
    if (fail) throw new Error('home unavailable')
    return { banners: [{ id: 2 }], playlists: [], artists: [], albums: [], charts: [], dailyTracks: [] }
  } } })
  f.store.profile = account
  f.store.homeData.banners = [{ id: 1 }]
  f.store.queueNotice = 'Previous success'
  const refresh = f.pageRefresh(vue.ref('playlists'))
  await refresh.refreshCurrentView()
  assert.equal(f.store.homeData.banners[0].id, 1)
  assert.equal(f.store.error, 'home unavailable')
  assert.equal(f.store.queueNotice, '')
  assert.equal(refresh.headerRefreshing.value, false)
  fail = false
  await refresh.refreshCurrentView()
  assert.equal(f.store.error, '')
  assert.equal(f.store.homeData.banners[0].id, 2)
  assert.match(f.store.queueNotice, /首页已刷新/)
  f.dispose()
})

test('page refresh: cache fallback keeps the complete loaded home and reports cached content truthfully', async () => {
  const f = fixture({ handlers: { getHomeData: () => ({ banners: [], playlists: [cachedPlaylist], artists: [], albums: [], charts: [], dailyTracks: [], cached: true }) } })
  f.store.profile = account
  f.store.homeData.banners = [{ id: 1 }]
  f.store.homeData.dailyTracks = [{ id: 2 }]
  const refresh = f.pageRefresh(vue.ref('playlists'))
  await refresh.refreshCurrentView()
  assert.equal(f.store.homeData.banners[0].id, 1)
  assert.equal(f.store.homeData.dailyTracks[0].id, 2)
  assert.match(f.store.queueNotice, /显示已保存的内容/)
  assert.doesNotMatch(f.store.queueNotice, /已刷新/)
  f.dispose()
})

test('page refresh: an empty home can display its cached playlist snapshot', async () => {
  const f = fixture({ handlers: { getHomeData: () => ({ banners: [], playlists: [cachedPlaylist], artists: [], albums: [], charts: [], dailyTracks: [], cached: true }) } })
  f.store.profile = account
  await f.pageRefresh(vue.ref('playlists')).refreshCurrentView()
  assert.equal(f.store.homeData.playlists[0].id, cachedPlaylist.id)
  assert.match(f.store.queueNotice, /显示已保存的内容/)
  f.dispose()
})

test('page refresh: playlist cache and errors do not report a fresh network update', async () => {
  let fail = false
  const f = fixture({ handlers: { getPlaylists: () => {
    if (fail) throw new Error('playlists unavailable')
    return { playlists: [cachedPlaylist], cached: true }
  } } })
  f.store.profile = account
  f.store.activeTab = 'library'
  const refresh = f.pageRefresh(vue.ref('playlists'))
  await refresh.refreshCurrentView()
  assert.equal(f.store.playlists[0].id, cachedPlaylist.id)
  assert.match(f.store.queueNotice, /显示已保存的内容/)
  fail = true
  await refresh.refreshCurrentView()
  assert.equal(f.store.playlists[0].id, cachedPlaylist.id)
  assert.equal(f.store.error, 'playlists unavailable')
  assert.equal(f.store.queueNotice, '')
  assert.equal(refresh.headerRefreshing.value, false)
  f.dispose()
})

test('restore without a profile still restores local indexes, offline playlists and settings', async () => {
  const f = fixture()
  await f.store.restore()
  assertLocalData(f.store)
  assert.equal(f.store.loggedIn, false)
  assert.equal(f.store.localOnly, true)
  assert.equal(f.store.hasAccess, true)
  assert.equal(f.store.loginVisible, false)
  assert.equal(f.store.activeTab, 'library')
  assert.equal(f.count('getSession'), 1)
  assert.equal(f.count('getLocalMusicIndex'), 1)
  assert.equal(f.count('scanLocalMusic'), 0)
  assert.equal(f.count('getPlaylists'), 0)
  assert.equal(f.count('createQrLogin'), 0)
  f.dispose()
})

test('persisted manual local mode restores the saved account without starting NetEase or QR requests', async () => {
  const f = fixture({ nativeMode: true, sessionProfile: account })
  await f.store.restore()
  assertLocalData(f.store)
  assert.equal(f.store.localOnly, true)
  assert.equal(f.store.onlineAvailable, false)
  assert.equal(f.count('getSession'), 1)
  assert.equal(f.store.profile.userId, account.userId)
  assert.equal(f.store.loggedIn, true)
  for (const name of ['getPlaylists', 'getHomeData', 'createQrLogin', 'checkQrLogin']) assert.equal(f.count(name), 0, name)
  assert.equal(f.count('scanLocalMusic'), 0)
  f.dispose()
})

test('session restoration failure keeps the local library usable', async () => {
  const f = fixture({ handlers: { getSession: () => { throw new Error('session unavailable') } } })
  await f.store.restore()
  assertLocalData(f.store)
  assert.equal(f.store.hasAccess, true)
  assert.equal(f.nativeState.mode, true)
  assert.match(f.store.error, /session unavailable/)
  assert.equal(f.count('getPlaylists'), 0)
  f.dispose()
})

test('offline cold start retains the account and reconnects without a new login or sticky offline preference', async () => {
  const f = fixture({ sessionProfile: account, connected: false })
  await f.store.restore()
  assert.equal(f.store.loggedIn, true); assert.equal(f.store.profile.userId, account.userId)
  assert.equal(f.store.localOnly, true); assert.equal(f.store.manualLocalOnly, false)
  assert.equal(f.localStorageValues.get('vutron.mobile.local-only'), 'false')
  assert.equal(f.count('getPlaylists'), 0)
  f.nativeState.connected = true; await f.emitNetwork()
  assert.equal(f.store.onlineAvailable, true); assert.equal(f.nativeState.manual, false)
  assert.equal(f.count('getPlaylists'), 1); assert.equal(f.count('loginWithCookie'), 0)
  const restart = fixture({ sessionProfile: f.nativeState.account, nativeMode: f.nativeState.manual })
  await restart.store.restore(); assert.equal(restart.store.loggedIn, true); assert.equal(restart.store.onlineAvailable, true)
  restart.dispose(); f.dispose()
  assert.equal(f.listeners.size, 0)
})

test('an unreachable music API switches to fresh snapshots and rejects late online results even after recovery', async () => {
  const stale = deferred()
  let slow = false, version = 1
  const f = fixture({ sessionProfile: account, handlers: {
    getLocalOnly: (_, state) => ({ enabled: !state.connected, manual: false, connected: state.connected, reason: state.connected ? null : 'unreachable' }),
    getCachedPlaylists: () => ({ playlists: [{ ...cachedPlaylist, name: 'snapshot-' + version }] }),
    getHomeData: () => slow ? stale.promise : { playlists: [{ id: version, name: 'home-' + version }] }
  } })
  await f.store.restore()
  f.store.activeTab = 'library'
  f.store.error = 'connection closed'
  slow = true
  const reading = f.store.loadHomeData()
  version = 2
  f.nativeState.connected = false
  await f.emitNetwork()
  assert.equal(f.store.localOnly, true)
  assert.equal(f.store.manualLocalOnly, false)
  assert.equal(f.store.networkReason, 'unreachable')
  assert.equal(f.store.error, '')
  assert.equal(f.store.homeLoading, false)
  assert.equal(f.store.cachedPlaylists[0].name, 'snapshot-2')
  assert.equal(f.store.profile.userId, account.userId)
  assert.equal(f.count('restorePlayback'), 1)
  assert.equal(f.count('getPlaybackQueue'), 1)
  const cachedReads = f.count('getCachedPlaylists')
  await f.emitNetwork()
  assert.equal(f.count('getCachedPlaylists'), cachedReads)
  slow = false
  f.nativeState.connected = true
  await f.emitNetwork()
  stale.resolve({ playlists: [{ id: 9, name: 'stale' }] })
  await reading
  assert.equal(f.store.homeData.playlists[0].name, 'home-2')
  assert.equal(f.store.networkReason, null)
  assert.equal(f.store.onlineAvailable, true)
  assert.equal(f.count('getPlaylists'), 2)
  f.dispose()
})

test('disconnect while restoring local state is applied before the first online request', async () => {
  const waiting = deferred(), loading = deferred()
  const f = fixture({ sessionProfile: account, handlers: {
    restorePlayback: () => { loading.resolve(); return waiting.promise }
  } })
  const restoring = f.store.restore()
  await loading.promise
  f.nativeState.connected = false
  await f.emitNetwork()
  waiting.resolve()
  await restoring
  assert.equal(f.store.localOnly, true)
  assert.equal(f.store.networkReason, 'system')
  assert.equal(f.count('getPlaylists'), 0)
  assert.equal(f.count('getHomeData'), 0)
  assertLocalData(f.store)
  f.dispose()
})

test('a late or repeated connectivity check cannot override an explicit local mode choice', async () => {
  const waiting = deferred()
  const f = fixture({ sessionProfile: account, connected: false, handlers: { retryConnectivity: () => waiting.promise } })
  await f.store.restore()
  const checking = f.store.retryConnectivity()
  await f.store.retryConnectivity()
  await f.store.enterLocalOnly()
  waiting.resolve({ enabled: false, manual: false, connected: true })
  await checking
  await f.store.retryConnectivity()
  assert.equal(f.count('retryConnectivity'), 1)
  assert.equal(f.store.manualLocalOnly, true)
  assert.equal(f.store.localOnly, true)
  assert.equal(f.count('getPlaylists'), 0)
  f.dispose()
})

test('a real disconnect does not dismiss a concurrent account or storage error', async () => {
  const f = fixture({ sessionProfile: account })
  await f.store.restore()
  f.store.error = 'HTTP 401 unauthorized'
  f.nativeState.connected = false
  await f.emitNetwork()
  assert.equal(f.store.error, 'HTTP 401 unauthorized')
  f.dispose()
})

test('manual offline survives disconnect/reconnect until the user enables automatic mode', async () => {
  const f = fixture({ sessionProfile: account }); await f.store.restore()
  f.store.activeTab = 'settings'
  await f.store.enterLocalOnly(); const reads = f.count('getPlaylists')
  assert.equal(f.store.activeTab, 'settings')
  assert.equal(f.store.manualLocalOnly, true); assert.equal(f.store.loggedIn, true)
  f.nativeState.connected = false; await f.emitNetwork()
  f.nativeState.connected = true; await f.emitNetwork()
  assert.equal(f.store.localOnly, true); assert.equal(f.count('getPlaylists'), reads)
  await f.store.useAutomaticMode()
  assert.equal(f.store.onlineAvailable, true); assert.equal(f.nativeState.manual, false)
  assert.equal(f.localStorageValues.get('vutron.mobile.local-only'), 'false')
  assert.equal(f.count('getPlaylists'), reads + 1)
  f.dispose()
})

test('a late connectivity response cannot undo a newer manual offline choice', async () => {
  const response = deferred(); let slow = false
  const f = fixture({ sessionProfile: account, handlers: { getLocalOnly: () => slow ? response.promise : { enabled: false, manual: false, connected: true } } })
  await f.store.restore(); slow = true
  const reading = f.store.refreshConnectivity()
  await f.store.enterLocalOnly()
  response.resolve({ enabled: false, manual: false, connected: true }); await reading
  assert.equal(f.store.localOnly, true); assert.equal(f.store.manualLocalOnly, true)
  f.dispose()
})

test('automatic disconnect preserves a cached player context and never clears the saved account', async () => {
  const f = fixture({ sessionProfile: account }); await f.store.restore()
  f.store.activeTab = 'player'; f.store.playback = { playing: true, trackId: 61, position: 45000, duration: 180000, title: 'Cached', artist: '', error: '' }
  f.nativeState.connected = false; await f.emitNetwork()
  assert.equal(f.store.activeTab, 'player'); assert.equal(f.store.playback.position, 45000)
  assert.equal(f.store.profile.userId, account.userId); assert.equal(f.count('logout'), 0)
  assert.equal(f.localStorageValues.get('vutron.mobile.local-only'), 'false')
  f.dispose()
})

test('explicit Cookie login switches to online without discarding local data', async () => {
  const f = fixture({ nativeMode: true })
  await f.store.restore()
  f.store.requestLogin()
  assert.equal(f.store.loginVisible, true)
  await f.store.login('test-session')
  assert.equal(f.store.onlineAvailable, true)
  assert.equal(f.store.localOnly, false)
  assert.equal(f.nativeState.mode, false)
  assert.equal(f.store.profile.userId, account.userId)
  assert.equal(f.store.activeTab, 'home')
  assertLocalData(f.store)
  assert.equal(f.count('getPlaylists'), 1)
  assert.equal(f.count('getHomeData'), 1)
  assert.equal(f.count('scanLocalMusic'), 0)
  f.dispose()
})

test('explicit QR login is allowed from local mode and success enables online capabilities', async () => {
  const f = fixture({ nativeMode: true, handlers: { checkQrLogin: () => ({ code: 803, loggedIn: true, profile: account }) } })
  await f.store.restore()
  f.store.requestLogin()
  await f.store.createQrLogin()
  assert.equal(f.store.qrLoginKey, 'qr-test')
  assert.equal(f.nativeState.mode, true)
  await f.store.checkQrLogin()
  assert.equal(f.store.onlineAvailable, true)
  assert.equal(f.store.qrLoginKey, '')
  assert.equal(f.count('getSession'), 1)
  assertLocalData(f.store)
  f.dispose()
})

test('returning from login to local mode cancels QR and preserves the indexed library', async () => {
  const f = fixture({ nativeMode: true })
  await f.store.restore()
  f.store.requestLogin()
  await f.store.createQrLogin()
  await f.store.enterLocalOnly()
  assert.equal(f.store.loginVisible, false)
  assert.equal(f.store.localOnly, true)
  assert.equal(f.store.qrLoginKey, '')
  assert.equal(f.count('cancelQrLogin'), 1)
  assert.equal(f.count('logout'), 0)
  assert.equal(f.count('scanLocalMusic'), 0)
  assertLocalData(f.store)
  f.dispose()
})

test('a QR creation arriving after cancellation cannot reopen the login session', async () => {
  const qr = deferred()
  const started = deferred()
  const f = fixture({ nativeMode: true, handlers: { createQrLogin: () => { started.resolve(); return qr.promise } } })
  await f.store.restore()
  f.store.requestLogin()
  const creating = f.store.createQrLogin()
  await started.promise
  await f.store.enterLocalOnly()
  qr.resolve({ key: 'late-qr', url: '', imageData: 'late-image' })
  await creating
  assert.equal(f.store.qrLoginKey, '')
  assert.equal(f.store.qrLoginLoading, false)
  assert.equal(f.store.loginVisible, false)
  assert.deepEqual(f.argsFor('cancelQrLogin'), [{ key: 'late-qr' }])
  assertLocalData(f.store)
  f.dispose()
})

test('late successful Cookie login reasserts native local mode after the user cancelled', async () => {
  const login = deferred()
  const started = deferred()
  const f = fixture({ nativeMode: true, handlers: { loginWithCookie: () => { started.resolve(); return login.promise } } })
  await f.store.restore()
  f.store.requestLogin()
  const signingIn = f.store.login('test-session')
  await started.promise
  await f.store.enterLocalOnly()
  login.resolve({ profile: account })
  await signingIn
  assert.equal(f.nativeState.mode, true)
  assert.equal(f.store.onlineAvailable, false)
  assert.equal(f.store.profile, undefined)
  assert.equal(f.store.loginVisible, false)
  assert.equal(f.count('getPlaylists'), 0)
  assert.equal(f.count('getHomeData'), 0)
  assertLocalData(f.store)
  f.dispose()
})

test('logout preserves frontend offline data and subsequent index reads do not rescan folders', async () => {
  const f = fixture({ sessionProfile: account })
  await f.store.restore()
  assert.equal(f.store.onlineAvailable, true)
  await f.store.logout()
  assert.equal(f.store.profile, undefined)
  assert.equal(f.store.playlists.length, 0)
  assert.equal(f.store.localOnly, true)
  assertLocalData(f.store)
  await Promise.all([f.store.loadLocalMusic(), f.store.loadLocalMusic(), f.store.loadLocalMusic()])
  assert.equal(f.count('scanLocalMusic'), 0)
  assert.equal(f.count('getLocalMusicIndex'), 3)
  assert.equal(f.count('logout'), 1)
  f.dispose()
})

test('sleep timer ignores a stale poll, saves exact seconds and stops its foreground clock when cleared', async () => {
  let pending
  const f=fixture({nativeMode:true,handlers:{
    getSleepTimer:async()=>pending ? pending.promise : {remainingMs:0},
    setSleepTimer:async({durationMs})=>({remainingMs:durationMs,deadlineMs:Date.now()+durationMs}),
    clearSleepTimer:async()=>({remainingMs:0})
  }})
  await f.store.restore();assert.equal(f.timers.size,0)
  f.store.activeTab='settings'
  pending=deferred();const poll=f.store.refreshPlaybackState();await new Promise(resolve=>setImmediate(resolve))
  await f.store.setSleepTimerSeconds(75)
  assert.equal(f.argsFor('setSleepTimer')[0].durationMs,75000)
  assert.ok(f.store.sleepTimerRemainingMs>74000)
  assert.equal([...f.timers.values()].filter(t=>t.interval===250).length,1)
  pending.resolve({remainingMs:0});await poll
  assert.ok(f.store.sleepTimerRemainingMs>74000,'poll started before the mutation cannot clear the new timer')
  await f.store.clearSleepTimer();assert.equal(f.store.sleepTimerRemainingMs,0)
  assert.equal([...f.timers.values()].filter(t=>t.interval===250).length,0)
  f.dispose()
})

test('player artist reads a portrait with the songs and ignores stale entity replies', async () => {
  const pending = deferred()
  const f = fixture({ sessionProfile: account, handlers: {
    getEntityTracks: ({ id }) => id === 1 ? pending.promise
      : { tracks: [{ id }], ...(id === 4 ? {} : { picUrl: 'https://example.test/' + id }) },
  } })
  await f.store.restore()
  const first = f.store.openEntityTracks('artists', 1, 'First artist')
  await f.store.openEntityTracks('artists', 2, 'Second artist')
  pending.resolve({ tracks: [{ id: 1 }], picUrl: 'https://example.test/1' })
  await first
  assert.equal(f.store.selectedEntity.picUrl, 'https://example.test/2')
  assert.equal(f.store.tracks[0].id, 2)
  assert.equal(f.count('getEntityTracks'), 2)
  await f.store.openEntityTracks('artists', 3, 'From search', 'https://example.test/search')
  assert.equal(f.store.selectedEntity.picUrl, 'https://example.test/search')
  await f.store.openEntityTracks('artists', 4, 'Older bridge')
  assert.equal(f.store.selectedEntity.picUrl, undefined)
  assert.equal(f.store.tracks[0].id, 4)
  await f.store.openEntityTracks('albums', 5, 'Album')
  assert.equal(f.store.selectedEntity.picUrl, undefined)
})

test('back navigation retries an interrupted detail read once and keeps a completed empty result', async () => {
  const pending = []
  const f = fixture({ sessionProfile: account, handlers: {
    getEntityTracks: () => { const request = deferred(); pending.push(request); return request.promise },
  } })
  try {
    await f.store.restore()
    const firstRead = f.store.openEntityTracks('artists', 101, 'Delayed artist')
    assert.ok(f.argsFor('getEntityTracks')[0].requestToken)
    f.store.navigateTo('settings')
    assert.equal(f.count('cancelLibraryRead'), 1, 'leaving cancels the native detail request')
    assert.equal(f.store.navigateBack(), true)
    assert.equal(pending.length, 2, 'returning to an unfinished page starts one replacement read')
    pending[1].resolve({ tracks: [{ id: 2, name: 'Current result' }] })
    await new Promise(resolve => setImmediate(resolve))
    pending[0].resolve({ tracks: [{ id: 1, name: 'Stale result' }] })
    await firstRead
    assert.equal(f.store.activeTab, 'entity')
    assert.equal(f.store.tracks[0].id, 2, 'the abandoned request cannot overwrite the restored page')
    assert.equal(f.count('getEntityTracks'), 2)
  } finally { f.dispose() }

  const empty = fixture({ sessionProfile: account, handlers: { getEntityTracks: () => ({ tracks: [] }) } })
  try {
    await empty.store.restore()
    await empty.store.openEntityTracks('artists', 102, 'Empty artist')
    empty.store.navigateTo('settings')
    assert.equal(empty.store.navigateBack(), true)
    assert.deepEqual(empty.store.tracks, [])
    assert.equal(empty.count('getEntityTracks'), 1, 'a successful empty result is restored without rereading')
  } finally { empty.dispose() }
})

test('Bilibili queue actions use the shared queue result and report failures', async () => {
  const current = { id: 'current', name: 'Current', pluginId: 'bilibili', pluginAccountScope: 'bili-a', pluginTrackId: 'current' }
  let tracks = [current], rejectNext = false
  const snapshot = () => ({ tracks: tracks.map(row => ({ ...row })), index: 0, upNext: [], mode: 0, queueToken: 'bili-queue' })
  const f = fixture({ sessionProfile: account, handlers: {
    getPlaybackState: () => ({ trackId: current.id, track: { ...current }, playing: false, queueToken: 'bili-queue', queueIndex: 0, queueCount: tracks.length, upNextCount: 0, mode: 0, error: '' }),
    getPlaybackQueue: () => snapshot(),
    queueMusicPlugin: ({ track, tracks: batch, accountScope }) => {
      assert.equal(accountScope, 'bili-a')
      if (rejectNext) throw new Error('插件账号已变化，请重新打开音乐库')
      for (const row of batch || [track]) tracks.push({ ...row, pluginAccountScope: accountScope, pluginTrackId: row.id })
      return snapshot()
    },
  } })
  try {
    await f.store.restore()
    f.store.stopPlaybackPolling()
    const queueReadsBefore = f.count('getPlaybackQueue')
    f.store.bilibiliPlugin = { id: 'bilibili', accountScope: 'bili-a', enabled: true }
    const track = { id: 'track-2', name: 'Queued song', pluginId: 'bilibili', playable: true, sourceContext: {} }
    assert.equal(await f.store.queueBilibiliTrack(track, 'append'), true)
    assert.equal(f.store.playbackQueue.tracks.length, 2)
    assert.equal(f.store.playbackQueue.tracks[1].id, 'track-2')
    assert.match(f.store.queueNotice, /Queued song/)
    assert.equal(f.count('getPlaybackQueue'), queueReadsBefore, 'the mutation response is reused instead of fetching the queue again')

    rejectNext = true
    f.store.error = ''
    f.store.queueNotice = ''
    assert.equal(await f.store.queueBilibiliTrack(track, 'next'), false)
    assert.match(f.store.error, /账号已变化/)
    assert.equal(f.store.queueNotice, '')
    assert.equal(f.count('queueMusicPlugin'), 2)
    assert.equal(f.count('getPlaybackQueue'), queueReadsBefore)
  } finally { f.dispose() }
})

test('guest search starts on demand and does not enable account actions', async () => {
  const pending = deferred()
  const f = fixture({ handlers: {
    search: async q => q.keywords === 'second' ? pending.promise : { items: [{ id: 42, name: 'One', guestCatalog: true }], count: 1, nextPage: 0 },
    getEntityTracks: () => ({ tracks: [{ id: 99, guestCatalog: true }] }),
  } })
  await f.store.restore()
  assert.equal(f.store.catalogAvailable, true)
  assert.equal(f.store.onlineAvailable, false)
  f.store.selectMusicSource('fixture', 'search')
  f.store.selectMusicSource('', 'search')
  assert.equal(f.store.activeTab, 'search')
  f.store.navigateTo('library')
  assert.equal(f.count('search'), 0)
  f.store.navigateTo('home')
  assert.equal(f.store.activeTab, 'library')
  f.store.navigateTo('search')
  assert.equal(f.store.activeTab, 'search')
  await f.store.runSearch('tracks', 'one')
  assert.equal(f.store.searchResults[0].id, 42)
  await f.store.play(f.store.searchResults[0])
  assert.equal(f.argsFor('play')[0].track.guestCatalog, true)
  await f.store.openEntityTracks('artists', 21, 'artist')
  assert.equal(f.store.tracks[0].id, 99)
  await f.store.loadPlaylists()
  assert.equal(f.count('getPlaylists'), 0)
  f.store.navigateTo('search')
  const search = f.store.runSearch('tracks', 'second')
  await f.store.enterLocalOnly()
  pending.resolve({ items: [{ id: 15 }], count: 1 })
  await search
  assert.equal(f.store.catalogAvailable, false)
  assert.equal(f.store.searchResults.length, 0)
  assert.equal(f.store.activeTab, 'library')
  f.dispose()
})

test('local capabilities block online navigation and actions while local navigation works', async () => {
  const f = fixture({ nativeMode: true })
  await f.store.restore()
  for (const tab of ['home', 'search', 'entity']) {
    f.store.navigateTo(tab)
    assert.equal(f.store.activeTab, 'library')
  }
  await f.store.loadPlaylists()
  await f.store.loadHomeData()
  await f.store.runSearch('tracks', 'anything')
  await f.store.openEntityTracks('albums', 123, 'album')
  for (const name of ['getPlaylists', 'getHomeData', 'search', 'getEntityTracks']) assert.equal(f.count(name), 0, name)
  f.store.navigateTo('settings')
  assert.equal(f.store.activeTab, 'settings')
  assert.equal(f.store.navigateBack(), true)
  assert.equal(f.store.activeTab, 'library')
  f.dispose()
})

test('shell domains retain track and playlist volume drafts until native playback acknowledges them', async () => {
  const state = { trackId: 51, track: { ...localTrack, playlistVolumeKey: 'local:folder' },
    playing: false, position: 0, duration: 1000, error: '', trackVolumePercent: 100, playlistVolumePercent: 100 }
  const f = fixture({ handlers: {
    getPlaybackState: () => ({ ...state, track: { ...state.track } }),
    setTrackVolume: () => ({}), setPlaylistVolume: () => ({}),
  } })
  try {
    f.store.playback = { ...state }
    await Promise.all([f.store.setCurrentTrackVolume(35), f.store.setCurrentPlaylistVolume(60)])
    await f.store.refreshPlaybackState()
    assert.equal(f.store.playback.trackVolumePercent, 35, 'A saved slider cannot jump to an older native snapshot')
    assert.equal(f.store.playback.playlistVolumePercent, 60)
    state.trackVolumePercent = 35; state.playlistVolumePercent = 60
    await f.store.refreshPlaybackState()
    state.trackVolumePercent = 70; state.playlistVolumePercent = 80
    await f.store.refreshPlaybackState()
    assert.equal(f.store.playback.trackVolumePercent, 70, 'An acknowledged draft stops blocking subsequent native changes')
    assert.equal(f.store.playback.playlistVolumePercent, 80)
    assert.equal(f.argsFor('setTrackVolume')[0].track.localUri, localTrack.localUri)
    assert.equal(f.argsFor('setPlaylistVolume')[0].playlistKey, 'local:folder')
  } finally { f.dispose() }
})

test('a playback read remembers writers pending at its start even if they finish before the response', async () => {
  const state = { trackId: 51, track: { ...localTrack }, playing: false,
    position: 0, duration: 1000, error: '', trackVolumePercent: 100 }
  let pending
  const f = fixture({ handlers: {
    getPlaybackState: () => pending ? pending.promise : { ...state, track: { ...state.track } },
    setTrackVolume: () => ({}),
  } })
  try {
    f.store.playback = { ...state }
    const write = f.store.setCurrentTrackVolume(45)
    pending = deferred()
    const read = f.store.refreshPlaybackState()
    await write
    pending.resolve({ ...state, trackVolumePercent: 45 }); await read
    pending = undefined
    await f.store.refreshPlaybackState()
    assert.equal(f.store.playback.trackVolumePercent, 45, 'The earlier in-flight read cannot retire the writer draft')
    state.trackVolumePercent = 45; await f.store.refreshPlaybackState()
    state.trackVolumePercent = 90; await f.store.refreshPlaybackState()
    assert.equal(f.store.playback.trackVolumePercent, 90)
  } finally { f.dispose() }
})

test('an old playback read cannot undo an acknowledged A/B edit and native disable remains authoritative', async () => {
  const state={trackId:51,track:{...localTrack},playing:false,position:100,duration:10000,error:'',abLoopEnabled:false}
  let pending
  const f=fixture({handlers:{getPlaybackState:()=>pending?pending.promise:{...state}}})
  try{
    f.store.playback={...state};pending=deferred();const read=f.store.refreshPlaybackState()
    f.store.applyAbLoopState({trackKey:'local:51',trackId:51,startMs:500,endMs:1500,enabled:true,minSpanMs:500,durationMs:10000,positionMs:550})
    pending.resolve({...state});await read;pending=undefined
    assert.equal(f.store.abLoopEnabled,true);assert.equal(f.store.playback.abLoop.enabled,true);assert.equal(f.store.playback.position,550)
    delete state.abLoopEnabled;await f.store.refreshPlaybackState()
    assert.equal(f.store.abLoopEnabled,true);assert.equal(f.store.playback.abLoop.startMs,500,'An older bridge without the field does not clear a confirmed loop')
    state.abLoopEnabled=false;await f.store.refreshPlaybackState()
    assert.equal(f.store.abLoopEnabled,false);assert.equal(f.store.playback.abLoop,undefined)
    f.store.applyAbLoopState({trackKey:'other',trackId:999,startMs:0,endMs:1000,enabled:true,minSpanMs:500,durationMs:10000})
    assert.equal(f.store.abLoopEnabled,false,'A delayed acknowledgement cannot attach a different recording')
  }finally{f.dispose()}
})

test('source navigation invalidates a pending native search and restores the previous native page on back', async () => {
  const pending = deferred()
  const f = fixture({ sessionProfile: account, handlers: { search: () => pending.promise } })
  try {
    await f.store.restore()
    f.store.navigateTo('search')
    const read = f.store.runSearch('tracks', 'old source')
    assert.equal(f.store.searchLoading, true)
    f.store.selectMusicSource('fixture:second')
    assert.equal(f.store.activeMusicSourceId, 'fixture:second')
    assert.equal(f.store.searchLoading, false)
    pending.resolve({ items: [{ id: 99, name: 'Late native result' }], count: 1, nextPage: 0 })
    await read
    assert.equal(f.store.searchResults.length, 0)
    assert.equal(f.store.navigateBack(), true)
    assert.equal(f.store.activeMusicSourceId, '')
    assert.equal(f.store.activeTab, 'search')
  } finally { f.dispose() }
})

test('a cache capacity edit keeps its value when a previous cache read finishes late', async () => {
  const pending = deferred()
  let hold = false
  const f = fixture({ handlers: {
    getCacheStatus: () => hold ? pending.promise : { capacityMb: 512, usedBytes: 1024, trackCount: 1, enabled: true },
    setCacheCapacity: ({ capacityMb }) => ({ capacityMb, usedBytes: 1024, trackCount: 1, enabled: true }),
  } })
  try {
    await f.store.loadCacheStatus()
    hold = true
    const read = f.store.loadCacheStatus()
    f.store.cacheCapacityMb = 4096
    await f.store.setCacheCapacity()
    pending.resolve({ capacityMb: 512, usedBytes: 1024, trackCount: 1, enabled: true })
    await read
    assert.equal(f.store.cacheCapacityMb, 4096)
    assert.equal(f.store.cacheStatus.capacityMb, 4096)
  } finally { f.dispose() }
})
