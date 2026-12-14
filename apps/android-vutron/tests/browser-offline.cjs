// Run explicitly with node tests/browser-offline.cjs. Only synthetic data is used.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')

async function main() {
  const { createServer } = await import('vite')
  const app = path.resolve(__dirname, '..')
  const server = await createServer({
    root: app,
    cacheDir: 'node_modules/.vite-offline',
    optimizeDeps: { entries: ['tests/fixtures/offline-library.html'] },
    plugins: [{
      name: 'offline-library-fixture',
      enforce: 'pre',
      transform(_code, id) {
        const file = id.replaceAll('\\', '/')
        if (file.endsWith('/src/platform/vutronPlugin.ts')) return "export { vutronPlugin } from '/tests/fixtures/offline-native.mock.js'"
        if (file.endsWith('/src/plugins/bridge.ts')) return 'export const musicPluginBridge = { async listMusicPlugins() { return { plugins: [] } } }'
      },
    }],
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  })
  let browser
  try {
    await server.listen()
    browser = await chromium.launch({ executablePath: process.env.EDGE_PATH || undefined })
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const issues = []
    page.on('pageerror', error => issues.push(error.message))
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort())
    const evaluate = expression => page.evaluate(expression)
    const ready = async () => {
      await page.waitForFunction(() => window.offlineReady)
      assert.equal(await evaluate('Boolean(window.offlineReady)'), true)
    }
    const click = (selector, label) => page.locator(selector).filter({ hasText: label }).tap()
    const toggleOffline = () => page.getByRole('switch', { name: '手动保持离线' }).tap()
    const waitForLibrary = () => page.locator('.library-categories').waitFor()
    await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/offline-library.html')
    await ready()
    assert.equal(await evaluate('window.offlineHarness.store.loggedIn'),true)
    assert.equal(await evaluate('window.offlineHarness.store.profile.nickname'),'Saved account')
    assert.equal(await evaluate('window.offlineHarness.store.error'),'')
    await evaluate("window.offlineHarness.store.navigateTo('library')")
    await waitForLibrary()
    await click('.library-categories button', '本机音乐')
    await page.locator('[data-playlist-key="bundle:test"] .playlist-card').waitFor()
    assert.ok(await evaluate("document.querySelector('.library-mode-description').textContent.includes('手机文件夹')"))
    assert.ok(await evaluate("document.body.textContent.includes('Phone song')&&document.body.textContent.includes('Imported songs')"))
    await click('[data-playlist-key="bundle:test"] .playlist-card', 'Imported songs')
    await page.getByText('Imported song', { exact: true }).first().waitFor()
    assert.ok(await evaluate("document.body.textContent.includes('Imported song')"))
    await evaluate('window.offlineHarness.store.navigateBack()')
    await waitForLibrary()
    await click('.library-categories button', '缓存与离线')
    await page.getByRole('button', { name: '删除离线歌单 Cached list', exact: true }).tap()
    await page.locator('.action-dialog').waitFor()
    assert.equal(await evaluate('window.offlineHarness.store.selectedPlaylist'),undefined)
    assert.ok(await evaluate("document.querySelector('.action-dialog').textContent.includes('已缓存的音频')"))
    await page.locator('.action-dialog [data-default-action]').tap()
    await page.waitForFunction(() => !window.offlineHarness.store.cachedPlaylists.some(row => row.id === 71))
    assert.equal(await evaluate('window.offlineHarness.store.cachedPlaylists.some(row=>row.id===71)'),false)
    assert.equal(await evaluate('window.offlineHarness.store.cachedTracks.length'),1)
    assert.equal(await evaluate('window.offlineHarness.store.playbackQueue.tracks.length'),1)
    assert.equal(await evaluate('window.offlineHarness.backend.counts.deleteCachedPlaylist'),1)
    await page.reload()
    await ready()
    assert.equal(await evaluate('window.offlineHarness.store.profile.userId'),7)
    assert.equal(await evaluate('window.offlineHarness.store.cachedPlaylists.some(row=>row.id===71)'),false)
    assert.equal(await evaluate('window.offlineHarness.store.cachedTracks.length'),1)
    await evaluate('window.offlineHarness.backend.setConnected(false)')
    await waitForLibrary()
    await page.locator('.library-categories button.selected').filter({ hasText: '缓存与离线' }).waitFor()
    assert.equal(await evaluate('window.offlineHarness.store.localOnly'),true)
    assert.equal(await evaluate('window.offlineHarness.store.manualLocalOnly'),false)
    assert.equal(await evaluate('window.offlineHarness.store.loggedIn'),true)
    assert.ok(await evaluate("document.body.textContent.includes('现在没连上网')"))
    assert.equal(await evaluate("document.querySelector('.library-categories button.selected').textContent"), '缓存与离线')
    await evaluate('window.offlineHarness.backend.setConnected(true)')
    assert.equal(await evaluate('window.offlineHarness.store.onlineAvailable'),true)
    assert.equal(await evaluate('window.offlineHarness.backend.counts.createQrLogin||0'),0)
    assert.equal(await evaluate('window.offlineHarness.backend.counts.loginWithCookie||0'),0)
    await evaluate("window.offlineHarness.store.navigateTo('settings')")
    await toggleOffline()
    await page.waitForFunction(() => window.offlineHarness.store.manualLocalOnly)
    await evaluate('window.offlineHarness.backend.setConnected(false)')
    await evaluate('window.offlineHarness.backend.setConnected(true)')
    assert.equal(await evaluate('window.offlineHarness.store.manualLocalOnly'),true)
    assert.equal(await evaluate('window.offlineHarness.store.onlineAvailable'),false)
    assert.ok(await evaluate("document.querySelector('.account-settings').textContent.includes('Saved account')"))
    await page.reload()
    await ready()
    assert.equal(await evaluate('window.offlineHarness.store.manualLocalOnly'),true)
    assert.equal(await evaluate('window.offlineHarness.store.loggedIn'),true)
    assert.equal(await evaluate('window.offlineHarness.backend.counts.getPlaylists||0'),0)
    await evaluate("window.offlineHarness.store.navigateTo('settings')")
    await toggleOffline()
    await page.waitForFunction(() => window.offlineHarness.store.onlineAvailable)
    assert.equal(await evaluate('window.offlineHarness.store.onlineAvailable'),true)
    await page.setViewportSize({ width: 320, height: 740 })
    await evaluate('window.offlineHarness.backend.setConnected(false)')
    await evaluate("window.offlineHarness.store.navigateTo('library')")
    await waitForLibrary()
    assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
    assert.equal(await evaluate('window.offlineHarness.store.error'),'')
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.page-stage')).opacity) >= .99)
    assert.equal(await evaluate("Number(getComputedStyle(document.querySelector('.page-stage')).opacity)>=.99"),true)
    await page.screenshot({ path: path.join(app, '../../_analysis/offline-library.png') })
    assert.deepEqual(issues, [])
    console.log('PASS: real App cache-only deletion/restart, saved account, automatic reconnect, sticky manual mode, imported music labels and 320px layout')
  } finally {
    await browser?.close()
    await server.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
