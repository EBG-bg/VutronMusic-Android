const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),vue=require('vue');
test('settings polls usage without reloading hidden audio rows; library and explicit refresh retain rows',async()=>{
  let now=10000,statusCalls=0,rowCalls=0;
  const scope=vue.effectScope(),tab=vue.ref('settings'),module={exports:{}};
  const plugin={getCacheStatus:async()=>{statusCalls++;return {capacityMb:512,usedBytes:100,trackCount:2,artworkBytes:50}},getCachedTracks:async()=>{rowCalls++;return {tracks:[{id:1,name:'One'},{id:2,name:'Two'}]}}};
  class Clock extends Date{static now(){return now}}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/stores/domains/shellCache.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module,exports:module.exports,require:name=>name==='vue'?vue:name.includes('vutronPlugin')?{vutronPlugin:plugin}:{},Date:Clock,document:{visibilityState:'visible'},setInterval,clearInterval});
  const cache=scope.run(()=>module.exports.createShellCache({activeTab:tab,playback:vue.ref({}),onlineAvailable:vue.ref(false),error:vue.ref(''),t:key=>key,formatError:String,resolveCacheTrack(){},loadOfflinePlaylists(){}}));
  const tick=async()=>{for(let i=0;i<6;i++)await Promise.resolve()};
  cache.pollCacheStatus();await tick();now+=6000;cache.pollCacheStatus();await tick();
  assert.equal(statusCalls,2);assert.equal(rowCalls,0);assert.equal(cache.cacheStatus.value.artworkBytes,50);
  tab.value='library';now+=6000;cache.pollCacheStatus();await tick();assert.equal(rowCalls,1);assert.equal(cache.cachedTracks.value.length,2);
  tab.value='settings';await cache.loadCacheStatus();assert.equal(rowCalls,2,'Explicit refresh/clear still updates the cache library');
  tab.value='player';now+=6000;cache.pollCacheStatus();await tick();assert.equal(statusCalls,4);scope.stop();
});

function deferred() {
 let resolve
 const promise = new Promise(done => { resolve = done })
 return { promise, resolve }
}
function load(relative, dependencies, clock = Date) {
 const source = fs.readFileSync(path.join(__dirname, '../src', relative), 'utf8'), module = { exports: {} }
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
  module, exports:module.exports, require:name=>name==='vue'?vue:dependencies[name],
  document:{visibilityState:'visible'}, setInterval, clearInterval, Date:clock,
 })
 return module.exports
}
function cacheFixture(plugin, activeTab = 'library', cachedTracksVisible) {
 const scope = vue.effectScope(), error = vue.ref(''), tab = vue.ref(activeTab)
 let now = 10000
 class Clock extends Date { static now() { return now } }
 const { createShellCache } = load('stores/domains/shellCache.ts', { '../../platform/vutronPlugin': { vutronPlugin: plugin } }, Clock)
 const cache = scope.run(() => createShellCache({ activeTab: tab, cachedTracksVisible, playback: vue.ref({}), onlineAvailable: vue.ref(false), error,
  t:key=>key, formatError:String, resolveCacheTrack(){}, loadOfflinePlaylists(){} }))
 return { cache, tab, error, advance:()=>{ now += 6000; cache.pollCacheStatus() }, dispose:()=>scope.stop() }
}
const song = { id: 1, name: 'Cached song', cached: true }
const beforeDelete = { capacityMb: 512, usedBytes: 100, trackCount: 1 }
const afterDelete = { ...beforeDelete, usedBytes: 0, trackCount: 0 }
const status = { ...beforeDelete, policyOnly:false, artworkCapacityMb:128, artworkBytes:50, libraryBytes:90,
 libraryAutoCache:true, artworkFull:false, queued:3, downloadedBytes:12 }
const policy = { policyOnly:true, libraryAutoCache:false, artworkFull:true }
const settled = () => new Promise(resolve => setImmediate(resolve))

