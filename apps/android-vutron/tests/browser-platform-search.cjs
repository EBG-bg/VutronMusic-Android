// Uses the same Vite bridge fixtures as the navigation checks. No network or account data.
const assert = require('node:assert/strict')
const { chromium, expect } = require('@playwright/test')
const { touchDriver, point, settle, screenshot } = require('./browser-main-navigation-touch.cjs')

async function installFixture() {
  const { vutronPlugin: native } = await import('/src/platform/vutronPlugin.ts')
  const { musicPluginBridge: bridge, pluginBackend } = await import('/tests/fixtures/music-plugin-native.mock.js')
  const { notifyMusicSourcesChanged } = await import('/src/plugins/useMusicSources.ts')
  const s = window.featureHarness.store
  s.stopPlaybackPolling()
  // This fixture focuses on the source selector. Give the shared store an
  // explicit online catalog state so the default local bridge cannot redirect
  // its search tab before the component is exercised.
  s.profile = { userId: 'search-fixture', nickname: 'Search fixture' }
  s.localOnly = false
  const other = pluginBackend.plugins.find(item => item.id === 'fixture')
  other.enabled = true
  const bili = { ...other, id: 'bilibili', baseId: 'bilibili', name: 'Bilibili', accountScope: 'guest', status: 'logout', type: 'library' }
  const remote = { ...other, id: 'remote', baseId: 'remote', name: '云端乐库', accountScope: 'remote-user' }
  pluginBackend.plugins.unshift(remote)
  pluginBackend.plugins.push(bili, { ...other, id: 'local', baseId: 'local', type: 'local' },
    { ...other, id: 'local:instance', baseId: 'local', builtIn: false },
    { ...other, id: 'files', baseId: 'files', type: 'local', builtIn: false })
  const data = window.platformFixture = {
    calls: [], cancelled: [], held: [], playback: [], loggedIn: false, other, bili, remote, fail: '', hold: '', hints: [],
    notify() { notifyMusicSourcesChanged(pluginBackend.plugins) },
    release() { const rows = data.held.splice(0); for (const release of rows) release() },
  }
  const clone = value => JSON.parse(JSON.stringify(value))
  async function read(method, source, requestToken, params, accountScope) {
    const { hold, fail } = data
    data.calls.push({ method, source, requestToken, params: clone(params), accountScope })
    if (hold === source + ':' + method || hold === method) await new Promise(resolve => data.held.push(resolve))
    if (fail === source + ':' + method) { data.fail = ''; throw new Error('REQUEST_TIMEOUT') }
  }
  native.cancelLibraryRead = bridge.cancelLibraryRead = async ({ requestToken }) => {
    data.cancelled.push(requestToken)
    return { cancelled: true }
  }
  const nativeTrack = (id, name, artist, duration) => ({ id, name, artists: [artist], duration })
  const video = (bvid, page = 1, duration = 180000) => ({
    pluginId: 'bilibili', id: bvid + ':p' + page, name: page === 1 ? 'Bell piano ' + bvid : 'Piano part ' + page,
    artists: [{ name: 'Zeta' }], duration, playable: true, sourceContext: { bvid, page, cid: String(300 + page) },
  })
  s.localTracks = [{ ...nativeTrack(77, 'Calm piano', 'Gamma', 20000), localUri: 'content://example.test/77', localKey: 'local-77' }]
  native.searchSuggestions = async ({ requestToken, ...params }) => {
    const suggestions = data.hints
    await read('searchSuggestions', 'netease', requestToken, params)
    return { suggestions }
  }
  native.search = async ({ requestToken, ...params }) => {
    await read('search', 'netease', requestToken, params)
    return { category: params.category, items: [nativeTrack(77, 'Delta piano', 'Beta', 150000)], count: 1, nextPage: 0 }
  }
  bridge.callMusicPlugin = async ({ pluginId, method, requestToken, params = {}, accountScope }) => {
    await read(method, pluginId, requestToken, params, accountScope)
    if (method === 'getAccount') return { code: 200, loggedIn: data.loggedIn, user: data.loggedIn ? { userId: '111', nickname: 'Listener' } : null }
    if (method === 'search' && pluginId === 'bilibili') {
      const first = video('BV1234567890'), second = video('BV1234567891', 1, 45000)
      return { code: 200, data: params.reset ? [first] : [first, second], count: 2,
        sourceContext: { page: params.reset ? 9 : 10, opaque: { cursor: 'keep' }, hasMore: !!params.reset } }
    }
    if (method === 'search' && pluginId === 'remote') return { code: 200, data: [{ pluginId, id: '77', name: 'Calm piano', duration: 20000,
      artists: [{ name: 'Gamma' }], sourceContext: { opaque: { provider: pluginId } } }], count: 1, sourceContext: {} }
    if (method === 'search') return { code: 200, data: [{ pluginId, id: 'BV1234567890:p1', name: 'Amber piano', duration: 88000,
      artists: [{ name: 'Alpha' }], sourceContext: { opaque: { provider: pluginId } } }], count: 1, sourceContext: {} }
    if (method === 'getTrackDetail') return { code: 200, data: [video(params.bvid), video(params.bvid, 2)] }
    if (method === 'userPlaylist') return { code: 200, playlists: [{ id: params.ownerId || '111', name: params.ownerId ? 'Public ' + params.ownerId : 'Own ' + params.visibility,
      trackCount: 3, sourceContext: { ownerId: params.ownerId || '111' } },
    ...params.ownerId ? [{ id: '567890', name: 'Piano', trackCount: 5, sourceContext: { ownerId: params.ownerId } }] : []] }
    if (method === 'getPlaylistDetail') return { code: 200, data: { id: params.id, name: 'Detail ' + params.id, tracks: [], sourceContext: {} } }
    return { code: 200, data: [], count: 0, sourceContext: {} }
  }
  native.playMusicPlugin = async params => {
    data.playback.push({ type: 'play', ...clone(params) })
    const track = { ...nativeTrack(91, params.track.name, 'Zeta', params.track.duration), pluginId: params.pluginId, pluginTrackId: params.track.id }
    native.getPlaybackState = async () => ({ trackId: 91, track, title: track.name, artist: 'Zeta', playing: true, position: 0, duration: track.duration, error: '' })
    return { track }
  }
  native.queueMusicPlugin = async params => {
    data.playback.push({ type: 'queue', ...clone(params) })
    return { tracks: [], index: -1 }
  }
  data.notify()
  s.navigateTo('search')
}

