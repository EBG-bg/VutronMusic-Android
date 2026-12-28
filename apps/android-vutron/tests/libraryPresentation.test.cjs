const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const vue = require('vue')
const { parse, compileScript } = require('@vue/compiler-sfc')
const { renderToString } = require('@vue/server-renderer')
const mobileI18n = require('./helpers/i18n.cjs').loadMobileI18n()

function libraryHelpers(cleanup = [], storage = new Map()) {
  const file = path.join(__dirname, '../src/composables/libraryPresentation.ts')
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  vm.runInNewContext(compiled, { module, exports: module.exports, require: () => ({ ...vue, onBeforeUnmount: callback => cleanup.push(callback) }), setTimeout, clearTimeout, localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) } }, { filename: file })
  return module.exports
}

test('two thousand tracks render in batches while the complete source remains available for playback', async () => {
  const scope = vue.effectScope()
  try {
    const { useProgressiveTracks } = libraryHelpers()
    const source = vue.ref(Array.from({ length: 2000 }, (_, id) => ({ id, name: 'Track ' + id })))
    const key = vue.ref('local')
    const page = scope.run(() => useProgressiveTracks(vue.computed(() => source.value), key))
    assert.equal(page.visible.value.length, 80)
    assert.equal(page.hasMore.value, true)
    page.showMore()
    assert.equal(page.visible.value.length, 160)
    assert.equal(source.value.length, 2000)
    assert.equal(source.value[1999].id, 1999)
    key.value = 'different playlist'
    await vue.nextTick()
    assert.equal(page.visible.value.length, 80)
  } finally { scope.stop() }
})

test('returning to a scoped list restores its loaded row count without sharing it with another account or filter', async () => {
  const cleanup=[],api=libraryHelpers(cleanup),scope=vue.effectScope(),source=vue.computed(()=>Array.from({length:500},(_,id)=>({id})))
  const key=vue.ref('account:7/playlist:42/query:/sort:custom')
  const page=scope.run(()=>api.useProgressiveTracks(source,key,key));page.showMore();page.showMore();assert.equal(page.visible.value.length,240)
  key.value='account:8/playlist:42/query:/sort:custom';assert.equal(page.visible.value.length,80)
  key.value='account:7/playlist:42/query:search/sort:custom';assert.equal(page.visible.value.length,80)
  key.value='account:7/playlist:42/query:/sort:custom';assert.equal(page.visible.value.length,240)
  cleanup.forEach(fn=>fn());const restored=scope.run(()=>api.useProgressiveTracks(source,key,key));assert.equal(restored.visible.value.length,240);scope.stop()
})

test('local sorting supports title, artists and albums without mutating the original playlist', () => {
  const { useSortedTracks } = libraryHelpers()
  const source = vue.ref([{ id: 1, name: 'Track 10', artists: ['Beta'], album: 'Z' }, { id: 2, name: 'Track 2', artists: ['Alpha'], album: 'A' }, { id: 3, name: 'Track 1' }])
  const order = vue.ref('title')
  const sorted = useSortedTracks(vue.computed(() => source.value), order)
  assert.deepEqual(Array.from(sorted.value, item => item.id), [3, 2, 1])
  order.value = 'artist'
  assert.deepEqual(Array.from(sorted.value, item => item.id), [2, 1, 3])
  order.value = 'album'
  assert.deepEqual(Array.from(sorted.value, item => item.id), [2, 1, 3])
  assert.deepEqual(source.value.map(item => item.id), [1, 2, 3])
  order.value = 'original'
  assert.equal(sorted.value, source.value)
})

test('local sort preference restores and persists without requiring an account', async () => {
  const scope = vue.effectScope()
  try {
    const storage = new Map([['vutron:local-track-order', 'album']])
    const { useLocalTrackOrder } = libraryHelpers([], storage)
    const order = scope.run(useLocalTrackOrder)
    assert.equal(order.value, 'album')
    order.value = 'artist'
    await vue.nextTick()
    assert.equal(storage.get('vutron:local-track-order'), 'artist')
  } finally { scope.stop() }
})

test('artist sorting computes each artist roster once and invalidates when a roster changes', () => {
  const { useSortedTracks } = libraryHelpers()
  let reads = 0
  const tracks = vue.ref(Array.from({ length: 180 }, (_, id) => {
    const artists = ['Artist ' + (179 - id)]
    return { id, name: 'Track ' + id, get artists() { reads++; return artists } }
  }))
  const order = vue.ref('artist')
  const sorted = useSortedTracks(vue.computed(() => tracks.value), order)
  assert.equal(sorted.value[0].id, 179)
  assert.ok(reads > 0 && reads <= tracks.value.length, 'Repeated comparisons reuse the same artist roster')
  tracks.value[0].artists[0] = 'AAA'
  reads = 0
  assert.equal(sorted.value[0].id, 0)
  assert.ok(reads > 0 && reads <= tracks.value.length, 'Reactive edits invalidate the sort without retaining old keys')
  order.value = 'original'
  assert.equal(sorted.value, tracks.value)
})