test('hidden library polls only the live cache policy and the settings page catches up immediately', async () => {
 const visible = vue.ref(false)
 let full = 0, flags = 0, rows = 0
 const { cache, tab, advance, dispose } = cacheFixture({
  getCacheStatus: async options => {
   if (options?.policyOnly) { flags++; return policy }
   return { ...status, usedBytes:++full * 100, artworkBytes:full * 50, libraryBytes:full * 90 }
  },
  getCachedTracks: async () => { rows++; return { tracks:[song] } },
 }, 'library', visible)
 try {
  await cache.loadCacheStatus(true, false)
  cache.artworkCacheCapacityMb.value = 192
  cache.pollCacheStatus(); await settled()
  const current = cache.cacheStatus.value
  assert.deepEqual({ ...current }, { ...status, libraryAutoCache:false, artworkFull:true })
  advance(); await settled()
  assert.equal(cache.cacheStatus.value, current, 'identical flags need no reactive write')
  assert.deepEqual([full,flags,rows], [1,2,0])
  tab.value = 'settings'; await settled()
  assert.deepEqual([full,flags,rows], [2,2,0])
  assert.deepEqual({ ...cache.cacheStatus.value }, { ...status, usedBytes:200, artworkBytes:100, libraryBytes:180 })
  assert.equal(cache.artworkCacheCapacityMb.value, 192)
  advance(); await settled()
  assert.deepEqual([full,flags,rows], [3,2,0])
  tab.value = 'library'; visible.value = true; await settled()
  assert.deepEqual([full,flags,rows], [4,2,1])
  visible.value = false; await vue.nextTick(); visible.value = true; await settled()
  assert.deepEqual([full,flags,rows], [4,2,1])
 } finally { dispose() }
})

for (const target of ['settings', 'offline', 'explicit']) {
 test(`${target} reads supersede a pending policy poll immediately and join one fresh status`, async () => {
  const visible = vue.ref(false), stale = deferred(), fresh = deferred()
  let full = 0, flags = 0, rows = 0
  const { cache, tab, advance, dispose } = cacheFixture({
   getCacheStatus: async options => {
    if (options?.policyOnly) { flags++; return stale.promise }
    return ++full === 1 ? status : fresh.promise
   },
   getCachedTracks: async () => { rows++; return { tracks:[song] } },
  }, 'library', visible)
  try {
   await cache.loadCacheStatus(true, false)
   cache.pollCacheStatus(); advance()
   if (target === 'settings') tab.value = 'settings'
   if (target === 'offline') visible.value = true
   if (target === 'explicit') void cache.loadCacheStatus()
   await vue.nextTick()
   assert.deepEqual([full,flags], [2,1], 'a hung policy read cannot hold up usage')
   if (target === 'offline') {
    visible.value = false; await vue.nextTick()
    stale.resolve(policy); await settled()
    assert.equal(cache.cacheStatus.value.artworkFull, false)
    visible.value = true; await vue.nextTick()
   }
   const duplicate = cache.loadCacheStatus(false, false)
   fresh.resolve({ ...status, usedBytes:999 })
   await duplicate
   stale.resolve(policy); await settled()
   assert.deepEqual([full,flags,rows], [2,1,target === 'settings' ? 0 : 1])
   assert.equal(cache.cacheStatus.value.usedBytes, 999)
   assert.equal(cache.cacheStatus.value.artworkFull, false)
  } finally { stale.resolve(policy); fresh.resolve(status); dispose() }
 })
}

test('a policy poll queued behind a setting change still catches up on return to settings', async () => {
 const write = deferred(), stale = deferred()
 let full = 0, flags = 0
 const { cache, tab, dispose } = cacheFixture({
  getCacheStatus: async options => {
   if (options?.policyOnly) { flags++; return stale.promise }
   return { ...status, usedBytes:100 * ++full }
  },
  setCacheEnabled: async () => write.promise,
 }, 'settings', vue.ref(false))
 try {
  await cache.loadCacheStatus(true, false)
  const saving = cache.setAutomaticCache(false)
  tab.value = 'library'; cache.pollCacheStatus()
  write.resolve({ ...status, enabled:false }); await saving; await settled()
  assert.equal(flags, 1)
  tab.value = 'settings'; await settled()
  assert.equal(full, 2)
  assert.equal(cache.cacheStatus.value.usedBytes, 200)
 } finally { stale.resolve(policy); write.resolve(status); dispose() }
})

