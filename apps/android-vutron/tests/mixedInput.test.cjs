const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const vue = require('vue')

function loadMixedPlaylistActions(bridge) {
  const filename = path.join(__dirname, '../src/composables/mixedPlaylistActions.ts')
  const source = fs.readFileSync(filename, 'utf8')
  const module = { exports: {} }
  const dependencies = {
    '../plugins/bridge': { musicPluginBridge: bridge },
    '../platform/i18n': { translate: key => key },
    '../platform/featureErrors': { extractErrorCode: () => '', localizeMixedError: String },
    '../stores/androidShell': { useAndroidShellStore: () => ({}) },
  }
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(output, {
    module,
    exports: module.exports,
    require: name => name === 'vue' ? vue : dependencies[name],
    Promise,
  })
  return module.exports
}

const pluginTrack = { id: 'video-1', name: 'Video track', pluginId: 'bilibili' }
const track = { id: 101, name: 'Video track', pluginId: 'bilibili', pluginTrack }

test('resolves a missing plugin account scope from the source registry', async () => {
  let reads = 0
  const actions = loadMixedPlaylistActions({
    async listMusicPlugins() {
      reads++
      return { plugins: [{ id: 'bilibili', accountScope: 'bilibili:account-7' }] }
    },
  })

  const [input] = await actions.mixedInputsFromTracks([track])
  assert.equal(reads, 1)
  assert.equal(input.pluginId, 'bilibili')
  assert.equal(input.accountScope, 'bilibili:account-7')
})

test('keeps the supplied account scope without a registry read', async () => {
  let reads = 0
  const actions = loadMixedPlaylistActions({
    async listMusicPlugins() { reads++; throw new Error('unexpected registry read') },
  })

  const input = await actions.mixedInputFromTrack({ ...track, pluginAccountScope: 'bilibili:account-7' })
  assert.equal(reads, 0)
  assert.equal(input.accountScope, 'bilibili:account-7')
})

test('reports source registry failures instead of dropping plugin tracks', async () => {
  const actions = loadMixedPlaylistActions({
    async listMusicPlugins() { throw new Error('source registry unavailable') },
  })

  await assert.rejects(actions.mixedInputsFromTracks([track]), /source registry unavailable/)
})
