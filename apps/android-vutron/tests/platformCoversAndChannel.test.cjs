const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const vue = require('vue')

const root = path.resolve(__dirname, '../src')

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
    if (name.endsWith('/i18n')) return { translate: key => key }
    if (name.endsWith('/bridge')) return { musicPluginBridge: {} }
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
    Promise, RegExp, Object, Array, String, Boolean, JSON,
  }, { filename })
  return module.exports
}

test('playlistCoverDraft: untouched draft omits cover and never clears existing cover', () => {
  const mod = loadTs('platform/playlistCoverDraft.ts')
  const customDraft = mod.createCoverDraft({
    pluginId: 'bilibili',
    accountScope: 'bili:u1',
    playlistId: 'fav-1',
    name: 'My Favorites',
    initialCover: 'data:image/jpeg;base64,OLD',
    automaticCover: 'vutron://bilibili-artwork?id=1',
    initialCustomCover: true,
    revision: 3,
  })
  const customSub = mod.resolveCoverSubmission(customDraft)
  assert.equal(customSub.shouldSubmit, false)
  assert.equal(customSub.cover, undefined)
  assert.equal(mod.canRestoreAutoCover(customDraft), true)

  const autoDraft = mod.createCoverDraft({
    playlistId: 'mix-1',
    name: 'Mixed',
    initialCover: 'file:///cache/cover.jpg',
    automaticCover: 'file:///cache/cover.jpg',
    initialCustomCover: false,
    revision: 1,
  })
  const autoSub = mod.resolveCoverSubmission(autoDraft)
  assert.equal(autoSub.shouldSubmit, false)
  assert.equal(autoSub.cover, undefined)
  assert.equal(mod.canRestoreAutoCover(autoDraft), false)
})

test('playlistCoverDraft: pick preview, restore auto, and revert picked draft on initially auto playlist', () => {
  const mod = loadTs('platform/playlistCoverDraft.ts')

  // Case 1: initially custom -> pick new -> submit sends new dataUri -> restore auto -> submit sends ''
  let draft = mod.createCoverDraft({
    pluginId: 'netease',
    accountScope: 'netease:u1',
    playlistId: 'pl-1',
    name: 'Playlist',
    initialCover: 'data:image/jpeg;base64,OLD',
    automaticCover: 'https://example.com/auto.jpg',
    initialCustomCover: true,
    coverSourceContext: { page: 1 },
  })
  draft = mod.applyPickedCover(draft, 'data:image/jpeg;base64,NEW')
  assert.equal(draft.mode, 'custom')
  const customPreview = mod.resolveCoverPreview(draft)
  assert.equal(customPreview.uri, 'data:image/jpeg;base64,NEW')
  assert.equal(customPreview.isCustom, true)
  assert.equal(customPreview.usePluginArtwork, false)
  const pickedSub = mod.resolveCoverSubmission(draft)
  assert.equal(pickedSub.shouldSubmit, true)
  assert.equal(pickedSub.cover, 'data:image/jpeg;base64,NEW')

  draft = mod.applyRestoreAutoCover(draft)
  assert.equal(draft.mode, 'auto')
  const restoredSub = mod.resolveCoverSubmission(draft)
  assert.equal(restoredSub.shouldSubmit, true)
  assert.equal(restoredSub.cover, '')
  const autoPreview = mod.resolveCoverPreview(draft)
  assert.equal(autoPreview.uri, 'https://example.com/auto.jpg')
  assert.equal(autoPreview.isCustom, false)
  assert.equal(autoPreview.usePluginArtwork, true)
  assert.equal(autoPreview.sourceContext.page, 1)

  // Case 2: initially auto -> pick new -> restore auto returns to unchanged (no redundant write)
  let autoOnly = mod.createCoverDraft({
    playlistId: 'mix-2',
    name: 'Mix 2',
    initialCover: '',
    automaticCover: '',
    initialCustomCover: false,
  })
  autoOnly = mod.applyPickedCover(autoOnly, 'data:image/jpeg;base64,DRAFT')
  assert.equal(mod.canRestoreAutoCover(autoOnly), true)
  autoOnly = mod.applyRestoreAutoCover(autoOnly)
  assert.equal(autoOnly.mode, 'unchanged')
  const revertedSub = mod.resolveCoverSubmission(autoOnly)
  assert.equal(revertedSub.shouldSubmit, false)
  assert.equal(revertedSub.cover, undefined)
})