test('the actual queue component windows around a deep current track without mounting preceding rows', async () => {
  const store = vue.reactive({
    queueOpen: true, playback: { trackId: 1511, title: 'Currently playing' },
    playbackQueue: { tracks: Array.from({ length: 2000 }, (_, id) => ({ id, name: 'Track ' + id })), upNext: Array.from({ length: 200 }, (_, id) => ({ id, name: 'Inserted ' + id })), index: 1511, mode: 0 }
  })
  function component(filename) {
    const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
    const script = compileScript(descriptor, { id: filename, inlineTemplate: true })
    const code = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
    const module = { exports: {} }
    const load = name => {
      if (name === 'vue') return vue
      if (name === '@lucide/vue') return require(name)
      if (name === '../stores/androidShell') return { useAndroidShellStore: () => store }
      if (name === '../composables/libraryPresentation') return libraryHelpers()
      if (name === '../composables/windowedTracks' || name === '../composables/scrollMotion') {
        const helper = { exports: {} }
        const source = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../src/composables', path.basename(name) + '.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
        vm.runInNewContext(source, { module: helper, exports: helper.exports, require: load })
        return helper.exports
      }
      if (name === '../composables/navigationPreview') return { navigationPreviewKey: Symbol('navigation-preview') }
      if (name === '../platform/actionDialog') return { actionDialog: vue.shallowRef() }
      if (name === '../platform/motion') return { reducedMotion: vue.ref(false) }
      if (name === '../composables/sheetDrag') {
        const helper = { exports:{} }
        const source = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../src/composables/sheetDrag.ts'), 'utf8'), { compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022 } }).outputText
        vm.runInNewContext(source, { module:helper, exports:helper.exports, require:name=>name==='vue'?vue:{reducedMotion:vue.ref(false)} })
        return helper.exports
      }
      if (name === '../composables/modalFocus') {
        const helper = { exports: {} }
        const source = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../src/composables/modalFocus.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
        vm.runInNewContext(source, { module: helper, exports: helper.exports, require: () => vue })
        return helper.exports
      }
      if (name.endsWith('OriginalIcon.vue')) return { default: { render: () => vue.h('span') }, __esModule: true }
      if (name.endsWith('.vue')) return { default: component(path.resolve(path.dirname(filename), name)), __esModule: true }
      throw new Error('Unexpected queue dependency: ' + name)
    }
    vm.runInNewContext(code, { module, exports: module.exports, require: load })
    return module.exports.default
  }
  const html = await renderToString(vue.createSSRApp(component(path.resolve(__dirname, '../src/components/PlaybackQueuePanel.vue'))).use(mobileI18n.i18n))
  const renderedRows = (html.match(/class="queue-row(?: current)?"/g) ?? []).length
  assert.ok(renderedRows > 10 && renderedRows < 80)
  assert.match(html, /class="queue-row current"/)
  assert.match(html, /Track 1511/)
  assert.doesNotMatch(html, />Track 0</)
  assert.equal(store.playbackQueue.tracks.length, 2000)
  assert.match(html, /2000 首 ·/)
  assert.equal(store.playbackQueue.upNext.length, 200)
  assert.equal((html.match(/显示更多歌曲/g) ?? []).length, 0)
})

test('search indexes names, all artists and albums and reacts to a library replacement', () => {
  const scope = vue.effectScope()
  try {
    const { useTrackSearch } = libraryHelpers()
    const source = vue.ref([{ id: 1, name: 'Song', artists: ['A', 'Second Artist'], album: 'Live Album' }, { id: 2, name: '另一首歌', artists: ['歌手'] }])
    const query = vue.ref('second artist')
    const matches = scope.run(() => useTrackSearch(vue.computed(() => source.value), query))
    assert.equal(matches.value[0].id, 1)
    query.value = 'live album'
    assert.equal(matches.value[0].id, 1)
    query.value = '另一首'
    assert.equal(matches.value[0].id, 2)
    source.value = []
    assert.equal(matches.value.length, 0)
  } finally { scope.stop() }
})

test('local query changes debounce and pending work is cancelled when the view is disposed', async () => {
  const scope = vue.effectScope(), cleanup = []
  try {
    const { useDebouncedLibraryQuery } = libraryHelpers(cleanup)
    const query = vue.ref('')
    const debounced = scope.run(() => useDebouncedLibraryQuery(query))
    query.value = ' New SONG '
    await vue.nextTick()
    assert.equal(debounced.value, '')
    await new Promise(resolve => setTimeout(resolve, 210))
    assert.equal(debounced.value, 'new song')
    query.value = 'cancelled'
    await vue.nextTick()
    cleanup.forEach(callback => callback())
    await new Promise(resolve => setTimeout(resolve, 210))
    assert.equal(debounced.value, 'new song')
  } finally { scope.stop() }
})
