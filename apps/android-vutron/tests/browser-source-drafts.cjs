// Real App.vue with isolated native and plugin fixtures. No service or account requests.
const assert = require('node:assert/strict')
const { chromium, expect } = require('@playwright/test')
const path = require('node:path')
const { settle, screenshot } = require('./browser-main-navigation-touch.cjs')

async function checkSources(page, out) {
  await page.evaluate(async () => {
    const { pluginBackend } = await import('/tests/fixtures/music-plugin-native.mock.js')
    window.fixturePlugins = pluginBackend
    for (const [index, source] of pluginBackend.plugins.entries()) {
      source.enabled = true
      source.name = ['酷狗音乐', '服务器 A', '服务器 B'][index] || '媒体库 ' + index
    }
    const { notifyMusicSourcesChanged } = await import('/src/plugins/useMusicSources.ts')
    notifyMusicSourcesChanged(pluginBackend.plugins)
  })
  const row = page.locator('.page-stage[data-slide-active] .source-strip')
  for (const tab of ['home', 'library']) {
    await go(page, tab)
    const original = await row.boundingBox()
    let previous = 0
    for (const index of [1, 2, 1, 0]) {
      const direction = Math.sign(index - previous)
      // Inspect Vue's settled DOM update before the first animation frame, even on busy CI hosts.
      const motion = await row.evaluate(async (el, index) => {
        el.querySelectorAll('button')[index].click()
        await Promise.resolve()
        const deck = el.closest('.page-stage').querySelector('.source-deck')
        const prop = (role, key) => parseFloat(deck.querySelector(':scope > ' + role)?.style.getPropertyValue(key))
        return { same: el.isConnected, width: deck.clientWidth, count: document.querySelectorAll('.source-strip').length,
          enter: prop('[data-slide-active]', '--page-enter-start'), leave: prop('[data-slide-leaving]', '--page-leave-end') }
      }, index)
      assert.ok(motion.same && motion.count === 1, 'Switching source leaves a single, stationary strip')
      assert.equal(motion.enter, motion.width * direction)
      assert.equal(motion.leave, -motion.width * direction)
      await settle(page, tab)
      await expect(row.locator('button').nth(index)).toHaveAttribute('aria-pressed', 'true')
      assert.equal((await row.boundingBox()).y, original.y)
      previous = index
    }
    await row.locator('button').nth(1).tap()
    await row.locator('button').nth(0).tap()
    await settle(page, tab)
    await expect(page.locator('.source-page')).toHaveCount(1)
    await expect(page.locator('[data-slide-leaving], [data-swipe-commit]')).toHaveCount(0)
    await screenshot(page, out, 'source-' + tab)
  }
  await page.evaluate(async () => { (await import('/src/platform/motion.ts')).motionPreference.value = 'reduced' })
  await row.locator('button').last().evaluate(el => el.click())
  await settle(page, 'library')
  await expect(page.locator('.source-page[data-swipe-commit]')).toHaveCount(0)
  assert.ok(await row.evaluate(el => {
    const selected = el.querySelector('.selected').getBoundingClientRect(), box = el.getBoundingClientRect()
    return selected.x >= box.x - 1 && selected.right <= box.right + 1
  }), 'A restored source outside the initial viewport is revealed')
  await row.locator('button').nth(1).evaluate(el => el.click())
  await settle(page, 'library')
  console.log('PASS source order, stationary strip, interrupted switch, reduced motion and horizontal reveal')
}

async function go(page, tab) {
  await page.evaluate(tab => window.featureHarness.store.navigateTo(tab), tab)
  await settle(page, tab)
}

async function checkPlugin(page, out) {
  await page.locator('.plugin-feature-tabs > button').nth(1).tap()
  await page.locator('.plugin-track-options summary').first().tap()
  const open = () => page.locator('.plugin-track-options button').filter({ hasText: '评论' }).first().tap()
  const close = () => page.locator('.plugin-comments-sheet header button').tap()
  const field = page.locator('.plugin-comment-composer textarea')
  const target = page.locator('.plugin-comment-composer .reply-target')
  const send = page.locator('.plugin-comment-composer button[type=submit]')
  const fallback = () => page.evaluate(() => {
    const b = window.fixturePlugins
    b.commentCandidates = [0, 1].map(i => ({ pluginId: b.plugins[i].id, accountScope: b.plugins[i].accountScope, trackId: 'track-1', sourceContext: {} }))
    b.emptyCommentSource = b.plugins[0].id
  })
  await fallback()
  await open()
  await page.locator('.plugin-comment-actions button').filter({ hasText: '回复' }).first().tap()
  await field.fill('插件回复')
  await close()
  await page.evaluate(() => { window.fixturePlugins.emptyCommentSource = '' })
  await open()
  await expect(field).toHaveValue('')
  await close()
  await fallback()
  await open()
  await expect(field).toHaveValue('插件回复')
  await expect(target).toContainText('Fixture listener')
  await screenshot(page, out, 'plugin-draft')
  await target.tap()
  await page.locator('.plugin-comment-actions button').filter({ hasText: '删除' }).first().tap()
  await page.locator('.action-dialog [data-default-action]').tap()
  await expect(field).toHaveValue('插件回复')
  const deletion = await page.evaluate(() => window.fixturePlugins.calls.filter(row => row.method === 'submitAComment').at(-1)?.params)
  assert.equal(deletion.t, 'del')
  assert.equal(deletion._calledPluginId, 'optional-0')
  assert.ok(!('comment' in deletion), 'Deleting a post must not transmit the current draft')
  await page.evaluate(() => window.fixturePlugins.setFailure('submitAComment'))
  await send.tap()
  await expect(page.locator('.plugin-comments-sheet .inline-error')).toContainText('Fixture write failed')
  await close()
  await open()
  await expect(field).toHaveValue('插件回复')
  await send.tap()
  await expect(field).toHaveValue('')
  await close()
  await open()
  await expect(field).toHaveValue('')
  await close()
  console.log('PASS plugin fallback isolation, reply, deletion privacy, failure and successful send')
}

