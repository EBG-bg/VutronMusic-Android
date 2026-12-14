const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')

// Real app with an isolated native bridge. No account or network requests.
async function run() {
  const { createServer } = await import('vite')
  const server = await createServer({
    root: path.resolve(__dirname, '..'),
    cacheDir: 'node_modules/.vite-library-interactions',
    server: { host: '127.0.0.1', port: 5188 },
    logLevel: 'error',
    optimizeDeps: { entries: ['tests/fixtures/features.html'] },
    plugins: [
      {
        name: 'library-fixture',
        enforce: 'pre',
        transform(_code, id) {
          if (id.replaceAll('\\', '/').endsWith('/src/platform/vutronPlugin.ts'))
            return "export { vutronPlugin } from '/tests/fixtures/features-native.mock.js'"
        },
      },
    ],
  })
  let browser
  try {
    await server.listen()
    browser = await chromium.launch({ headless: true })
    const page = await browser.newPage({
      viewport: { width: 360, height: 640 },
      isMobile: true,
      hasTouch: true,
    })
    const issues = []
    const get = (fn, arg) => page.evaluate(fn, arg)
    const locate = (selector) => page.locator(selector)
    const click = (selector) => locate(selector).first().click()
    const delay = (ms) => page.waitForTimeout(ms)
    const nav = async (tab) => {
      await get((t) => window.featureHarness.store.navigateTo(t), tab)
      await delay(440)
    }
    page.on('pageerror', (error) => issues.push(error.message))
    await page.route('**/*', (route) =>
      new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
    )
    await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/features.html', {
      waitUntil: 'domcontentloaded',
    })
    await page.waitForFunction(() => window.featureReady)
    await delay(400)

    await get(async () => {
      const { vutronPlugin } = await import('/src/platform/vutronPlugin.ts')
      const { store, backend } = window.featureHarness
      store.stopPlaybackPolling()
      store.error = ''
      vutronPlugin.saveDesktopExporter = async () => ({ saved: true })
      window.fixtureImports = 0
      store.importLocalPlaylist = async () => {
        window.fixtureImports++
      }
      store.homeData.playlists = [
        { id: 11, name: 'First' },
        { id: 12, name: 'Second' },
      ]
      store.playback.track = { id: 61, name: 'Test', artists: ['Artist One', 'Two'], artistIds: [110, 220] }
      vutronPlugin.getEntityTracks = async () => ({ tracks: [] })
      backend.setCommentCount(80)
      const prefs = await import('/src/platform/interfacePreferences.ts')
      prefs.floatingNavigation.value = true
      document.documentElement.dataset.theme = 'dark'
    })
    await get(() => {
      const s = window.featureHarness.store
      window.miniEvents = []
      s.resume = () => { window.miniEvents.push('resume'); s.playback.playing = true }
      s.pause = () => { window.miniEvents.push('pause'); s.playback.playing = false }
      s.playAdjacent = (step) => { window.miniEvents.push(step) }
    })
    await locate('.mini-action').tap()
    await locate('.mini-action [data-original-icon=pause]').waitFor()
    await locate('.mini-action').tap()
    await locate('.mini-next').tap()
    assert.deepEqual(await get(() => window.miniEvents), ['resume', 'pause', 1])
    await locate('.mini-queue').tap()
    await locate('.queue-panel').waitFor()
    await page.keyboard.press('Escape')
    await locate('.queue-panel').waitFor({ state: 'detached' })
    assert.equal(await get(() => window.featureHarness.store.activeTab), 'home')
    await locate('.mini-open').tap()
    await locate('.player-page').waitFor()
    await delay(440)
    await nav('home')
    assert.equal(await locate('.hero-placeholder').count(), 0)
    await click('.playlist-filter-toggle')
    await locate('.home-section input').fill('seco')
    await delay(130)
    assert.equal(await locate('[data-home-shelf=playlists] > *').count(), 1)
    await nav('player')
    await click('.player-artists button:nth-of-type(2)')
    await delay(490)
    assert.equal(await get(() => window.featureHarness.store.selectedEntity?.id), 220)
    console.log('filter and artist passed')
    await nav('player')
    await click('.player-action-row button:last-child')
    await locate('.comment-row').first().waitFor()
    await delay(600)
    const checkJump = async (area, btn, y) => {
      await locate(area).evaluate((el, y) => {
        el.scrollTop = y
      }, y)
      await delay(380)
      const from = await locate(area).evaluate((el) => el.scrollTop)
      await click(btn)
      await delay(980)
      const top = await locate(area).evaluate((el) => el.scrollTop)
      await click(btn)
      await delay(980)
      const to = await locate(area).evaluate((el) => el.scrollTop)
      console.log('return', area, from, top, to)
      assert.ok(from > 500)
      assert.equal(top, 0)
      assert.ok(Math.abs(from - to) < 3)
    }
    await checkJump('.comments-sheet', '.comments-sheet .scroll-return', 1800)
    await page.setViewportSize({ width: 360, height: 330 })
    await locate('.comment-composer textarea').focus()
    await delay(460)
    assert.ok(
      await get(() =>
        ['.comment-composer textarea', '.comment-composer button'].every((selector) => {
          const box = document.querySelector(selector).getBoundingClientRect()
          return box.top >= 0 && box.bottom <= innerHeight && box.right <= innerWidth
        }),
      ),
    )
    await page.setViewportSize({ width: 360, height: 640 })
    await page.keyboard.press('Escape')
    await delay(400)
    await get(() => {
      const store = window.featureHarness.store
      const tracks = Array.from({ length: 420 }, (_, i) => ({
        id: i + 1,
        name: 'Queue ' + (i + 1),
        artists: ['Artist'],
      }))
      store.playbackQueue = { tracks, upNext: tracks.slice(0, 55), index: 245, mode: 0 }
      store.queueOpen = true
    })
    await delay(800)
    const delta = () =>
      get(() => {
        const area = document.querySelector('.queue-scroll').getBoundingClientRect(),
          row = document.querySelector('.queue-row.current')?.getBoundingClientRect()
        return row ? area.y + area.height / 2 - (row.y + row.height / 2) : 999
      })
    console.log('initial queue distance', await delta())
    assert.ok(Math.abs(await delta()) < 8)
    await checkJump('.queue-scroll', '.queue-panel .scroll-return', 1130)
    await click('.queue-panel > header .icon-button')
    await delay(400)
    await get(() => {
      window.featureHarness.store.queueOpen = true
    })
    await delay(470)
    const restored = await locate('.queue-scroll').evaluate((e) => e.scrollTop)
    console.log('insert restoration', restored)
    assert.ok(Math.abs(restored - 1130) < 3)
    await click('.queue-locate')
    await delay(620)
    console.log('locate queue distance', await delta())
    assert.ok(Math.abs(await delta()) < 8)
    await page.keyboard.press('Escape')
    await delay(500)
    await click('.sidebar-toggle')
    await delay(390)
    await click('.desktop-import')
    await delay(500)
    await click('.tool-links button')
    assert.ok(await locate('.import-guide [role=status]').count())
    await locate('.import-guide input').check()
    await click('.import-guide .primary-button')
    await delay(430)
    await click('.sidebar-toggle')
    await delay(420)
    await click('.desktop-import')
    await delay(490)
    assert.equal(await get(() => window.fixtureImports), 2)
    console.log('import passed')
    await get(async () => {
      const { vutronPlugin: native } = await import('/src/platform/vutronPlugin.ts')
      const store = window.featureHarness.store
      store.stopPlaybackPolling()
      store.playback.track = { id: 61, name: 'Recording', artists: ['Artist'], duration: 60000 }
      const counters = (window.choiceTest = { loads: 0, online: 0, saved: [] })
      native.localAudioChoice = async (args) => {
        if (args.localKey !== undefined) counters.saved.push(args.localKey)
        return { localKey: counters.saved.at(-1) || '', target: 'test-target' }
      }
      native.getLocalMusicIndex = async () => {
        counters.loads++
        return {
          tracks: Array.from({ length: 160 }, (_, i) => ({
            localKey: 'key' + i,
            localUri: 'content://index/file' + i,
            artists: ['Artist'],
            id: i + 1000,
            name: 'Device ' + i,
            localFileName: 'Recording ' + i + '.flac',
            duration: 60000,
          })),
        }
      }
      native.getTrackSourceMatches = async ({ trackId }) => {
        if (trackId !== 61) throw Error('local ID used as remote')
        counters.online++
        return {
          matches: [
            { source: 'netease', name: 'Recording', artists: ['Artist'], duration: 60000, bitrate: 320 },
          ],
          override: '',
        }
      }
    })
    await nav('player')

    const choose = '.track-action-options button:has([data-original-icon="search"])'
    await click('[data-track-menu-button]')
    await click(choose)
    await locate('.track-source-candidates button').first().waitFor()
    assert.equal(await get(() => window.choiceTest.loads), 0)
    await click('.source-tabs button:last-child')
    await locate('.track-source-sheet input[type=search]').fill('Device 139')
    await click('.local-choice-list .track-source-candidate')
    await click('.track-source-actions .secondary-button')
    await locate('.track-source-sheet').waitFor({ state: 'detached' })
    assert.deepEqual(await get(() => window.choiceTest.saved), ['key139'])
    await click(choose)
    await locate('.local-choice-list .selected').first().waitFor()
    await click('.track-source-actions .text-button')
    await locate('.track-source-sheet').waitFor({ state: 'detached' })
    assert.deepEqual(await get(() => window.choiceTest.saved), ['key139', ''])
    await click('.track-action-menu header button')
    await get(() => {
      const store = window.featureHarness.store
      store.playback.track = { id: 987, localUri: 'content://test/song', name: 'Device', artists: ['Artist'] }
      store.playback.trackId = 987
    })
    await click('[data-track-menu-button]')
    await click(choose)
    await locate('.local-choice-list .track-source-candidate').first().waitFor()
    assert.equal(await locate('.source-tabs').count(), 0)
    assert.equal(await get(() => window.choiceTest.online), 1)
    await page.keyboard.press('Escape')
    await locate('.track-source-sheet').waitFor({ state: 'detached' })
    await click('.track-action-menu header button')
    console.log('Local and online source choices passed')

    await get(async () => {
      const { vutronPlugin } = await import('/src/platform/vutronPlugin.ts')
      const store = window.featureHarness.store
      store.homeData.dailyTracks = [{ id: 77, name: 'One song', artists: ['Artist'] }]
      store.recentSearches = []
      store.updateSearchDraft('')
      window.submissions = []
      vutronPlugin.search = async ({ category, keywords }) => {
        window.submissions.push([category, keywords])
        return { items: [{ id: 77, name: keywords }], count: 1, nextPage: 0 }
      }
    })
    await nav('search')
    await locate('.search-suggestions button').first().tap()
    await locate('.search-track-list .track-row').first().waitFor()
    const field = locate('.remote-search-box input')
    await field.fill('Another draft')
    assert.equal(await locate('.search-track-list .track-row').count(), 0)
    assert.equal(await locate('.search-result-heading').count(), 0)
    await field.fill('')
    await locate('.search-recent button').tap()
    await locate('.search-track-list .track-row').first().waitFor()
    await field.fill('')
    assert.deepEqual(await get(() => window.submissions), [['tracks', 'One song'], ['tracks', 'One song']])
    assert.equal(await locate('.search-recent button').count(), 1)
    await locate('.search-start header .text-button').tap()
    assert.equal(await locate('.search-recent').count(), 0)
    console.log('Mini controls and explicit search history passed')

    await nav('library')
    const grid = locate('.playlist-library .playlist-grid').first()
    await grid.waitFor()
    const assertColumns = async (width, height, expected) => {
      await page.setViewportSize({ width, height })
      assert.equal(await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), expected)
    }
    const chooseColumns = async (choice) => {
      await click('.layout-count-control .app-select-trigger')
      await click('.app-select-options [data-value="' + choice + '"]')
      await locate('.app-select-panel').waitFor({ state: 'detached' })
      assert.equal(await get(() => localStorage.getItem('vutron:playlist-columns')), String(choice))
    }
    await assertColumns(360, 800, 2)
    await assertColumns(768, 1024, 3)
    await assertColumns(1024, 768, 4)
    await assertColumns(1280, 800, 5)
    await chooseColumns(6)
    await assertColumns(320, 720, 6)
    await click('.playlist-toolbar .library-layout-controls > button:nth-of-type(2)')
    await assertColumns(1024, 768, 1)
    await click('.playlist-toolbar .library-layout-controls > button:first-of-type')
    await assertColumns(1024, 768, 6)
    await chooseColumns('auto')
    await assertColumns(1024, 768, 4)
    await assertColumns(360, 800, 2)
    console.log('Playlist count, rotation, list layout and restoring automatic sizing passed')

    await get(async () => {
      const { setAppLocale } = await import('/src/platform/i18n.ts')
      const { fontScale } = await import('/src/platform/interfacePreferences.ts')
      setAppLocale('en')
      fontScale.value = 150
    })
    for (const floating of [false, true]) {
      await get(async (value) => {
        const { floatingNavigation } = await import('/src/platform/interfacePreferences.ts')
        floatingNavigation.value = value
      }, floating)
      for (const [width, height] of [[320, 720], [390, 844], [480, 900], [1024, 768]]) {
        await page.setViewportSize({ width, height })
        const labels = await locate('.bottom-nav small:visible').evaluateAll(nodes =>
          nodes.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent))
        assert.deepEqual(labels, [], 'Clipped labels at ' + width + 'px, floating=' + floating)
        assert.equal(await locate('.bottom-nav small:visible').count(), await locate('.bottom-nav button').count())
        assert.ok(await locate('.library-categories').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      }
    }
    console.log('Large English navigation labels fit fixed and floating navigation')
    assert.deepEqual(issues, [])
  } finally {
    await browser?.close()
    await server.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