test('failed and invalidated policy reads preserve usage, confirmed writes, and recovered playlist space', async () => {
 const stale = deferred(), obsolete = deferred()
 let flags = 0, native = { ...status }
 const { cache, error, advance, dispose } = cacheFixture({
  getCacheStatus: async options => {
   if (!options?.policyOnly) return { ...native }
   if (++flags === 1) throw new Error('cache policy unavailable')
   if (flags === 2) return stale.promise
   return obsolete.promise
  },
  setLibraryAutoCache: async ({ enabled }) => ({ ...native, libraryAutoCache:enabled }),
 }, 'library', vue.ref(false))
 try {
  await cache.loadCacheStatus(true, false)
  cache.pollCacheStatus(); await settled()
  assert.match(error.value, /cache policy unavailable/)
  assert.deepEqual({ ...cache.cacheStatus.value }, status)
  error.value = ''
  advance()
  await cache.setLibraryAutomaticCache(false)
  stale.resolve({ ...policy, libraryAutoCache:true }); await settled()
  assert.equal(cache.cacheStatus.value.libraryAutoCache, false)
  advance()
  native = { ...status, artworkBytes:0, libraryBytes:0, libraryAutoCache:false }
  await cache.refreshCacheAfterMutation(false)
  obsolete.resolve(policy); await settled()
  assert.deepEqual({ ...cache.cacheStatus.value }, native)
  assert.equal(flags, 3)
  assert.equal(error.value, '')
 } finally { stale.resolve(policy); obsolete.resolve(policy); dispose() }
})

test('an inactive cache pane skips audio scans and catches up once on entry, even while usage is pending', async () => {
 const visible = vue.ref(false), usage = deferred()
 let statusReads = 0, scans = 0
 const { cache, dispose } = cacheFixture({
  getCacheStatus: async () => { statusReads++; return usage.promise },
  getCachedTracks: async () => { scans++; return { tracks: [song] } },
 }, 'library', visible)
 try {
  cache.pollCacheStatus()
  visible.value = true
  await vue.nextTick()
  assert.equal(statusReads, 1, 'Entry uses the pending poll')
  assert.equal(scans, 0)
  usage.resolve(beforeDelete)
  await cache.loadCacheStatus(false, false)
  assert.equal(cache.cachedTracks.value[0].id, song.id)
  assert.equal(scans, 1)
  visible.value = false
  await vue.nextTick()
  visible.value = true
  await vue.nextTick()
  cache.pollCacheStatus()
  assert.equal(statusReads, 1, 'Re-entering with current rows does not bypass the throttle')
  assert.equal(scans, 1)
 } finally { usage.resolve(beforeDelete); dispose() }
})

test('leaving before usage arrives skips the scan and the next committed cache pane reads the rows', async () => {
 const visible = vue.ref(true), usage = deferred(), rows = deferred()
 let statusReads = 0, scans = 0
 const { cache, dispose } = cacheFixture({
  getCacheStatus: async () => ++statusReads === 1 ? usage.promise : beforeDelete,
  getCachedTracks: async () => { scans++; return rows.promise },
 }, 'library', visible)
 try {
  cache.pollCacheStatus()
  visible.value = false
  usage.resolve(beforeDelete)
  await cache.loadCacheStatus(false, false)
  assert.equal(cache.cacheStatus.value.usedBytes, 100)
  assert.equal(scans, 0)
  visible.value = true
  await vue.nextTick()
  assert.equal(statusReads, 2)
  const read = cache.loadCacheStatus(false, false)
  rows.resolve({ tracks: [song] })
  await read
  assert.equal(scans, 1)
  assert.equal(cache.cachedTracks.value.length, 1)
  assert.equal(statusReads, 2)
 } finally { usage.resolve(beforeDelete); rows.resolve({ tracks: [] }); dispose() }
})

test('a full explicit refresh joins a pending usage-only read without dropping tracks or overwriting newer edits', async () => {
 const usage = deferred(), rows = deferred(), scanning = deferred(), visible = vue.ref(false)
 let calls = 0
 const { cache, dispose } = cacheFixture({
  getCacheStatus: async () => { calls++; return usage.promise },
  getCachedTracks: async () => { scanning.resolve(); return rows.promise },
 }, 'library', visible)
 try {
  cache.pollCacheStatus()
  const refresh = cache.loadCacheStatus()
  cache.artworkCacheCapacityMb.value = 96
  usage.resolve({ ...beforeDelete, artworkCapacityMb: 256 })
  assert.equal(await Promise.race([scanning.promise.then(() => 'rows'), refresh.then(() => 'early')]), 'rows')
  assert.equal(cache.cacheCapacityMb.value, 512)
  assert.equal(cache.artworkCacheCapacityMb.value, 96)
  assert.equal(calls, 1)
  rows.resolve({ tracks: [song] })
  await refresh
  assert.equal(cache.cachedTracks.value.length, 1)
  visible.value = true
  await vue.nextTick()
  assert.equal(calls, 1, 'A successful explicit read already covered the skipped poll')
 } finally { usage.resolve(beforeDelete); rows.resolve({ tracks: [] }); dispose() }
})