test('playlistCoverDraft: target validity and local artwork scope isolation', () => {
  const mod = loadTs('platform/playlistCoverDraft.ts')
  const snapshot = { pluginId: 'bilibili', accountScope: 'bili:user-a' }

  assert.equal(mod.isCoverTargetValid(snapshot, 'bilibili', 'bili:user-a', true), true)
  assert.equal(mod.isCoverTargetValid(snapshot, 'bilibili', 'bili:user-b', true), false)
  assert.equal(mod.isCoverTargetValid(snapshot, 'other', 'bili:user-a', true), false)
  assert.equal(mod.isCoverTargetValid(snapshot, 'bilibili', 'bili:user-a', false), false)
  // Mixed playlists have no pluginId and stay valid across plugin changes
  assert.equal(mod.isCoverTargetValid({}, undefined, undefined, false), true)

  const plugins = [
    { id: 'bilibili', enabled: true, accountScope: 'bili:user-a' },
    { id: 'disabled-src', enabled: false, accountScope: 'dis:user-1' },
  ]
  // Exact scope match allowed
  assert.equal(mod.canDisplayLocalPluginArtwork('bilibili', 'bili:user-a', plugins), true)
  // Account switch blocks stale data:/file: fast path
  assert.equal(mod.canDisplayLocalPluginArtwork('bilibili', 'bili:user-old', plugins), false)
  // Disabled plugin blocks display
  assert.equal(mod.canDisplayLocalPluginArtwork('disabled-src', 'dis:user-1', plugins), false)
  // Missing plugin or unloaded cache blocks scoped local artwork
  assert.equal(mod.canDisplayLocalPluginArtwork('bilibili', 'bili:user-a', []), false)
  assert.equal(mod.canDisplayLocalPluginArtwork('bilibili', 'bili:user-a', undefined), false)
  // Omitted scope preserves backward compatibility with legacy callers
  assert.equal(mod.canDisplayLocalPluginArtwork('bilibili', undefined, []), true)
  assert.equal(mod.canDisplayLocalPluginArtwork('bilibili', '', undefined), true)
})

test('featureErrors: maps all cover, account change, and bilibili folder limit codes while silencing cancel', () => {
  const errors = loadTs('platform/featureErrors.ts')
  const coverCodes = [
    ['COVER_BUSY', 'mobile.coverErrors.busy'],
    ['COVER_UNSUPPORTED', 'mobile.coverErrors.unsupported'],
    ['COVER_INVALID_TARGET', 'mobile.coverErrors.invalidTarget'],
    ['PLUGIN_ACCOUNT_CHANGED', 'mobile.coverErrors.accountChanged'],
    ['COVER_READ_FAILED', 'mobile.coverErrors.readFailed'],
    ['COVER_INVALID_IMAGE', 'mobile.coverErrors.invalidImage'],
    ['COVER_IMAGE_TOO_LARGE', 'mobile.coverErrors.imageTooLarge'],
    ['COVER_LIMIT', 'mobile.coverErrors.limit'],
    ['COVER_WRITE_FAILED', 'mobile.coverErrors.writeFailed'],
    ['COVER_CLEANUP_FAILED', 'mobile.coverErrors.cleanupFailed'],
  ]
  for (const [code, key] of coverCodes) {
    assert.equal(errors.localizeCoverError(code), key)
    assert.equal(errors.localizePluginError(new Error(code)), key)
    assert.equal(errors.localizeMixedError(`[${code}] detail`), key)
    assert.equal(errors.localizeBilibiliError(`${code}: detail`), key)
  }
  assert.equal(errors.localizeBilibiliError('BILIBILI_FOLDER_LIMIT'), 'mobile.bilibiliErrors.folderLimit')
  assert.equal(errors.localizePluginError('REQUEST_TIMEOUT'), 'mobile.mixedErrors.REQUEST_TIMEOUT')
  assert.equal(errors.localizePluginError('REQUEST_BUSY'), 'mobile.mixedErrors.REQUEST_BUSY')
  assert.equal(errors.localizeCoverError('REQUEST_CANCELLED'), '')
  assert.equal(errors.localizePluginError('REQUEST_CANCELLED'), '')
  assert.equal(errors.localizeMixedError('REQUEST_CANCELLED'), '')
  assert.equal(errors.localizeBilibiliError('REQUEST_CANCELLED'), '')
})

