// Run via browser-navigation-regressions.cjs. All account and exit records are fixtures.
const assert = require('node:assert/strict')
const { chromium } = require('@playwright/test')
const { touchDriver, settle, point, navPoint, offset, indicator, screenshot } = require('./browser-main-navigation-touch.cjs')

async function checkSearch(page, session, out) {
  const touch = touchDriver(page, session)
  const search = '.search-page .remote-search-box'
  const category = () => page.evaluate(() => window.featureHarness.store.searchCategory)
  const selected = selector => page.locator(selector).evaluateAll(nodes => nodes.findIndex(n => n.classList.contains('selected')))
  const go = async tab => {
    await page.evaluate(tab => window.featureHarness.store.navigateTo(tab), tab)
    await settle(page, tab)
  }
  const drag = async (selector, dx, { fraction = .5, layer = 'local', cancel = false, hold = 0, shot } = {}) => {
    const start = await point(page, selector, fraction)
    await touch.start(start)
    if (hold) await page.waitForTimeout(hold)
    await touch.move({ x: start.x + dx, y: start.y + 1 })
    const position = await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(resolve))
      const x = selector => parseFloat(getComputedStyle(document.querySelector(selector)).translate) || 0
      const strip = document.querySelector('.search-page .search-categories')
      return { strip: strip && [strip.scrollLeft, strip.clientWidth, strip.scrollWidth],
        primary: x('.page-frame > [data-slide-active]'), local: [...document.querySelectorAll('.swipe-surface[data-swiping]')]
        .map(node => parseFloat(getComputedStyle(node).translate) || 0) }
    })
    assert.ok(Math.abs(position.primary - (layer === 'primary' ? dx : 0)) <= 2, selector + ' ' + JSON.stringify(position))
    assert.equal(position.local.length, layer === 'local' ? 1 : 0, selector + ' ' + JSON.stringify(position))
    if (layer === 'local') assert.ok(Math.abs(position.local[0] - dx) <= 2, selector + ' follows the finger ' + JSON.stringify({ dx, ...position }))
    if (shot) await screenshot(page, out, shot)
    if (cancel) await touch.cancel()
    else await touch.end()
    await settle(page)
  }
  await page.evaluate(async () => {
    const { vutronPlugin: native } = await import('/src/platform/vutronPlugin.ts')
    const s = window.featureHarness.store
    s.stopPlaybackPolling()
    s.searchCategory = 'tracks'
    s.mixedPlaylists = [{ id: 'mixed-1', name: 'Mixed fixture', trackCount: 1 }]
    window.searchClicks = []
    document.addEventListener('click', event => {
      if (event.target.closest('.search-box,.remote-search-box')) window.searchClicks.push(event.target.tagName)
    })
    native.search = async ({ category }) => ({ category, items: [], count: 0, nextPage: 0 })
  })
  await go('search')
  await drag(search + ' input', -112, { shot: 'search-input-held' })
  assert.equal(await category(), 'albums')
  await drag(search + ' > span', 112)
  assert.equal(await category(), 'tracks')
  await drag(search, -110, { fraction: .985, cancel: true })
  await drag(search + ' button', -115)
  assert.equal(await category(), 'albums')
  await drag('.search-page .search-categories', 115)
  assert.equal(await category(), 'tracks')
  assert.deepEqual(await page.evaluate(() => window.searchClicks), [])
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'BODY')
  const setTestFont = async (locale, scale) => {
    await page.evaluate(async ([language, size]) => {
      const { setAppLocale } = await import('/src/platform/i18n.ts')
      const { fontScale } = await import('/src/platform/interfacePreferences.ts')
      setAppLocale(language)
      fontScale.value = size
    }, [locale, scale])
    await settle(page, 'search')
  }
  await page.setViewportSize({ width: 320, height: 720 })
  await setTestFont('en', 150)
  const strip = page.locator('.search-page .search-categories')
  assert.ok(await strip.evaluate(n => n.scrollWidth > n.clientWidth + 2))
  await strip.evaluate(n => {
    window.searchStripScrollEnded = false
    n.addEventListener('scrollend', () => { window.searchStripScrollEnded = true }, { once: true })
  })
  await drag('.search-page .search-categories', -95, { layer: 'none' })
  await page.waitForFunction(() => window.searchStripScrollEnded)
  assert.ok(await strip.evaluate(n => n.scrollLeft > 10))
  assert.equal(await category(), 'tracks')
  await strip.evaluate(n => n.scrollTo({ left: n.scrollWidth, behavior: 'instant' }))
  assert.ok(await strip.evaluate(n => Math.abs(n.scrollLeft + n.clientWidth - n.scrollWidth) <= 1))
  await drag('.search-page .search-categories', -95)
  assert.equal(await category(), 'albums')
  await page.setViewportSize({ width: 390, height: 844 })
  await setTestFont('zh', 100)
  await drag(search + ' input', 115)
  assert.equal(await category(), 'tracks')
  await drag(search + ' input', 120, { layer: 'primary' })
  await settle(page, 'library')
  const library = '.library-categories > button', field = '.library-pane .search-box input'
  assert.equal(await page.locator(library).count(), 4)
  for (const target of [2, 1, 0]) {
    await drag(field, 114)
    assert.equal(await selected(library), target)
  }
  await drag('.library-pane .search-box', -110, { fraction: .99 })
  assert.equal(await selected(library), 1)
  await drag('.library-pane .search-box > span', 110)
  assert.equal(await selected(library), 0)
  assert.deepEqual(await page.evaluate(() => window.searchClicks), [])
  await go('search')
  const input = page.locator(search + ' input')
  await input.tap()
  assert.ok(await input.evaluate(el => document.activeElement === el))
  await session.send('Input.imeSetComposition', { text: 'music', selectionStart: 5, selectionEnd: 5 })
  await drag(search + ' input', -110, { layer: 'none' })
  assert.equal(await category(), 'tracks')
  assert.equal(await input.inputValue(), 'music')
  await session.send('Input.insertText', { text: 'music' })
  await input.evaluate(el => el.setSelectionRange(1, 4))
  await drag(search + ' input', -110, { layer: 'none' })
  assert.deepEqual(await input.evaluate(el => [el.selectionStart, el.selectionEnd]), [1, 4])
  await input.blur()
  await drag(search + ' input', -105, { layer: 'none', hold: 560, cancel: true })
  assert.equal(await category(), 'tracks')
  await input.blur()
  await drag(search + ' button', -110, { cancel: true })
  assert.equal(await page.evaluate(() => window.featureHarness.store.submittedSearch.keywords), '')
  await page.locator(search + ' button').tap()
  await page.waitForFunction(() => window.featureHarness.store.submittedSearch.keywords === 'music')
  await page.evaluate(() => {
    const s = window.featureHarness.store
    s.searchResults = Array.from({ length: 60 }, (_, i) => ({ id: 1000 + i, name: 'Search item ' + i, artists: ['Fixture'] }))
    s.searchCount = 60
    scrollTo(0, 0)
  })
  await page.locator('.search-track-list .track-row').first().waitFor()
  const p = await point(page, search + ' input')
  await touch.start(p)
  await touch.move({ x: p.x + 1, y: Math.max(5, p.y - 105) })
  await touch.end()
  await page.waitForFunction(() => scrollY > 20)
  assert.equal(await category(), 'tracks')
  await page.evaluate(() => scrollTo(0, 0))
  const from = await navPoint(page, 2), to = await navPoint(page, 3), before = await indicator(page)
  await touch.start(from)
  await touch.move({ x: (from.x + to.x) / 2, y: from.y })
  assert.ok((await indicator(page)).x > before.x + 12)
  assert.equal(await offset(page), 0)
  await touch.move(to); await touch.end()
  await settle(page, 'player')
  console.log('PASS search controls, category and single-layer handoff, library modes, tap, IME, selection, hold, vertical scroll, footer')

  await page.evaluate(async () => {
    const { pluginBackend } = await import('/tests/fixtures/music-plugin-native.mock.js')
    const { notifyMusicSourcesChanged } = await import('/src/plugins/useMusicSources.ts')
    pluginBackend.plugins.find(item => item.id === 'fixture').enabled = true
    notifyMusicSourcesChanged(pluginBackend.plugins)
    window.featureHarness.store.selectMusicSource('fixture', 'search')
  })
  await page.locator('.plugin-search-tabs > button').first().waitFor()
  await settle(page, 'search')
  await drag('.plugin-search input', -111)
  assert.equal(await selected('.plugin-search-tabs > button'), 1)
  await page.evaluate(async () => {
    const { pluginBackend } = await import('/tests/fixtures/music-plugin-native.mock.js')
    const { notifyMusicSourcesChanged } = await import('/src/plugins/useMusicSources.ts')
    const bili = { ...pluginBackend.plugins[0], id: 'bilibili', baseId: 'bilibili', enabled: true }
    pluginBackend.plugins.push(bili)
    notifyMusicSourcesChanged(pluginBackend.plugins)
    const s = window.featureHarness.store
    s.bilibiliPlugin = bili
    s.bilibiliFavorites = [{ name: 'Folder', id: '123', trackCount: 1 }]
    s.selectMusicSource('bilibili', 'library')
  })
  await page.locator('.bilibili-page .search-box input').waitFor()
  await settle(page, 'library')
  await drag('.bilibili-page .search-box input', -112, { layer: 'primary' })
  await settle(page, 'search')
  console.log('PASS plugin category and integrated Bilibili filter')
}

async function main() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.EDGE_PATH || chromium.executablePath() })
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
  const page = await context.newPage(), errors = []
  page.on('pageerror', e => errors.push(e.stack || e.message))
  await context.route('**/src/plugins/bridge.ts*', route => route.fulfill({ contentType: 'application/javascript',
    body: "export { musicPluginBridge } from '/tests/fixtures/music-plugin-native.mock.js'" }))
  try {
    await page.goto(new URL('tests/fixtures/features.html', process.env.VUTRON_TEST_BASE_URL).href)
    await page.waitForFunction(() => window.featureReady)
    await checkSearch(page, await context.newCDPSession(page), process.env.VUTRON_TEST_ARTIFACTS)
    assert.deepEqual(errors, [])
  } catch (error) {
    console.error({ errors, ...await page.evaluate(() => ({ tab: window.featureHarness?.store.activeTab,
      category: window.featureHarness?.store.searchCategory, focus: document.activeElement.tagName })) })
    throw error
  } finally { await browser.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