async function checkNative(page, out) {
  await go(page, 'player')
  const open = () => page.getByRole('button', { name: '歌曲评论' }).first().tap()
  const close = async () => {
    await page.locator('.comments-sheet header button').tap()
    await expect(page.locator('.comments-sheet')).toHaveCount(0)
  }
  const field = page.locator('.comment-composer textarea')
  const send = page.locator('.comment-composer button[type=submit]')
  const reply = page.locator('.comment-composer .reply-target')
  await open()
  await page.locator('.comment-actions button').filter({ hasText: '回复' }).first().tap()
  await field.fill('草稿 🌙')
  await close()
  const raw = await page.evaluate(() => localStorage.getItem('vutron:comment-drafts:v1'))
  assert.ok(raw.includes('9007199254740993') && !raw.includes('Plain text') && !raw.includes('avatar'))
  await page.reload()
  await page.waitForFunction(() => window.featureReady)
  await go(page, 'player')
  await open()
  await expect(reply).toContainText('Listener')
  await expect(field).toHaveValue('草稿 🌙')
  await screenshot(page, out, 'native-draft')
  await page.evaluate(() => { window.featureHarness.store.profile.userId = 8 })
  await expect(page.locator('.comments-sheet')).toHaveCount(0)
  await open()
  await expect(field).toHaveValue('')
  await expect(reply).toHaveCount(0)
  await page.evaluate(() => { window.featureHarness.store.profile.userId = 7 })
  await expect(page.locator('.comments-sheet')).toHaveCount(0)
  await open()
  await expect(field).toHaveValue('草稿 🌙')
  await page.evaluate(async () => {
    const { vutronPlugin } = await import('/src/platform/vutronPlugin.ts')
    window.writes = []
    vutronPlugin.manageComment = async data => {
      window.writes.push(data)
      return new Promise(resolve => { window.completeWrite = committed => resolve({ committed }) })
    }
  })
  await send.tap()
  await page.waitForFunction(() => window.writes.length === 1)
  assert.equal(await page.evaluate(() => window.writes[0].commentId), '9007199254740993')
  await close()
  await open()
  await expect(field).toHaveValue('草稿 🌙')
  await expect(send).toBeDisabled()
  await field.fill('新草稿')
  await page.evaluate(() => window.completeWrite(true))
  await expect(send).toBeEnabled()
  await expect(field).toHaveValue('新草稿')
  await reply.tap()
  await send.tap()
  await page.waitForFunction(() => window.writes.length === 2)
  await page.evaluate(() => window.completeWrite(false))
  await expect(send).toBeEnabled()
  await close()
  await open()
  await expect(field).toHaveValue('新草稿')
  await expect(reply).toHaveCount(0)
  await send.tap()
  await page.waitForFunction(() => window.writes.length === 3)
  await close()
  await page.evaluate(() => window.completeWrite(true))
  await open()
  await expect(field).toHaveValue('')
  await field.fill('清除草稿')
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  assert.ok(await page.evaluate(() => localStorage.getItem('vutron:comment-drafts:v1').includes('清除草稿')))
  await page.locator('.clear-draft').tap()
  await close()
  await open()
  await expect(field).toHaveValue('')
  await close()
  console.log('PASS native draft across restart and accounts, exact reply ID, late acknowledgement, rejection and clearing')
  await page.evaluate(() => {
    const key = 'vutron:comment-drafts:v1'
    localStorage.setItem(key, JSON.stringify(Array.from({ length: 32 }, (_, id) => ['old-' + id, { text: 'sample' }])))
  })
  await open()
  await field.fill('保留最新')
  await close()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('vutron:comment-drafts:v1')))
  assert.equal(saved.length, 32)
  assert.equal(saved[0][0], 'old-1')
  assert.equal(saved.at(-1)[1].text, '保留最新')
  await open()
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    window.restoreStorage = () => { Storage.prototype.setItem = write }
    Storage.prototype.setItem = function (key, value) {
      if (key === 'vutron:comment-drafts:v1') throw new DOMException('fixture', 'QuotaExceededError')
      write.call(this, key, value)
    }
  })
  await field.fill('暂存失败仍能编辑')
  await expect(page.locator('.comment-composer [role=status]')).toBeVisible()
  await expect(field).toHaveValue('暂存失败仍能编辑')
  await page.evaluate(() => window.restoreStorage())
  await field.fill('重试成功')
  await expect(page.locator('.comment-composer [role=status]')).toHaveCount(0)
  await close()
  await open()
  await expect(field).toHaveValue('重试成功')
  await page.evaluate(async () => {
    const { setAppLocale } = await import('/src/platform/i18n.ts')
    const { fontScale } = await import('/src/platform/interfacePreferences.ts')
    setAppLocale('en')
    fontScale.value = 150
  })
  for (const [width, height] of [[320, 720], [740, 340]]) {
    await page.setViewportSize({ width, height })
    await expect.poll(() => page.locator('.comment-composer').evaluate(el => {
      const box = el.getBoundingClientRect()
      return el.scrollWidth <= el.clientWidth + 1 && [...el.querySelectorAll('button,textarea')].every(control => {
        const rect = control.getBoundingClientRect()
        return rect.left >= box.left - 1 && rect.right <= box.right + 1 && rect.bottom <= innerHeight
      })
    })).toBe(true)
    await screenshot(page, out, 'draft-en-' + width)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(async () => {
    const { setAppLocale } = await import('/src/platform/i18n.ts')
    const { fontScale } = await import('/src/platform/interfacePreferences.ts')
    setAppLocale('zh')
    fontScale.value = 100
  })
  await close()
  console.log('PASS pagehide, 32 draft limit, unavailable storage recovery, large type in narrow and landscape views')
}

