const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const vue = require('vue')
const root = path.resolve(__dirname, '../src')
const plain = value => JSON.parse(JSON.stringify(value))

function load(relative, native = {}, plugins = {}) {
  const filename = path.join(root, relative), module = { exports: {} }
  const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText
  const requireDependency = name => {
    if (name === 'vue') return vue
    if (name.endsWith('/vutronPlugin')) return { vutronPlugin: native }
    if (name.endsWith('/bridge')) return { musicPluginBridge: plugins }
    if (name.endsWith('/useMusicSources')) return { notifyMusicSourcesChanged() {} }
    if (name.endsWith('/protocol')) return load('plugins/protocol.ts')
    throw new Error('Unexpected dependency: ' + name)
  }
  vm.runInNewContext(output, { module, exports: module.exports, require: requireDependency, console, Error })
  return module.exports
}

function deferred() { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
const header = (id, revision = 1) => ({ id, revision, name: id, trackCount: 1 })
const page = id => ({ playlist: header(id), tracks: [{ id: 1, mixedEntryId: id + ':1' }], hasMore: true, nextOffset: 1 })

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
  const store = load('stores/domains/bilibiliLibrary.ts', {}, api).createBilibiliLibrary(manual, connected, async () => {})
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
