const test = require('node:test'), assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript'), vue = require('vue')
function load(name, storage = new Map()) {
  const file = path.resolve(__dirname, '../src', name), module = { exports: {} }, listeners = new Map(), styles = new Map(), writes = []
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  vm.runInNewContext(code, { module, exports: module.exports, require: () => vue, Intl, Date,
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k,v) => { writes.push([k,v]); storage.set(k,v) } },
    document: { documentElement: { style: { setProperty: (k,v) => styles.set(k,v) } } },
    window: { addEventListener: (k,v) => listeners.set(k,v) } }, { filename: file })
  return { api: module.exports, listeners, storage, styles, writes }
}
test('sleep timer uses one native deadline and advances between IPC samples', () => {
  const { api } = load('utils/sleepTimer.ts')
  const deadline = api.timerDeadline({ remainingMs: 10000, deadlineMs: 12000 }, 2000)
  assert.equal(deadline, 12000)
  assert.equal(api.timerRemaining(deadline, 2250), 9750)
  assert.equal(api.timerRemaining(deadline, 3000), 9000)
  assert.equal(api.timerLabel(61000), '1:01'); assert.equal(api.timerLabel(60000), '1:00')
  assert.equal(api.timerLabel(1), '0:01'); assert.equal(api.timerRemaining(deadline, 14000), 0)
  assert.equal(api.timerDeadline({ remainingMs: 0, deadlineMs: 12000 }), 0)
  assert.equal(api.timerDeadline({ remainingMs: 5000 }, 1000), 6000)
})

test('seconds carry and borrow minutes with one normalized duration, including typed values', () => {
  const {api}=load('utils/sleepTimer.ts')
  assert.equal(api.editTimerPart(59,'seconds',60),60)
  assert.equal(api.editTimerPart(60,'seconds',-1),59)
  assert.equal(api.editTimerPart(119,'seconds',61),121)
  assert.equal(api.editTimerPart(119,'minutes',300),18000)
  assert.equal(api.editTimerPart(1,'seconds',0),1)
  assert.equal(api.editTimerPart(18000,'seconds',1),18000)
  assert.deepEqual({...api.timerParts(60.001)},{minutes:1,seconds:1})
  assert.deepEqual({...api.timerParts(60)},{minutes:1,seconds:0})
  assert.deepEqual({...api.timerParts(59.999)},{minutes:1,seconds:0})
  assert.equal(api.wheelLabel(59,60),59)
  assert.equal(api.wheelLabel(60,60),0)
  assert.equal(api.wheelLabel(61,60),1)
  assert.equal(api.wheelLabel(120,60),0)
})
test('interface settings restore immediately, clamp font size, and retain separate lyric sizes', async () => {
  const fixture = load('platform/interfacePreferences.ts'), { api } = fixture
  assert.equal(api.fontScale.value,100); api.fontScale.value = 150
  assert.equal(fixture.styles.get('--ui-font-scale'), '1.5')
  api.fontScale.value = 999; assert.equal(api.fontScale.value,150)
  fixture.storage.set('vutron:font-scale','125');fixture.storage.set('vutron:player-lyrics','true');fixture.storage.set('vutron:timer-preset','75')
  fixture.listeners.get('vutron-backup-restored')();await vue.nextTick()
  assert.equal(api.fontScale.value,125);assert.equal(api.playerLyrics.value,true);assert.equal(api.timerPreset.value,75)
  assert.equal(fixture.storage.has('fontSize'),false)
  const recreated=load('platform/interfacePreferences.ts',fixture.storage)
  assert.equal(recreated.api.fontScale.value,125);assert.equal(recreated.api.timerPreset.value,75)
})
test('sleep mode, completion count and fade preferences survive restart and backup restore without activating a timer', async () => {
  const fixture=load('platform/interfacePreferences.ts'),{api}=fixture
  api.sleepMode.value='count';api.sleepTrackCount.value=7;api.sleepFadeSeconds.value=15
  assert.equal(fixture.storage.get('vutron:sleep-mode'),'count');assert.equal(fixture.storage.get('vutron:sleep-track-count'),'7');assert.equal(fixture.storage.get('vutron:sleep-fade-seconds'),'15')
  const recreated=load('platform/interfacePreferences.ts',fixture.storage)
  assert.equal(recreated.api.sleepMode.value,'count');assert.equal(recreated.api.sleepTrackCount.value,7);assert.equal(recreated.api.sleepFadeSeconds.value,15)
  fixture.storage.set('vutron:sleep-mode','track');fixture.storage.set('vutron:sleep-track-count','999');fixture.storage.set('vutron:sleep-fade-seconds','7')
  fixture.listeners.get('vutron-backup-restored')();await vue.nextTick()
  assert.equal(api.sleepMode.value,'track');assert.equal(api.sleepTrackCount.value,100);assert.equal(api.sleepFadeSeconds.value,0)
  assert.equal([...fixture.storage.keys()].some(key=>key.includes('deadline')||key.includes('cookie')),false)
})
test('playlist name, creation and recent sorting are stable and do not mutate source', () => {
  const { api }=load('composables/playlistOrdering.ts')
  const items=[{key:'a',name:'Beta',createTime:10},{key:'b',name:'Alpha',createTime:30},{key:'c',name:'Alpha',createTime:30},{key:'d',name:'Unknown'}]
  const order=mode=>({mode,keys:[],recent:{a:50,b:60}})
  assert.deepEqual(Array.from(api.applyPlaylistOrder(items,order('name')),x=>x.key),['b','c','a','d'])
  assert.deepEqual(Array.from(api.applyPlaylistOrder(items,order('created')),x=>x.key),['b','c','a','d'])
  assert.deepEqual(Array.from(api.applyPlaylistOrder(items,order('recent')),x=>x.key),['b','a','c','d'])
  assert.deepEqual(items.map(x=>x.key),['a','b','c','d'])
})
test('playlist custom order and actual-play history persist per owner across recreation and restore', async () => {
  const fixture=load('composables/playlistOrdering.ts'),{api}=fixture, scope=vue.effectScope()
  const owner=vue.ref('netease:1'),items=vue.ref([{key:'1:10',name:'A'},{key:'1:11',name:'B'}])
  const state=scope.run(()=>api.usePlaylistOrder(items,owner));state.commit(['1:11','1:10'])
  assert.equal(state.ordered.value[0].name,'B')
  owner.value='netease:2';await vue.nextTick();assert.equal(state.mode.value,'original')
  api.recordPlaylistPlayback('netease:1','1:10',100)
  assert.equal(state.mode.value,'original','old queue updates its captured owner only')
  owner.value='netease:1';await vue.nextTick();state.mode.value='recent';assert.equal(state.ordered.value[0].name,'A')
  const recreated=load('composables/playlistOrdering.ts',fixture.storage)
  const second=scope.run(()=>recreated.api.usePlaylistOrder(items,owner));assert.equal(second.mode.value,'recent');assert.equal(second.ordered.value[0].name,'A')
  second.commit(['deleted','1:11','1:10']);items.value.push({key:'1:12',name:'New'})
  assert.deepEqual(Array.from(second.ordered.value,x=>x.name),['B','A','New'])
  second.restore();assert.equal(second.ordered.value[0].name,'A');scope.stop()
})
test('playlist backup rejects paths, malformed scopes, invalid sort and unsafe recent timestamps', () => {
  const {api}=load('composables/playlistOrdering.ts')
  const safe=api.sanitizePlaylistOrders({'netease:1':{mode:'custom',keys:['1:1','1:1','C:/private/music'],recent:{'1:1':42,'1:2':-1,'1:3':'secret'}},'cookie':{mode:'recent'},'netease:2':{mode:'arbitrary'}})
  assert.deepEqual(Object.keys(safe),['netease:1']);assert.deepEqual(Array.from(safe['netease:1'].keys),['1:1'])
  assert.deepEqual(Object.keys(safe['netease:1'].recent),['1:1'])
})