async function checkSetting(page, out) {
  await go(page, 'settings')
  const row = page.locator('.listen-sync .settings-switch-row')
  const input = row.locator('input')
  await expect(input).toBeEnabled()
  await expect(input).not.toBeChecked()
  await row.tap()
  await expect(input).toBeChecked()
  await expect(row.locator('.switch')).toHaveClass(/\bon\b/)
  await page.waitForTimeout(350)
  await screenshot(page, out, 'setting-enabled')
  await go(page, 'home')
  await go(page, 'settings')
  await expect(input).toBeChecked()
  await page.evaluate(() => { window.featureHarness.store.profile.userId = 8 })
  await expect(input).not.toBeChecked()
  await expect(input).toBeEnabled()
  await page.evaluate(() => { window.featureHarness.store.profile.userId = 7 })
  await expect(input).toBeChecked()
  await row.tap()
  await expect(input).not.toBeChecked()
  await page.evaluate(async () => {
    const { vutronPlugin } = await import('/src/platform/vutronPlugin.ts')
    vutronPlugin.setNeteaseListenSync = async () => { throw new Error('fixture failure') }
  })
  await row.tap()
  await expect(input).not.toBeChecked()
  await expect(page.locator('.listen-sync [role=alert]')).toBeVisible()
  await page.locator('.listen-sync [role=alert] button').tap()
  await expect(input).toBeEnabled()
  await expect(input).not.toBeChecked()
  await page.evaluate(() => { window.featureHarness.store.profile = undefined })
  await expect(row).toHaveCount(0)
  console.log('PASS listening switch off by default, explicit enable/disable, reopen, account and guest isolation')
}

async function main() {
  const { createServer } = await import('vite')
  const server = await createServer({ root: path.resolve(__dirname, '..'), optimizeDeps: { entries: ['tests/fixtures/features.html'] },
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
  const browser = await chromium.launch({ args: ['--force-color-profile=srgb', '--font-render-hinting=none'] })
  const out = path.resolve(process.env.VUTRON_TEST_ARTIFACTS || path.join(__dirname, '../../../_analysis/source-drafts'))
  try {
    await server.listen()
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, locale: 'zh-CN' })
    page.setDefaultTimeout(8000)
    page.setDefaultNavigationTimeout(30000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route(/^https?:\/\//, route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort())
    await page.route('**/src/platform/vutronPlugin.ts*', route => route.fulfill({ contentType: 'application/javascript', body: "export { vutronPlugin } from '/tests/fixtures/features-native.mock.js'" }))
    await page.route('**/src/plugins/bridge.ts*', route => route.fulfill({ contentType: 'application/javascript', body: "export { musicPluginBridge } from '/tests/fixtures/music-plugin-native.mock.js'" }))
    await page.addInitScript(() => { localStorage.setItem('vutron:motion-preference', 'full'); localStorage.setItem('vutron:language', 'zh') })
    try {
      await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/features.html')
      await page.waitForFunction(() => window.featureReady)
      await checkSources(page, out)
      await checkPlugin(page, out)
      await checkNative(page, out)
      await checkSetting(page, out)
      assert.deepEqual(errors, [])
    } catch (error) {
      await screenshot(page, out, 'failure')
      throw error
    }
  } finally { await browser.close(); await server.close() }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
