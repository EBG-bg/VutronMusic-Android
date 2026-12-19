// Focused selector layout and touch regression. Uses local fixture data only.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { chromium, expect } = require('@playwright/test')
const { touchDriver, point } = require('./browser-main-navigation-touch.cjs')

async function main() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.EDGE_PATH || chromium.executablePath() })
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
  const page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.stack || error.message))
  const baseUrl = process.env.VUTRON_TEST_BASE_URL || 'http://127.0.0.1:5179/'
  const out = process.env.VUTRON_TEST_ARTIFACTS || path.resolve(__dirname, '../../../_analysis/platform-selector')
  fs.mkdirSync(out, { recursive: true })
  try {
    await page.goto(new URL('tests/fixtures/platform-selector.html', baseUrl).href)
    await page.waitForFunction(() => window.platformSelectorReady)
    const toggle = page.locator('[data-platform-toggle]')
    const list = page.locator('.platform-list')
    await toggle.click()
    await expect(page.locator('[data-platform-id]')).toHaveCount(4)
    await expect(page.locator('.platform-row').first()).toBeVisible()
    await page.waitForTimeout(220)
    const geometry = async () => page.locator('.platform-row').evaluateAll(rows => rows.map(row => {
      const r = row.getBoundingClientRect()
      const controls = [...row.querySelectorAll('.icon-button')].map(button => {
        const b = button.getBoundingClientRect()
        return { width: b.width, height: b.height }
      })
      return { top: r.top, bottom: r.bottom, right: r.right, rowHeight: r.height, controls }
    }))
    let rows = await geometry()
    assert.ok(rows.every(row => Math.abs(row.top - rows[0].top) <= 1), JSON.stringify(rows))
    assert.ok(rows.every(row => row.controls.every(button => button.width >= 44 && button.height >= 44)), JSON.stringify(rows))
    assert.ok(await list.evaluate(el => el.scrollWidth > el.clientWidth + 2), 'a compact platform strip should scroll horizontally when choices exceed the viewport')
    await page.screenshot({ path: path.join(out, 'platform-selector-390.png'), fullPage: true })
    await page.locator('[data-platform-id="netease"]').click()
    await expect(page.locator('[data-platform-id="netease"]')).toHaveAttribute('aria-checked', 'false')
    await page.locator('[data-platform-up="bilibili"]').click()
    assert.deepEqual(await page.locator('.platform-row').evaluateAll(rows => rows.map(row => row.dataset.rangeKey)), ['bilibili', 'netease', 'remote', 'fixture'])
    const sort = page.locator('.platform-toolbar .app-select-trigger')
    await sort.click()
    await page.locator('[role="option"][data-value="title"]').click()
    await expect(sort).toHaveAttribute('data-value', 'title')
    await expect(page.getByRole('dialog')).toBeHidden()
    const session = await context.newCDPSession(page), touch = touchDriver(page, session)
    const start = await point(page, '.platform-row', .84)
    await touch.start(start)
    await touch.move({ x: start.x - 135, y: start.y + 1 })
    await touch.end()
    assert.ok(await list.evaluate(el => el.scrollLeft > 0), 'horizontal touch should pan the source strip')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth), 'the page must not acquire horizontal overflow')
    await page.setViewportSize({ width: 320, height: 720 })
    await page.locator('html').evaluate(el => el.style.setProperty('--ui-font-scale', '1.5'))
    await page.evaluate(() => {
      const search = window.platformSelectorFixture.search
      search.sources = [
        { id: 'netease', name: '网易云音乐' },
        { id: 'bilibili', name: 'Bilibili' },
        { id: 'remote', name: 'Cloud' },
        { id: 'fixture', name: '长名称音源，用于检查横向空间' },
      ]
      search.selected = ['netease', 'bilibili', 'remote']
      search.sort = 'platform'
    })
    await list.evaluate(el => { el.scrollLeft = 0 })
    rows = await geometry()
    assert.ok(rows.every(row => row.controls.every(button => button.width >= 44 && button.height >= 44)), JSON.stringify(rows))
    assert.ok(await list.evaluate(el => el.scrollWidth > el.clientWidth + 2))
    await list.evaluate(el => { el.scrollLeft = 0 })
    await page.screenshot({ path: path.join(out, 'platform-selector-320-large.png'), fullPage: true })
    assert.deepEqual(errors, [])
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ browser: browser.version(), checks: ['horizontal layout', '44px reorder controls', 'checkbox state', 'order change', 'sort menu', 'touch panning', '320px and 150% font'] }, null, 2) + '\n')
    console.log('PASS horizontal platform selector, checkbox/order/sort controls, touch pan, 390px and 320px large text')
  } finally { await context.close(); await browser.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