test('unchanged playlist sort, custom sequence and identical playback timestamp skip persistence', () => {
  const fixture = load('composables/playlistOrdering.ts'), scope = vue.effectScope(), owner = vue.ref('netease:1')
  const state = scope.run(() => fixture.api.usePlaylistOrder(vue.ref([{ key: '1:1', name: 'One' }]), owner))
  state.mode.value = 'original'; state.restore(); assert.equal(fixture.writes.length, 0)
  state.commit(['1:1']); const afterCustom = fixture.writes.length
  state.commit(['1:1']); state.mode.value = 'custom'; assert.equal(fixture.writes.length, afterCustom)
  fixture.api.recordPlaylistPlayback('netease:1', '1:1', 1000); const afterPlay = fixture.writes.length
  fixture.api.recordPlaylistPlayback('netease:1', '1:1', 1000); assert.equal(fixture.writes.length, afterPlay)
  scope.stop()
})

test('seamless footer is opt-in, persists on change and re-reads imported backups without extra writes', () => {
  const key = 'vutron:seamless-navigation-scrub'
  const first = load('platform/interfacePreferences.ts')
  assert.ok(first.api.INTERFACE_KEYS.includes(key))
  assert.equal(first.api.seamlessNavigationScrub.value, false)
  assert.equal(first.storage.has(key), false)
  first.api.seamlessNavigationScrub.value = true
  const next = load('platform/interfacePreferences.ts', first.storage)
  assert.equal(next.api.seamlessNavigationScrub.value, true)
  for (const value of ['false', 'true']) {
    next.storage.set(key, value)
    next.listeners.get('vutron-backup-restored')()
    assert.equal(next.api.seamlessNavigationScrub.value, value === 'true')
  }
  assert.equal(next.writes.length, 0)
})

test('existing interface preferences are applied without being rewritten during startup or restore', async () => {
  const storage = new Map([['vutron:font-scale', '125'], ['vutron:timer-preset', '75'], ['vutron:sleep-mode', 'count'], ['vutron:sleep-track-count', '7'], ['vutron:sleep-fade-seconds', '15']])
  const fixture = load('platform/interfacePreferences.ts', storage)
  assert.equal(fixture.styles.get('--ui-font-scale'), '1.25'); assert.equal(fixture.writes.length, 0)
  fixture.listeners.get('vutron-backup-restored')(); await vue.nextTick(); assert.equal(fixture.writes.length, 0)
  fixture.storage.set('vutron:font-scale', '140'); fixture.storage.set('vutron:timer-preset', '90')
  fixture.listeners.get('vutron-backup-restored')(); await vue.nextTick()
  assert.equal(fixture.api.fontScale.value, 140); assert.equal(fixture.api.timerPreset.value, 90); assert.equal(fixture.writes.length, 0)
})