async function check(page, out) {
  const at = selector => page.locator(selector)
  const run = operation => page.evaluate(operation)
  const calls = method => page.evaluate(method => window.platformFixture.calls.filter(call => call.method === method), method)
  const field = at('.search-page .remote-search-box input')
  const submit = () => at('.search-page .remote-search-box button[type=submit]').click()
  const rows = at('[data-platform-row]')
  async function inspect(name) {
    await settle(page)
    await page.waitForFunction(() => document.querySelector('.search-page').getAnimations({ subtree: true })
      .every(animation => animation.effect?.getTiming().iterations === Infinity || animation.playState !== 'running'))
    assert.ok(await run(() => document.documentElement.scrollWidth <= window.innerWidth + 1), name + ' fits the page')
    const results = await at('.platform-result > .track-row').evaluateAll(nodes => nodes.map(node => {
      const rect = node.getBoundingClientRect()
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: window.innerWidth }
    }))
    assert.ok(results.every((box, i) => box.left >= -1 && box.right <= box.width + 1 && (!i || box.top >= results[i - 1].bottom - 1)), JSON.stringify(results))
    await screenshot(page, out, name)
  }
  const order = () => rows.evaluateAll(nodes => nodes.map(row => row.dataset.platformSource))
  const platforms = at('[data-platform-toggle]')
  const toggle = id => at('[data-platform-id="' + id + '"]').click()
  const nav = async (index, tab) => {
    await at('.bottom-nav > button').nth(index).click()
    await settle(page, tab)
  }
  const back = async tab => { await at('.header-back').click(); await settle(page, tab) }
  const touch = touchDriver(page, await page.context().newCDPSession(page))
  async function swipe(selector, distance, tab) {
    const start = await point(page, selector, distance < 0 ? .75 : .45)
    await touch.start(start)
    await touch.move({ x: start.x + distance, y: start.y + 1 })
    await touch.end()
    await settle(page, tab)
  }
  const waitHeld = count => page.waitForFunction(count => window.platformFixture.held.length === count, count)
  const release = () => run(() => { const f = window.platformFixture; f.hold = ''; f.release() })
  const sort = async value => {
    await at('.search-platforms .app-select-trigger').click()
    await at('[role=option][data-value="' + value + '"]').click()
    await expect(at('.app-select-layer')).toHaveCount(0)
  }
  await settle(page, 'search')
  await field.fill('piano')
  await platforms.click()
  await expect(at('[data-platform-id]')).toHaveCount(4)
  assert.deepEqual(await at('[data-platform-id]').evaluateAll(nodes => nodes.map(el => el.dataset.platformId)),
    ['netease', 'plugin:remote', 'plugin:fixture', 'plugin:bilibili'])
  await toggle('plugin:bilibili')
  await toggle('plugin:remote')
  await toggle('plugin:fixture')
  await expect(field).toHaveValue('piano')
  assert.equal((await calls('search')).length, 0)
  await run(() => { window.platformFixture.fail = 'fixture:search' })
  await submit()
  await expect(rows).toHaveCount(3)
  await expect(at('.platform-error')).toHaveCount(1)
  assert.deepEqual((await calls('search')).map(row => row.source).sort(), ['bilibili', 'fixture', 'netease', 'remote'])
  await at('.platform-error button').click()
  await expect(rows).toHaveCount(4)
  assert.deepEqual((await calls('search')).map(row => row.source).sort(), ['bilibili', 'fixture', 'fixture', 'netease', 'remote'])
  assert.deepEqual(await order(), ['netease', 'plugin:remote', 'plugin:fixture', 'plugin:bilibili'])
  await at('[data-platform-up="plugin:bilibili"]').click()
  assert.deepEqual(await order(), ['netease', 'plugin:remote', 'plugin:bilibili', 'plugin:fixture'])
  const platformList = at('.search-platforms .platform-list')
  assert.ok(await platformList.evaluate(element => element.scrollWidth > element.clientWidth + 2), 'platform choices should use a horizontal strip when needed')
  const beforeTab = await run(() => window.featureHarness.store.activeTab)
  await swipe('.search-platforms .platform-choice', -120, 'search')
  assert.equal(await run(() => window.featureHarness.store.activeTab), beforeTab, 'platform strip swipe stays inside the search page')
  assert.ok(await platformList.evaluate(element => element.scrollLeft > 0), 'platform strip swipe should scroll choices')
  await inspect('platform-choices')
  const strip = await platformList.evaluate(list => {
    const bounds = list.getBoundingClientRect(), original = list.scrollLeft
    const choices = Array.from(list.querySelectorAll('.platform-row'), row => {
      list.scrollTo({ left: list.scrollLeft + row.getBoundingClientRect().left - bounds.left, behavior: 'instant' })
      const rect = row.getBoundingClientRect()
      const reachable = [...row.querySelectorAll('button:not(:disabled)')].every(button => {
        const box = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      })
      return { top: rect.top, left: rect.left, right: rect.right, reachable }
    })
    list.scrollTo({ left: original, behavior: 'instant' })
    return { left: bounds.left, right: bounds.right, width: window.innerWidth, choices }
  })
  assert.ok(strip.left >= -1 && strip.right <= strip.width + 1, JSON.stringify(strip))
  assert.equal(strip.choices.length, 4)
  assert.ok(strip.choices.every(choice => Math.abs(choice.top - strip.choices[0].top) <= 2 &&
    choice.left >= strip.left - 1 && choice.right <= strip.right + 1 && choice.reachable), JSON.stringify(strip))
  await platforms.click()
  await sort('title')
  assert.deepEqual(await order(), ['plugin:fixture', 'plugin:bilibili', 'plugin:remote', 'netease'])
  await sort('artist')
  assert.deepEqual(await order(), ['plugin:fixture', 'netease', 'plugin:remote', 'plugin:bilibili'])
  await sort('duration')
  assert.deepEqual(await order(), ['plugin:remote', 'plugin:fixture', 'netease', 'plugin:bilibili'])
  await sort('platform')
  await at('.platform-search-view .load-more-button').click()
  await expect(rows).toHaveCount(5)
  const more = (await calls('search')).at(-1)
  assert.equal(more.source, 'bilibili')
  assert.equal(more.params.page, 9)
  assert.deepEqual(more.params.sourceContext.opaque, { cursor: 'keep' })
  await expect(at('.platform-search-view .load-more-button')).toHaveCount(0)
  await inspect('platform-results')
  console.log('PASS source selection, no auto-submit, scoped failure retry, ordering, sorting, opaque pagination, cross-provider deduplication')

  await field.fill('stale')
  await run(() => { window.platformFixture.hold = 'search' })
  await submit()
  await waitHeld(3)
  await field.fill('')
  const tokens = (await calls('search')).slice(-3).map(item => item.requestToken)
  assert.ok(tokens.every(Boolean))
  assert.deepEqual((await run(() => window.platformFixture.cancelled)).slice(-3).sort(), tokens.sort())
  await release()
  await settle(page)
  await expect(rows).toHaveCount(0)
  assert.equal((await calls('search')).filter(item => item.params.keywords === 'stale').length, 3, 'queued fourth provider was cancelled before dispatch')
  await field.fill('piano')
  await platforms.click()
  await toggle('netease')
  await toggle('plugin:fixture')
  await toggle('plugin:remote')
  await expect(at('[data-platform-id="plugin:bilibili"]')).toBeDisabled()
  await expect(at('[data-platform-id="plugin:bilibili"]')).toHaveAttribute('aria-checked', 'true')
  await platforms.click()
  await expect(at('.bili-search-tools .bili-uid-toggle')).toBeVisible()
  await expect(field).toHaveValue('piano')
  const beforeBili = (await calls('search')).length
  await submit()
  await expect(rows).toHaveCount(1)
  assert.deepEqual(await order(), ['plugin:bilibili'])
  assert.equal((await calls('search')).length, beforeBili + 1)
  assert.equal((await calls('userPlaylist')).length, 0)
  assert.equal((await calls('search')).at(-1).accountScope, 'guest')
  await run(() => { window.platformFixture.fail = 'bilibili:getTrackDetail' })
  await at('[data-result-parts]').click()
  await at('.platform-parts .platform-error button').click()
  const parts = at('.platform-parts [data-platform-row]')
  await expect(parts).toHaveCount(2)
  await inspect('bili-parts')
  for (const action of ['next', 'append']) {
    await parts.nth(1).locator('[data-result-actions]').click()
    await parts.nth(1).locator('[data-result-' + action + ']').click()
  }
  await parts.nth(1).locator('[data-result-play]').click()
  await settle(page, 'player')
  const [next, append, play] = await run(() => window.platformFixture.playback)
  assert.deepEqual([next.action, append.action], ['next', 'append'])
  assert.ok([next, append, play].every(entry => entry.pluginId === 'bilibili' && entry.accountScope === 'guest'))
  assert.deepEqual(play.queue.map(t => t.id), ['BV1234567890:p1', 'BV1234567890:p2'])
  for (const t of [next.tracks[0], append.tracks[0], play.track]) assert.deepEqual(t.sourceContext, { bvid: 'BV1234567890', page: 2, cid: '302' })
  await back('search')
  await expect(rows).toHaveCount(1)
  console.log('PASS cancellation, guest Bilibili keyword → video → parts → queue and play bridge')

  const uid = at('.bili-uid-form input')
  const owner = at('.bili-owner-banner')
  const lookup = async text => {
    if (!await uid.isVisible()) await at('.bili-uid-toggle').click()
    await uid.fill(text)
    await at('.bili-uid-form button[type=submit]').click()
  }
  await page.setViewportSize({ width: 390, height: 700 })
  await run(() => { window.featureHarness.store.queueNotice = '' })
  await lookup('1234')
  await settle(page, 'library')
  await expect(owner).toContainText('1234')
  await expect(uid).toHaveValue('1234')
  await expect(at('.bili-account-card, .bili-history, .bili-vis-tabs')).toHaveCount(0)
  const folder = at('[data-folder-id="1234"]')
  await expect(folder).toBeVisible()
  await expect(at('.mini-player')).toBeVisible()
  const geometry = await folder.evaluate(element => {
    const first = element.getBoundingClientRect()
    const mini = document.querySelector('.mini-player').getBoundingClientRect()
    return { top: first.top, bottom: first.bottom, miniTop: mini.top, hit: element.contains(document.elementFromPoint(first.x + first.width / 2, first.y + first.height / 2)) }
  })
  assert.ok(geometry.top > 0 && geometry.bottom <= geometry.miniTop && geometry.hit, JSON.stringify(geometry))
  console.log('PASS 390x700 guest first folder above mini-player', geometry)
  await screenshot(page, out, 'bili-owner-700')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(at('.bili-controls button.bili-uid-toggle')).toHaveCount(0)
  await screenshot(page, out, 'bili-owner-guest')
  await at('[data-folder-id="1234"]').click()
  await expect(at('.bili-folder-hero')).toContainText('Detail 1234')
  await back('library')
  await expect(owner).toBeVisible()
  await uid.fill('')
  await expect(owner).toHaveCount(0)
  await expect(at('[data-folder-id="1234"]')).toHaveCount(0)
  await expect(at('.bili-account-card, .bili-history')).toHaveCount(2)
  await at('.bili-controls label.bili-uid-toggle').click()
  await expect(uid).toBeFocused()
  await uid.blur()
  await back('search')
  await lookup('1234')
  await settle(page, 'library')
  await nav(0, 'home')
  await expect(owner).toHaveCount(0)
  await expect(uid).toHaveValue('')
  await expect(at('.bili-account-card')).toBeVisible()
  await lookup('2345')
  await settle(page, 'library')
  await expect(owner).toContainText('2345')
  await nav(4, 'settings')
  await expect(at('.settings-page')).toBeVisible()
  await nav(1, 'library')
  await expect(owner).toContainText('2345')
  await swipe('.bili-uid-form input', -115, 'search')
  await expect(field).toBeVisible()
  await swipe('.search-page .remote-search-box input', 115, 'library')
  await expect(owner).toContainText('2345')
  await uid.fill('')
  await expect(owner).toHaveCount(0)
  console.log('PASS guest UID label, single back after clearing, Home root, Settings, swipes in both directions')
  await lookup('5678')
  await expect(owner).toContainText('5678')
  await back('library')
  await expect(owner).toHaveCount(0)
  await lookup('5678')
  await expect(owner).toContainText('5678')
  await nav(1, 'library')
  await expect(owner).toHaveCount(0)
  await nav(2, 'search')
  await run(() => { window.platformFixture.hold = 'userPlaylist' })
  await lookup('999')
  await waitHeld(1)
  await uid.fill('')
  const lastUid = (await calls('userPlaylist')).at(-1)
  assert.ok((await run(() => window.platformFixture.cancelled)).includes(lastUid.requestToken))
  await release()
  await settle(page, 'search')
  assert.equal(await run(() => window.featureHarness.store.bilibiliOwnerId), '')
  await run(() => { window.platformFixture.hold = 'userPlaylist' })
  await lookup('888')
  await waitHeld(1)
  await nav(3, 'player')
  await release()
  await settle(page, 'player')
  assert.equal(await run(() => window.featureHarness.store.bilibiliOwnerId), '')
  await nav(2, 'search')
  await run(() => { window.platformFixture.fail = 'bilibili:userPlaylist' })
  await lookup('777')
  await expect(at('.bili-search-info [role=alert]')).toBeVisible()
  await expect(uid).toHaveValue('777')
  await run(() => { window.platformFixture.loggedIn = true })
  await lookup('777')
  await settle(page, 'library')
  await expect(owner).toContainText('777')
  await at('.bili-vis-tabs button').last().click()
  await expect(owner).toHaveCount(0)
  await expect(at('[data-folder-id="111"]')).toContainText('Own private')
  await lookup('987')
  await expect(owner).toContainText('987')
  await owner.locator('button').click()
  await expect(at('[data-folder-id="111"]')).toContainText('Own all')
  assert.equal(await run(() => window.featureHarness.store.bilibiliOwnerId), '')
  console.log('PASS public UID, folder/detail back, clear, root, guest exit, stale replies after edit and navigation, retry, private and own tabs')

  await nav(2, 'search')
  await field.fill('private query')
  await run(() => { window.platformFixture.hold = 'search' })
  await submit()
  await waitHeld(1)
  await run(() => {
    const f = window.platformFixture
    f.bili.accountScope = 'second-account'
    f.notify()
  })
  await release()
  await expect(field).toHaveValue('')
  await expect(rows).toHaveCount(0)
  await field.fill('piano')
  await submit()
  await expect(rows).toHaveCount(1)
  assert.equal((await calls('search')).at(-1).accountScope, 'second-account')
  await run(() => { window.featureHarness.store.networkConnected = false })
  await settle(page)
  await expect(rows).toHaveCount(0)
  await expect(field).toHaveValue('')
  await expect(platforms).toHaveCount(0)
  await expect(at('[data-platform-id]')).toHaveCount(0)
  const beforeOffline = (await calls('search')).length
  await field.fill('piano')
  await submit()
  await expect(rows).toHaveCount(1)
  assert.deepEqual(await order(), ['local'])
  await expect(rows).toContainText('Calm piano')
  assert.equal((await calls('search')).length, beforeOffline)
  await run(() => { window.featureHarness.store.networkConnected = true })
  await expect(platforms).toBeVisible()
  await expect(rows).toHaveCount(0)
  await expect(field).toHaveValue('')
  assert.equal((await calls('search')).length, beforeOffline)
  console.log('PASS account and offline isolation, stale result rejection, offline local search')
}