test('useMusicSources: caches registry snapshot and notifies subscribers on account switch', async () => {
  let activeScope = 'bili:u1'
  const api = {
    async listMusicPlugins() {
      return {
        plugins: [{ id: 'bilibili', name: 'Bilibili', enabled: true, accountScope: activeScope, methods: ['userPlaylist'] }],
      }
    },
  }
  const mod = loadTs('plugins/useMusicSources.ts', { '/bridge': { musicPluginBridge: api } })
  const events = []
  const stop = mod.onMusicSourcesChanged(list => events.push(list))
  const loaded = await mod.ensureMusicPluginsLoaded(api)
  assert.equal(loaded[0].accountScope, 'bili:u1')
  assert.equal(mod.getCachedMusicPlugins()[0].accountScope, 'bili:u1')

  activeScope = 'bili:u2'
  mod.notifyMusicSourcesChanged([{ id: 'bilibili', name: 'Bilibili', enabled: true, accountScope: 'bili:u2', methods: ['userPlaylist'] }])
  assert.equal(events.length, 1)
  assert.equal(mod.getCachedMusicPlugins()[0].accountScope, 'bili:u2')

  mod.notifyMusicSourcesChanged()
  assert.equal(mod.getCachedMusicPlugins(), undefined)
  const reloaded = await mod.ensureMusicPluginsLoaded(api)
  assert.equal(reloaded[0].accountScope, 'bili:u2')
  stop()
})

test('UI wiring contracts: update channel gating, artwork scope isolation, and context separation', () => {
  const read = rel => fs.readFileSync(path.join(root, rel), 'utf8')

  const updateSettings = read('components/AppUpdateSettings.vue')
  assert.ok(updateSettings.includes('appUpdateChannelSupported'))
  assert.ok(updateSettings.includes('v-if="appUpdateChannelSupported" class="update-channel-pill"'))
  assert.ok(updateSettings.includes('v-if="appUpdateChannelSupported && setAppUpdateChannel" class="update-channel-block"'))
  assert.ok(updateSettings.includes('v-if="appUpdateChannelSupported"'))
  assert.ok(updateSettings.includes('v-if="appUpdateAvailable && appUpdateInstallAllowed && !update.acknowledgementRequired"'))

  const artwork = read('components/PluginArtwork.vue')
  assert.ok(artwork.includes('accountScope?: string'))
  assert.ok(artwork.includes('canDisplayLocalPluginArtwork'))
  assert.ok(artwork.includes('onMusicSourcesChanged'))
  assert.ok(artwork.includes('accountScope: props.accountScope'))

  const mixedView = read('components/MixedPlaylistView.vue')
  assert.ok(!mixedView.includes('heroCoverTrack'))
  assert.ok(mixedView.includes('playlist.coverUrl && playlist.coverPluginId'))
  assert.ok(mixedView.includes(':account-scope="playlist.coverAccountScope"'))
  assert.ok(mixedView.includes('store.setMixedPlaylistCover'))

  const biliView = read('components/BilibiliLibraryView.vue')
  assert.ok(biliView.includes('coverSourceContext ?? store.selectedBilibiliFavorite.sourceContext'))
  assert.ok(biliView.includes('coverSourceContext ?? fav.sourceContext'))
  assert.ok(biliView.includes('store.setBilibiliFavoriteCover'))

  const pluginView = read('components/PluginLibraryView.vue')
  assert.ok(pluginView.includes('coverSourceContext ?? detail.sourceContext'))
  assert.ok(pluginView.includes('coverSourceContext ?? item.sourceContext'))
  assert.ok(pluginView.includes('library.setPlaylistCover'))
  assert.ok(pluginView.includes('COVER_CLEANUP_FAILED'))

  const locales = ['en.json', 'zh-hans.json', 'zh-hant.json'].map(name => JSON.parse(read(`locales/${name}`)))
  for (const data of locales) {
    assert.ok(data.updatePreview.channelQueryOnly)
    assert.ok(data.bilibiliErrors.folderLimit)
    assert.equal(Object.keys(data.playlistCover).length, 13)
    assert.equal(Object.keys(data.coverErrors).length, 11)
  }
})
