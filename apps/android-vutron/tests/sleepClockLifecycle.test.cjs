const test = require('node:test'), assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript'), vue = require('vue')

test('sleep countdown paints only settings and resumes from its unchanged native deadline', async () => {
  const intervals = new Map(), scope = vue.effectScope(), activeTab = vue.ref('player'), document = { visibilityState: 'visible' }
  let now = 1000, sequence = 0
  class Clock extends Date { static now() { return now } }
  function read(relative, deps = {}) {
    const module = { exports: {} }, file = path.join(__dirname, '../src', relative)
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
      module, exports: module.exports, require: name => name === 'vue' ? vue : deps[name], Date: Clock, document,
      setInterval: (callback, interval) => { intervals.set(++sequence, { callback, interval }); return sequence }, clearInterval: id => intervals.delete(id)
    })
    return module.exports
  }
  const plugin = { setSleepTimer: async ({ durationMs }) => ({ remainingMs: durationMs, deadlineMs: now + durationMs }) }
  const factory = read('stores/domains/shellSleepTimer.ts', { '../../platform/vutronPlugin': { vutronPlugin: plugin }, '../../utils/sleepTimer': read('utils/sleepTimer.ts') }).createShellSleepTimer
  const timer = scope.run(() => factory({ activeTab, error: vue.ref(''), t: key => key, formatError: String }))
  timer.syncSleepTimer({ remainingMs: 9000, deadlineMs: 10000 })
  assert.equal(intervals.size, 0, 'Playing or browsing does not create a 250ms UI timer')
  now = 2000; activeTab.value = 'settings'
  assert.equal(intervals.size, 1); assert.equal(timer.sleepTimerRemainingMs.value, 8000)
  now = 2500; [...intervals.values()][0].callback(); assert.equal(timer.sleepTimerRemainingMs.value, 7500)
  activeTab.value = 'library'; assert.equal(intervals.size, 0)
  now = 6500; activeTab.value = 'settings'; assert.equal(timer.sleepTimerRemainingMs.value, 3500); assert.equal(intervals.size, 1)
  document.visibilityState = 'hidden'; timer.stopSleepClock(); assert.equal(intervals.size, 0)
  now = 8000; timer.startSleepClock(); assert.equal(intervals.size, 0, 'A hidden view cannot restart the paint clock')
  document.visibilityState = 'visible'; timer.syncSleepTimer({ remainingMs: 2000, deadlineMs: 10000 }); assert.equal(intervals.size, 1)
  now = 11000; [...intervals.values()][0].callback(); assert.equal(timer.sleepTimerRemainingMs.value, 0); assert.equal(intervals.size, 0)
  timer.syncSleepTimer({ remainingMs: 3000, deadlineMs: 14000 }); assert.equal(intervals.size, 1)
  timer.syncSleepTimer({ active: true, mode: 'count', remainingMs: 0, remainingTracks: 2, fadeSeconds: 5 })
  assert.equal(timer.sleepTimerActive.value, true, 'Completion timers remain active without a wall-clock deadline')
  assert.equal(timer.sleepTimerMode.value, 'count'); assert.equal(timer.sleepTimerRemainingTracks.value, 2); assert.equal(timer.sleepTimerFadeSeconds.value, 5)
  assert.equal(intervals.size, 0, 'Completion counters do not start a painting clock')
  timer.syncSleepTimer({ active: false, mode: 'count', remainingMs: 0, remainingTracks: 0 })
  assert.equal(timer.sleepTimerActive.value, false)
  const capturedRevision = timer.captureTimerRevision()
  assert.equal(await timer.setSleepTimerSeconds(75), true)
  timer.trySyncTimer({ remainingMs: 1000, deadlineMs: now + 1000 }, capturedRevision)
  assert.equal(timer.sleepTimerRemainingMs.value, 75000, 'A read started before a timer edit cannot undo the edit')
  scope.stop(); assert.equal(intervals.size, 0, 'Store scope disposal releases its clock')
})
