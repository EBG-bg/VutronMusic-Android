// Exercise the real search forms. All bridge data is synthetic, including delayed replies.
const assert = require('node:assert/strict')
const { expect } = require('@playwright/test')
const { settle } = require('./browser-main-navigation-touch.cjs')

async function checkSuggestions(page) {
  const field = page.locator('.search-page .remote-search-box input')
  const hints = page.locator('.search-page .search-hints button')
  const toolbar = page.locator('[data-platform-toggle]')
  const toggle = id => page.locator('[data-platform-id="' + id + '"]').click()
  const calls = (method = 'searchSuggestions') => page.evaluate(method => window.platformFixture.calls.filter(item => item.method === method), method)
  const set = values => page.evaluate(values => { Object.assign(window.platformFixture, values) }, values)
  const held = async query => {
    await set({ hold: 'searchSuggestions', hints: [query + ' 过期'] })
    await field.fill(query)
    await page.waitForFunction(() => window.platformFixture.held.length === 1)
    const last = (await calls()).at(-1)
    assert.equal(last.params.keywords, query)
    return last.requestToken
  }
  const release = async token => {
    const cancelled = await page.evaluate(() => {
      const f = window.platformFixture
      f.hold = ''
      f.release()
      return f.cancelled
    })
    assert.equal(cancelled.filter(id => id === token).length, 1, token)
    await expect(hints.filter({ hasText: '过期' })).toHaveCount(0)
  }
  await settle(page, 'search')
  await page.evaluate(() => {
    const s = window.featureHarness.store
    s.recentSearches = ['周深', '周杰伦 现场版']
    s.homeData.dailyTracks = [{ id: 8, name: '周末', artists: ['周传雄'] }]
    s.updateSearchDraft('恢复草稿')
    window.platformFixture.hints = ['周深', '周杰伦', '周杰伦　现场版', '周兴哲', '周末', '周传雄', '周一']
  })
  await expect(field).toHaveValue('恢复草稿')
  await field.fill('')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'zhou', selectionStart: 4, selectionEnd: 4 })
  await page.waitForTimeout(300)
  assert.equal((await calls()).length, 0)
  await expect(hints).toHaveCount(0)
  assert.equal(await page.evaluate(() => window.featureHarness.store.searchKeywords), '')
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 2000))
  await cdp.send('Input.insertText', { text: '周' })
  await page.clock.runFor(249)
  assert.equal((await calls()).length, 0)
  await page.clock.runFor(1)
  assert.deepEqual((await calls()).map(row => row.params), [{ keywords: '周' }])
  await page.clock.resume()
  await expect(hints).toHaveText(['周深', '周杰伦 现场版', '周杰伦', '周兴哲', '周末', '周传雄'])
  await expect(hints.locator('mark')).toHaveCount(6)
  await page.setViewportSize({ width: 320, height: 720 })
  await page.evaluate(() => document.documentElement.style.setProperty('--ui-font-scale', '1.5'))
  const layout = await page.locator('.search-page .search-categories').evaluate(strip => ({
    overflow: strip.scrollWidth - strip.clientWidth,
    gap: document.querySelector('.search-hints').getBoundingClientRect().top - strip.getBoundingClientRect().bottom,
    buttons: [...strip.querySelectorAll('button')].map(el => [el.offsetWidth, el.offsetHeight]),
  }))
  assert.equal(layout.buttons.length, 5)
  assert.ok(layout.overflow <= 1 && layout.gap >= 0 && layout.buttons.every(([w, h]) => w >= 44 && h >= 44), JSON.stringify(layout))
  console.log('PASS 320px at 150% Chinese categories', JSON.stringify(layout))
  await page.evaluate(() => document.documentElement.style.removeProperty('--ui-font-scale'))
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal((await calls('search')).length, 0)
  await hints.nth(2).tap()
  await expect(field).toHaveValue('周杰伦')
  await expect(hints).toHaveCount(0)
  await expect(page.locator('.search-track-list .track-row')).toHaveCount(1)
  assert.deepEqual((await calls('search')).map(row => [row.source, row.params.keywords]), [['netease', '周杰伦']])
  assert.equal((await calls()).length, 1)
  assert.equal(await page.evaluate(() => window.featureHarness.store.recentSearches[0]), '周杰伦')
  console.log('PASS Chinese IME, 249/250 ms boundary, history and hint deduplication, one tap → one search')

  await set({ fail: 'netease:searchSuggestions' })
  await field.fill('pia')
  await page.waitForFunction(() => !window.platformFixture.fail)
  await expect(hints).toHaveText(['Delta piano'])
  await set({ fail: 'netease:searchSuggestions' })
  await field.fill('周')
  await page.waitForFunction(() => !window.platformFixture.fail)
  await expect(hints).toHaveText(['周杰伦', '周深', '周杰伦 现场版', '周末', '周传雄'])
  assert.equal(await page.evaluate(() => window.featureHarness.store.error), '')
  const stale = await held('周杰')
  await set({ hold: '', hints: ['周亦可'] })
  await field.press('Backspace')
  await expect(field).toHaveValue('周')
  await expect(hints.filter({ hasText: '周亦可' })).toHaveCount(1)
  await release(stale)
  await expect(hints.filter({ hasText: '周亦可' })).toHaveCount(1)
  const clear = await held('短')
  await field.press('Backspace')
  await release(clear)
  await expect(hints).toHaveCount(0)
  const leave = await held('离页')
  await page.evaluate(() => window.featureHarness.store.navigateTo('library'))
  await settle(page, 'library')
  await release(leave)
  const beforeReturn = (await calls()).length
  await page.evaluate(() => window.featureHarness.store.navigateTo('search'))
  await settle(page, 'search')
  await expect(field).toHaveValue('离页')
  await page.waitForTimeout(300)
  assert.equal((await calls()).length, beforeReturn)
  console.log('PASS failed hints retain songs and history, backspace to one and zero, cancellation and restored drafts')

  const source = await held('切源')
  await toolbar.click()
  await toggle('plugin:remote')
  await release(source)
  await set({ hints: ['联合搜索'] })
  await field.fill('联合')
  await expect(hints).toHaveText(['联合搜索'])
  const aggregate = await held('取消网易')
  await toggle('netease')
  await release(aggregate)
  await expect(page.locator('.plugin-search input')).toBeVisible()
  await toolbar.click()
  const beforePlugin = (await calls()).length
  await field.fill('piano')
  await field.press('Enter')
  await expect(page.locator('.plugin-track')).toContainText('Calm piano')
  await field.fill('pia')
  await expect(hints).toHaveText(['Calm piano'])
  await expect(field).toBeFocused()
  await page.waitForTimeout(300)
  assert.equal((await calls()).length, beforePlugin, 'plugin-only text stays with that plugin')
  await toolbar.click()
  await toggle('netease')
  await toggle('plugin:remote')
  await toolbar.click()
  await expect(field).toHaveValue('pia')
  await page.waitForTimeout(300)
  assert.equal((await calls()).length, beforePlugin, 'selecting NetEase does not send a plugin draft')
  const account = await held('账号')
  await page.evaluate(() => { window.featureHarness.store.profile = { userId: 23, nickname: 'Second' } })
  await release(account)
  await settle(page, 'library')
  await page.evaluate(() => window.featureHarness.store.navigateTo('search'))
  await settle(page, 'search')
  await expect(field).toHaveValue('')
  await expect(page.locator('.search-recent, .search-suggestions')).toHaveCount(0)
  await set({ hints: [] })
  await field.fill('周')
  await page.waitForFunction(() => window.platformFixture.calls.at(-1)?.params.keywords === '周')
  await expect(hints).toHaveCount(0)
  const fallback = await page.evaluate(async () => {
    const { vutronPlugin: native } = await import('/src/platform/vutronPlugin.ts')
    const s = window.featureHarness.store
    s.cachedPlaylists = [
      { id: 11, name: '周·无主' },
      { id: 12, name: '周·旧账号', cacheOwnerId: 12 },
      { id: 13, name: '周·当前账号', cacheOwnerId: 23 },
      { id: 14, name: '周·插件账号', cacheOwnerId: 23, pluginCacheKey: 'plugin' },
    ]
    native.getHomeData = async () => { throw new Error('HOME_UNAVAILABLE') }
    await s.loadHomeData()
    return s.homeData.playlists.map(item => item.id)
  })
  assert.deepEqual(fallback, [13])
  await expect(hints).toHaveText(['周·当前账号'])
  console.log('PASS selected NetEase in aggregate, plugin-only suggestions, no draft forwarding, account isolation')

  const offline = await held('断网')
  await page.evaluate(() => { window.featureHarness.store.manualLocalOnly = true })
  await release(offline)
  await expect(toolbar).toHaveCount(0)
  const beforeOffline = (await calls()).length
  await field.fill('pia')
  await expect(hints).toHaveText(['Calm piano'])
  await page.waitForTimeout(300)
  await hints.first().tap()
  await expect(page.locator('[data-platform-source=local]')).toHaveCount(1)
  await page.evaluate(() => {
    const s = window.featureHarness.store, f = window.platformFixture
    s.selectMusicSource('files', 'search')
    s.localOnly = true
    s.manualLocalOnly = false
    f.other.enabled = f.remote.enabled = f.bili.enabled = false
    f.notify()
  })
  await settle(page, 'search')
  await expect(page.locator('.platform-empty')).toBeVisible()
  await expect(page.locator('.platform-manage')).toBeVisible()
  await expect(toolbar).toHaveCount(0)
  await expect(field).toHaveCount(0)
  assert.equal((await calls()).length, beforeOffline)
  const requests = await calls()
  assert.ok(requests.every(row => /^search-suggestions:/.test(row.requestToken)))
  const cancelled = await page.evaluate(() => window.platformFixture.cancelled.filter(id => id.startsWith('search-suggestions:')))
  assert.equal(new Set(cancelled).size, 7)
  assert.deepEqual((await calls('search')).map(row => row.source), ['netease', 'remote'])
  console.log('PASS manual offline, local-only matching and zero sources', { requests: requests.length, cancelled: cancelled.length })
}

module.exports = { checkSuggestions }
if (require.main === module) require('./browser-platform-search.cjs').runSearchFixture([checkSuggestions])
  .catch(error => { console.error(error); process.exitCode = 1 })