async function runSearchFixture(checks) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.EDGE_PATH || chromium.executablePath() })
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
  const page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.stack || error.message))
  await context.route(/^https?:\/\//, route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort('blockedbyclient'))
  await context.route('**/src/platform/vutronPlugin.ts*', route => route.fulfill({ contentType: 'application/javascript', body: "export { vutronPlugin } from '/tests/fixtures/features-native.mock.js'" }))
  await context.route('**/src/plugins/bridge.ts*', route => route.fulfill({ contentType: 'application/javascript',
    body: "export { musicPluginBridge } from '/tests/fixtures/music-plugin-native.mock.js'" }))
  const out = process.env.VUTRON_TEST_ARTIFACTS
  try {
    for (const verify of checks) {
      await page.goto(new URL('tests/fixtures/features.html', process.env.VUTRON_TEST_BASE_URL).href)
      await page.waitForFunction(() => window.featureReady)
      page.setDefaultTimeout(10000)
      await page.evaluate(installFixture)
      await verify(page, out)
    }
    assert.deepEqual(errors, [])
  } catch (error) {
    await screenshot(page, out, 'platform-failure')
    console.error({ errors, ...await page.evaluate(() => ({ tab: window.featureHarness?.store.activeTab,
      source: window.featureHarness?.store.activeMusicSourceId, visible: document.body.innerText.slice(0, 400) })) })
    throw error
  } finally { await browser.close() }
}
module.exports = { installFixture, runSearchFixture }
if (require.main === module) runSearchFixture([check, require('./browser-search-suggestions.cjs').checkSuggestions])
  .catch(error => { console.error(error); process.exitCode = 1 })
