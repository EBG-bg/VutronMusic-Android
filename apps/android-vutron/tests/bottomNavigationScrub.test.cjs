const test = require('node:test'), assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript'), vue = require('vue')
const scripts = new Map()
function fixture({seamless = false, guarded = false} = {}) {
  function target() {
    const listeners = new Map()
    return { listeners, addEventListener(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn) },
      removeEventListener(name, fn) { listeners.get(name)?.delete(fn); if (!listeners.get(name)?.size) listeners.delete(name) },
      dispatch(name, event = {}) { for (const fn of [...listeners.get(name) || []]) fn(event) } }
  }
  const document = { ...target(), visibilityState: 'visible' }, window = { ...target(), scrollY: 0 }, captured = new Set()
  const buttons = Array.from({length:5},(_,i)=>({offsetLeft:i*80+5,offsetTop:5,offsetWidth:70,offsetHeight:60,
    getBoundingClientRect(){ return {left:20+this.offsetLeft,top:650+this.offsetTop,width:this.offsetWidth,height:this.offsetHeight} }}))
  const element = { querySelectorAll: () => buttons, clientLeft:1, clientTop:1, getBoundingClientRect: () => ({ left: 19, top: 649 }), setPointerCapture: id => captured.add(id),
    hasPointerCapture: id => captured.has(id), releasePointerCapture: id => captured.delete(id) }
  const cleanup = [], frames = new Map(); let frameId = 0
  function requestAnimationFrame(callback) { const id = ++frameId; frames.set(id, callback); return id }
  function cancelAnimationFrame(id) { frames.delete(id) }
  function flushFrames() { const pending = [...frames.values()]; frames.clear(); for (const callback of pending) callback(16) }
  function load(file) {
    if (!scripts.has(file)) scripts.set(file, ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file + '.ts'), 'utf8'),
      {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)
    const module = { exports: {} }
    vm.runInNewContext(scripts.get(file), { module, exports: module.exports, innerWidth:390,
      requestAnimationFrame, cancelAnimationFrame, require: () => ({...vue,onBeforeUnmount:fn=>cleanup.push(fn)}), document, window })
    return module.exports
  }
  const scope = vue.effectScope(), root = vue.shallowRef(element), tabs = vue.ref(['home','library','search','player','settings']), enabled = vue.ref(true), seamlessMode = vue.ref(seamless), calls = []
  const store = load('stores/domains/shellNavigation').createShellNavigation({
    loading:vue.ref(false), searchLoading:vue.ref(false), localOnly:vue.ref(false), loginRequested:vue.ref(false), onlineAvailable:vue.ref(true),
    selectedPlaylist:vue.ref(), selectedEntity:vue.ref(), selectedLocalCollection:vue.ref(), tracks:vue.ref([]), trackListLoadState:vue.ref('idle'),
    incrementTrackListRequest(){}, incrementSearchRequest(){}
  })
  const current = store.activeTab
  const swipe = scope.run(() => load('composables/mainNavigationSwipe').useMainNavigationSwipe(tabs,current,()=>enabled.value,
    () => assert.fail('The footer must not call content swipe navigation'), { startScrub: () => guarded ? undefined : store.beginTabScrub() }))
  const api = scope.run(() => load('composables/bottomNavigationScrub').useBottomNavigationScrub(root,tabs,current,()=>enabled.value,store.navigateTo,{enabled:()=>seamlessMode.value,swipe}))
  scope.run(() => vue.watch(current, tab => calls.push(tab), {flush:'sync'}))
  function event(x, y = 700, id = 1, rest = {}) { return { clientX:x,clientY:y,pointerId:id,isPrimary:true,button:0,cancelable:true,detail:1,preventDefault(){this.prevented=true},stopImmediatePropagation(){this.stopped=true},...rest } }
  return { api, swipe, store, document, window, captured, buttons, current, tabs, enabled, seamlessMode, calls, event, flushFrames, frames,
    destroy(){cleanup.splice(0).forEach(fn=>fn());scope.stop()} }
}
test('tap retains the existing click path, horizontal scrub previews continuously and navigates only on release', () => {
  const f = fixture(); f.api.start(f.event(60)); f.api.end(f.event(60)); const tap = f.event(60); f.api.click(tap)
  assert.equal(tap.prevented, undefined); assert.deepEqual(f.calls, [])
  f.api.start(f.event(60)); f.document.dispatch('pointermove',f.event(170)); assert.equal(f.api.dragging.value,true); f.flushFrames()
  assert.equal(f.api.previewIndex.value,1); assert.notEqual(f.api.indicatorStyle.value.transform,'translate3d(85px,5px,0)')
  assert.deepEqual(f.calls,[]); f.document.dispatch('pointerup',f.event(222)); assert.deepEqual(f.calls,['search'])
  const trailing=f.event(222);f.api.click(trailing);assert.equal(trailing.prevented,true);assert.equal(trailing.stopped,true)
  f.api.start(f.event(222));f.api.end(f.event(222));const nextTap=f.event(222);f.api.click(nextTap);assert.equal(nextTap.prevented,undefined)
  f.destroy()
})
test('seamless scrubbing navigates as the nearest tab changes, supports reversing, and does not repeat on release', () => {
  const f = fixture({seamless:true});f.api.start(f.event(60))
  f.document.dispatch('pointermove',f.event(170));f.flushFrames();assert.deepEqual(f.calls,['library']);assert.equal(f.current.value,'library')
  f.document.dispatch('pointermove',f.event(260));f.flushFrames();assert.deepEqual(f.calls,['library','player']);assert.equal(f.current.value,'player')
  f.document.dispatch('pointermove',f.event(180));f.flushFrames();assert.deepEqual(f.calls,['library','player','search']);assert.equal(f.current.value,'search')
  f.document.dispatch('pointermove',f.event(100));f.flushFrames();assert.deepEqual(f.calls,['library','player','search','library']);assert.equal(f.current.value,'library')
  f.document.dispatch('pointerup',f.event(100));assert.deepEqual(f.calls,['library','player','search','library']);assert.equal(f.api.dragging.value,false)
  const trailing=f.event(100);f.api.click(trailing);assert.equal(trailing.prevented,true);assert.equal(trailing.stopped,true);f.destroy()
})
test('an explicitly disabled seamless mode keeps release-only navigation', () => {
  const f = fixture({seamless:false});f.api.start(f.event(60));f.document.dispatch('pointermove',f.event(170))
  f.flushFrames()
  assert.deepEqual(f.calls,[]);assert.equal(f.current.value,'home')
  f.document.dispatch('pointerup',f.event(170));assert.deepEqual(f.calls,['library']);assert.equal(f.current.value,'library');f.destroy()
})
test('unequal button widths and fractional centers drive the indicator and page with the same ratio', () => {
  const f = fixture({seamless:true})
  Object.assign(f.buttons[1], {offsetLeft:86.25,offsetWidth:50})
  Object.assign(f.buttons[2], {offsetLeft:150.25,offsetWidth:90})
  f.api.start(f.event(60))
  // At 75% of the 84px distance from Library to Search.
  f.api.move(f.event(194.25))
  f.flushFrames()
  assert.equal(f.swipe.position.value,1.75)
  assert.equal(f.current.value,'search')
  assert.equal(f.swipe.offset.value,97.5)
  assert.equal(f.swipe.neighbor.value,'library')
  assert.equal(f.swipe.peekStyle.value['--swipe-peek-x'],'-292.5px')
  assert.equal(f.api.indicatorStyle.value.width,'80px')
  assert.equal(f.api.indicatorStyle.value.transform,'translate3d(134.25px,5px,0)')
  f.api.move(f.event(215.25))
  f.flushFrames()
  assert.equal(f.swipe.neighbor.value,undefined)
  assert.equal(f.swipe.offset.value,0)
  f.api.end(f.event(300))
  assert.deepEqual(f.calls,['search','player'],'The final release coordinate is applied before settling')
  assert.equal(f.swipe.holding.value,false)
  f.destroy()
})
test('crossing Home, reversing and releasing gives Back the original page and its scroll position', () => {
  const f = fixture({seamless:true})
  f.store.navigateTo('library')
  f.window.scrollY = 1240
  f.api.start(f.event(140))
  for (const x of [300, 60, 380, 220]) { f.api.move(f.event(x)); f.flushFrames() }
  assert.equal(f.current.value,'search')
  assert.equal(f.store.navigationHistory.value.length,1,'crossing Home must not discard prior entries')
  f.api.end(f.event(220))
  assert.equal(f.store.navigationHistory.value.length,2)
  assert.equal(f.store.navigateBack(),true)
  assert.equal(f.current.value,'library')
  assert.equal(f.store.navigationScrollY.value,1240)
  assert.equal(f.store.navigateBack(),true)
  assert.equal(f.current.value,'home')
  assert.equal(f.store.canNavigateBack.value,false)
  f.destroy()
})
test('a round trip, rollback, or external navigation never creates intermediate footer history', async () => {
  for (const cause of ['round-trip','touchcancel','pointercancel','blur','hidden','resize','disabled','tabs','preference','other','external','unmount']) {
    const f = fixture({seamless:true})
    f.window.scrollY=475
    f.api.start(f.event(60))
    f.api.move(f.event(220));f.flushFrames()
    assert.equal(f.current.value,'search')
    if (cause==='round-trip') { f.api.move(f.event(60)); f.api.end(f.event(60)) }
    else if (cause==='hidden') { f.document.visibilityState='hidden'; f.document.dispatch('visibilitychange') }
    else if (cause==='blur'||cause==='resize') f.window.dispatch(cause)
    else if (cause==='disabled') f.enabled.value=false
    else if (cause==='tabs') f.tabs.value=['home','search']
    else if (cause==='preference') f.seamlessMode.value=false
    else if (cause==='other') f.document.dispatch('pointerdown',f.event(170,700,2))
    else if (cause==='external') f.store.navigateTo('player')
    else if (cause==='unmount') f.destroy()
    else f.document.dispatch(cause,f.event(220))
    f.document.dispatch('pointerup',f.event(300))
    await vue.nextTick()
    assert.equal(f.current.value,cause==='external'?'player':'home',cause)
    assert.equal(f.store.navigationHistory.value.length,cause==='external'?1:0,cause)
    if(cause==='external') assert.equal(f.store.navigationHistory.value[0].tab,'home','Back skips the transient Search page')
    if(cause!=='external') assert.equal(f.store.navigationScrollY.value,475,cause)
    assert.equal(f.swipe.holding.value,false,cause)
    assert.equal(f.swipe.scrubbing.value,false,cause)
    assert.equal(f.swipe.offset.value,0,cause)
    assert.equal(f.swipe.neighbor.value,undefined,cause)
    assert.equal(f.api.indicatorStyle.value,undefined,cause)
    assert.equal(f.captured.size + f.document.listeners.size + f.window.listeners.size,0,cause)
    if (cause!=='unmount') f.destroy()
  }
})
test('guarded views stay mounted until the normal navigation request on release', () => {
  const f=fixture({seamless:true,guarded:true})
  f.api.start(f.event(60))
  f.api.move(f.event(170));f.flushFrames()
  assert.deepEqual(f.calls,[])
  assert.equal(f.swipe.holding.value,false)
  f.api.end(f.event(220))
  assert.deepEqual(f.calls,['search'])
  f.destroy()
})
test('vertical movement, secondary pointers and OS pointer cancellation never navigate', () => {
  for(const cause of ['vertical','second','cancel']) {
    const f=fixture();f.api.start(f.event(60))
    if(cause==='vertical')f.document.dispatch('pointermove',f.event(63,725))
    else {f.document.dispatch('pointermove',f.event(170));f.document.dispatch(cause==='second'?'pointerdown':'pointercancel',f.event(190,700,2,{isPrimary:false}))}
    f.document.dispatch('pointerup',f.event(222));assert.deepEqual(f.calls,[]);assert.equal(f.api.dragging.value,false);assert.equal(f.captured.size,0)
    assert.equal(f.document.listeners.size,0);const trailing=f.event(222);f.api.click(trailing);assert.equal(trailing.prevented,true);f.destroy()
  }
})
test('boundaries clamp to the first/last item without wrapping or duplicating navigation', () => {
  const f=fixture();f.api.start(f.event(60));f.document.dispatch('pointermove',f.event(-900));f.document.dispatch('pointerup',f.event(-900));assert.equal(f.api.previewIndex.value,-1);assert.deepEqual(f.calls,[])
  f.api.start(f.event(60));f.document.dispatch('pointermove',f.event(9000));f.document.dispatch('pointerup',f.event(9000));assert.deepEqual(f.calls,['settings']);f.destroy()
})
test('the existing landscape vertical rail keeps its normal clicks and scrolling', () => {
  const f=fixture();f.buttons.forEach((button,index)=>{button.offsetLeft=5;button.offsetTop=index*80+5})
  f.api.start(f.event(60));f.document.dispatch('pointermove',f.event(170));assert.equal(f.api.dragging.value,false);assert.equal(f.document.listeners.size,0)
  const tap=f.event(60);f.api.click(tap);assert.equal(tap.prevented,undefined);assert.deepEqual(f.calls,[]);f.destroy()
})
test('backgrounding, resizing, disabled state, changed tabs and unmount release all gesture resources', () => {
  for(const cause of ['hidden','resize','disabled','tabs','current','unmount']) {
    const f=fixture();f.api.start(f.event(60));f.document.dispatch('pointermove',f.event(170));assert.equal(f.captured.size,1)
    if(cause==='hidden'){f.document.visibilityState='hidden';f.document.dispatch('visibilitychange')}
    else if(cause==='resize')f.window.dispatch('resize')
    else if(cause==='disabled')f.enabled.value=false
    else if(cause==='tabs')f.tabs.value=['home','settings']
    else if(cause==='current')f.current.value='library'
    else f.destroy()
    assert.equal(f.api.dragging.value,false);assert.equal(f.api.indicatorStyle.value,undefined);assert.equal(f.captured.size,0)
    assert.equal(f.document.listeners.size,0);assert.equal(f.window.listeners.size,0);assert.deepEqual(f.calls,cause==='current'?['library']:[])
    if(cause!=='unmount')f.destroy()
  }
})

test('multiple pointer moves coalesce to one frame and pointerup flushes the latest coordinate', () => {
  const f=fixture({seamless:true})
  f.api.start(f.event(60))
  f.document.dispatch('pointermove',f.event(150))
  f.document.dispatch('pointermove',f.event(175))
  f.document.dispatch('pointermove',f.event(210))
  assert.equal(f.frames.size,1)
  assert.deepEqual(f.calls,[],'No reactive page update is published before the frame')
  f.flushFrames()
  assert.deepEqual(f.calls,['search'],'Only the newest pointer position is rendered')
  f.document.dispatch('pointermove',f.event(250))
  f.document.dispatch('pointerup',f.event(300))
  assert.deepEqual(f.calls,['search','player'],'Release flushes its final coordinate before settling')
  assert.equal(f.frames.size,0)
  assert.equal(f.swipe.holding.value,false)
  f.destroy()
})