test('clearing while cache usage is in flight immediately publishes the fresh usage and rows', async () => {
 const oldUsage = deferred()
 let cleared = false, reads = 0
 const { cache, dispose } = cacheFixture({
  getCacheStatus: async () => ++reads === 2 ? oldUsage.promise : cleared ? afterDelete : beforeDelete,
  getCachedTracks: async () => ({ tracks: cleared ? [] : [song] }),
  clearCache: async () => { cleared = true },
 }, 'settings')
 try {
  await cache.loadCacheStatus()
  const old = cache.loadCacheStatus(false, false)
  await cache.clearCache()
  assert.equal(cache.cacheStatus.value.usedBytes, 0, 'An outstanding usage read cannot delay the confirmed clear')
  assert.equal(cache.cachedTracks.value.length, 0)
  oldUsage.resolve(beforeDelete)
  await old
  assert.equal(cache.cacheStatus.value.usedBytes, 0, 'The old usage response cannot undo the clear')
  assert.equal(reads, 3)
 } finally { oldUsage.resolve(beforeDelete); dispose() }
})

test('single-track deletion supersedes an older cached-row read without weakening routine read dedupe', async () => {
 const oldRows = deferred(), freshUsage = deferred(), enteredFreshRead = deferred()
 let deleted = false, statusReads = 0, rowsReads = 0
 const plugin = {
  getCacheStatus: async () => { statusReads++; if (!deleted) return beforeDelete; enteredFreshRead.resolve(); return freshUsage.promise },
  getCachedTracks: async () => ({ tracks: ++rowsReads === 2 ? await oldRows.promise : deleted ? [] : [song] }),
  deleteCachedTrack: async ({ trackId }) => { assert.equal(trackId, song.id); deleted = true; return { removed:true } },
 }
 const { cache, dispose } = cacheFixture(plugin)
 const store = { ...cache, error:'', queueNotice:'' }
 const { useLibraryManagement } = load('composables/libraryManagement.ts', {
  '../platform/vutronPlugin': { vutronPlugin:plugin }, '../stores/androidShell': { useAndroidShellStore:()=>store },
  '../platform/libraryActivity': { libraryMutationBusy:vue.ref(false) }, '../platform/i18n': { translate:key=>key },
  '../platform/actionDialog': { askAction:async()=> 'confirm' }, '../platform/undo': {}, '../platform/undoMessages': {},
 })
 try {
  await cache.loadCacheStatus()
  const old = cache.loadCacheStatus(false)
  for (let i=0;i<4;i++) await Promise.resolve()
  assert.equal(rowsReads, 2)
  const removal = useLibraryManagement().deleteCachedTrack(song)
  // The original code finishes the mutation without issuing a replacement read.
  const next = await Promise.race([enteredFreshRead.promise.then(()=> 'refresh'), removal.then(()=> 'removal')])
  assert.equal(next, 'refresh')
  oldRows.resolve([{ ...song, id: 2 }]); await old
  assert.equal(cache.cachedTracks.value[0]?.id, 1, 'The invalidated scan cannot apply new rows')
  const duplicate = cache.loadCacheStatus(false) // The obsolete read must not release the current in-flight marker.
  assert.equal(statusReads, 3)
  freshUsage.resolve(afterDelete)
  assert.equal(await removal, true)
  await duplicate
  assert.equal(cache.cacheStatus.value.usedBytes, 0)
  assert.equal(cache.cachedTracks.value.length, 0)
 } finally { oldRows.resolve([song]); freshUsage.resolve(afterDelete); dispose() }
})


test('a usage-only refresh keeps any audio rows already requested, then falls back to status only', async () => {
 const oldRows = deferred()
 let rowsReads = 0, latest = false
 const { cache, dispose } = cacheFixture({
  getCacheStatus: async () => latest ? afterDelete : beforeDelete,
  getCachedTracks: async () => ({ tracks: ++rowsReads === 2 ? await oldRows.promise : latest ? [] : [song] }),
 })
 try {
  await cache.loadCacheStatus()
  const old = cache.loadCacheStatus(false)
  for (let i=0;i<4;i++) await Promise.resolve()
  assert.equal(rowsReads, 2)
  latest = true
  await cache.refreshCacheAfterMutation(false)
  assert.equal(cache.cachedTracks.value.length, 0, 'Superseding a rows read must not make its requester wait for the next poll')
  oldRows.resolve([song]); await old
  await cache.refreshCacheAfterMutation(false)
  assert.equal(cache.cachedTracks.value.length, 0)
  assert.equal(rowsReads, 3, 'A standalone usage-only refresh still skips audio rows')
 } finally { oldRows.resolve([song]); dispose() }
})
