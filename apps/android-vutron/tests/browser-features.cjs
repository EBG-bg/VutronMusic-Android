// Run explicitly. Real App.vue with an isolated native bridge; no account or service writes.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const { chromium } = require('@playwright/test');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function main(){
 const app=path.resolve(__dirname,'..'),root=path.resolve(app,'../../_analysis');
  fs.mkdirSync(root,{recursive:true});
 const {createServer}=await import('vite');
  const bridgeFixture=process.env.VUTRON_TEST_SCENARIO==='sleep-ab'?'sleep-ab-native.mock.js':process.env.VUTRON_TEST_SCENARIO==='playback-polling'?'playback-poll-native.mock.js':['backup-accounts','personal-ui','polish','timer-wheel','sheet-gestures'].includes(process.env.VUTRON_TEST_SCENARIO)?'personal-ui-native.mock.js':['sliders','playback-ui','refinements','landscape'].includes(process.env.VUTRON_TEST_SCENARIO)?'sliders-native.mock.js':'features-native.mock.js';
 const server=await createServer({root:app,optimizeDeps:{entries:['tests/fixtures/features.html']},plugins:[{name:'feature-fixture',enforce:'pre',transform(code,id){if(process.env.VUTRON_TEST_SCENARIO==='playback-polling'&&id.replaceAll('\\','/').endsWith('/src/plugins/bridge.ts'))return "export { musicPluginBridge } from '/tests/fixtures/playback-poll-native.mock.js'";if(['priority-leave','refinements','backup-accounts'].includes(process.env.VUTRON_TEST_SCENARIO)&&id.replaceAll('\\','/').endsWith('/src/plugins/bridge.ts'))return "export { musicPluginBridge } from '/tests/fixtures/music-plugin-native.mock.js'";if(id.replaceAll('\\','/').endsWith('/src/platform/vutronPlugin.ts'))return "export { vutronPlugin } from '/tests/fixtures/"+bridgeFixture+"'"}}],server:{host:'127.0.0.1',port:0},logLevel:'error'});
 await server.listen();
 let page, browser;
 try {
  // Use the same isolated Chromium context as the navigation and visual suites.
  // A raw second tab can abort its first navigation while Chromium is starting.
  browser = await chromium.launch({ headless: true, executablePath: process.env.EDGE_PATH || undefined, args: ['--disable-gpu'] });
  const tab = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  page = await tab.context().newCDPSession(tab);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  if (process.env.VUTRON_TEST_SCENARIO === 'priority-leave') {
    page.events = [];
    const capture = row => { if (page.events.length < 20) page.events.push(row) };
    page.on('Network.loadingFailed', row => capture({ method: 'Network.loadingFailed', requestId: row.requestId, type: row.type, error: row.errorText }));
    page.on('Network.responseReceived', ({response}) => {
      if (response.status >= 400) capture({ method: 'Network.responseReceived', url: response.url, status: response.status });
    });
    tab.on('pageerror', error => capture({ method: 'Runtime.exceptionThrown', description: error.message }));
    await page.send('Network.enable');
  }
  const evaluate=async expression=>{const r=await page.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};
  if(process.env.VUTRON_TEST_SCENARIO==='priority-leave')await page.send('Page.addScriptToEvaluateOnNewDocument',{source:'window.priorityBootErrors=[];addEventListener("error",e=>priorityBootErrors.push({message:e.message,file:e.filename,line:e.lineno}));addEventListener("unhandledrejection",e=>priorityBootErrors.push({rejection:String(e.reason?.stack||e.reason)}))'});
  await tab.goto(server.resolvedUrls.local[0] + 'tests/fixtures/features.html');
  const wait=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await delay(100)}throw new Error('Timed out: '+expression)};
  await wait('window.featureReady===true');
  if(process.env.VUTRON_TEST_SCENARIO==='icons'){
    await page.send('Emulation.setDeviceMetricsOverride',{width:1100,height:620,deviceScaleFactor:1,mobile:false});
    const tree=await page.send('Page.getFrameTree');await page.send('Page.setDocumentContent',{frameId:tree.frameTree.frame.id,html:fs.readFileSync(path.join(root,'mobile-icons-preview.html'),'utf8')});await delay(300);
    const shot=await page.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(root,'mobile-icons-preview.png'),Buffer.from(shot.data,'base64'));console.log('Icon preview rendered');return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='landscape'){
    await require('./browser-landscape.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='playback-review'){
    await require('./browser-playback-review.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='cache-switch'){
    await require('./browser-cache-switch.cjs')({page,evaluate,wait});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='playback-polling'){
    await require('./browser-playback-polling.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='sorting-review'){
    await require('./browser-sorting-review.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='playlist-track-sorting'){
    await require('./browser-playlist-track-sorting.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='priority-leave'){
    await require('./browser-priority-leave.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='sheet-gestures'){
    await require('./browser-sheet-gestures.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='timer-wheel'){
    await require('./browser-timer-wheel.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='polish'){
    await require('./browser-polish.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='range-select'){
    await require('./browser-range-select.cjs')({page,evaluate,wait,delay});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='track-source-correction'){
    await require('./browser-track-source-correction.cjs')({page,evaluate,wait,delay});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='backup-accounts'){
    await require('./browser-backup-accounts.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='personal-ui'){
    await require('./browser-personal-ui.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='refinements'){
    await require('./browser-refinements.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='playback-ui'){
    await require('./browser-playback-ui.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='sliders'){
    await require('./browser-sliders.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='sleep-ab'){
    await require('./browser-sleep-ab.cjs')({page,evaluate,wait,delay,root});return;
  }
  if(process.env.VUTRON_TEST_SCENARIO==='navigation-review'){
    await require('./browser-navigation-review.cjs')({page,evaluate,wait,delay,root});return;
  }
  await evaluate("window.featureHarness.store.navigateTo('player')");await delay(500);
  const click=(selector,label)=>evaluate("(()=>{const e=Array.from(document.querySelectorAll("+JSON.stringify(selector)+")).find(e=>e.textContent.includes("+JSON.stringify(label)+"));if(!e)throw new Error('Missing button '+ "+JSON.stringify(label)+");e.click()})()");
  await evaluate("window.commentTrigger=Array.from(document.querySelectorAll('.player-page button')).find(e=>e.textContent.includes('歌曲评论'));window.commentTrigger.focus();window.commentTrigger.click()");
  await wait("document.querySelector('.comment-row')");
  assert.equal(await evaluate("document.querySelector('.app-shell').inert"),true);
  const key=async(name,modifiers=0)=>{
    await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:name,code:name,windowsVirtualKeyCode:name==='Tab'?9:27,modifiers});
    await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:name,code:name,windowsVirtualKeyCode:name==='Tab'?9:27,modifiers});
  };
  await evaluate("window.focusableComments=()=>Array.from(document.querySelector('.comments-sheet').querySelectorAll('button,input,textarea,select,a[href],summary,[tabindex]')).filter(e=>e.tabIndex>=0&&!e.matches(':disabled')&&e.getClientRects().length>0);window.focusableComments().at(-1).focus()");
  await key('Tab');
  assert.equal(await evaluate("document.activeElement===window.focusableComments()[0]"),true);
  await key('Tab',8);
  assert.equal(await evaluate("document.activeElement===window.focusableComments().at(-1)"),true);
  await evaluate("window.commentTrigger.focus()");
  assert.equal(await evaluate("document.querySelector('.comments-sheet').contains(document.activeElement)"),true);
  assert.equal(await evaluate("document.querySelector('.comment-content').textContent"),'<img src=x onerror=alert(1)> Plain text');
  assert.equal(await evaluate("document.querySelector('.comments-sheet img')"),null);
  await click('.comment-row .comment-actions button','3');await delay(200);
  assert.equal(await evaluate("document.querySelector('.comment-actions [aria-pressed=true]').textContent.trim()"),'4');
  await click('.comment-row .comment-actions button','楼层回复');await wait("document.querySelector('.comment-floor article')");
  assert.ok(await evaluate("document.querySelector('.comment-floor').textContent.includes('该评论已删除')"));
  await evaluate("(()=>{const e=document.querySelector('.comment-composer textarea');e.value='My comment';e.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.comment-composer').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))})()");
  await wait("window.featureHarness.backend.counts.add===1");await wait("document.querySelector('.comment-content').textContent==='My comment'");
  await click('.comment-row .comment-actions button','删除');await wait("document.querySelector('.action-dialog')");
  assert.equal(await evaluate("document.querySelector('.comments-layer').inert"),true);
  assert.equal(await evaluate("document.querySelector('.action-dialog').closest('[inert]')"),null);
  assert.equal(await evaluate("document.querySelector('.action-dialog').contains(document.activeElement)"),true);
  await key('Escape');await wait("!document.querySelector('.action-dialog')");
  assert.equal(await evaluate("Boolean(document.querySelector('.comments-sheet'))"),true);
  for(let i=0;i<10&&!await evaluate("document.querySelector('.comments-sheet').contains(document.activeElement)");i++)await delay(100);
  assert.equal(await evaluate("document.querySelector('.comments-sheet').contains(document.activeElement)"),true,
    JSON.stringify(await evaluate("({active:document.activeElement?.outerHTML?.slice(0,300),inert:Array.from(document.querySelectorAll('[inert]')).map(node=>node.className),layers:Array.from(document.querySelectorAll('[aria-modal=true]')).map(node=>({class:node.className,inert:node.closest('[inert]')?.className}))})")));
  await click('.comment-row .comment-actions button','删除');await wait("document.querySelector('.action-dialog')");
  await evaluate("document.querySelector('.action-dialog [data-default-action]').click()");await wait("window.featureHarness.backend.counts.delete===1");
  await click('.comments-sheet header button','');await delay(300);
  assert.equal(await evaluate("document.activeElement===window.commentTrigger"),true);
  assert.equal(await evaluate("document.querySelector('.app-shell').inert"),false);
  await evaluate("window.commentMenuTrigger=document.querySelector('.player-title-row [data-track-menu-button]');window.commentMenuTrigger.focus();window.commentMenuTrigger.click()");await wait("document.querySelector('.track-action-menu')");
  await click('.track-action-options button','歌曲评论');await wait("document.querySelector('.comments-sheet')");
  await wait("!document.querySelector('.track-action-menu')");
  await key('Escape');await wait("!document.querySelector('.comments-sheet')");
  assert.equal(await evaluate("document.activeElement===window.commentMenuTrigger"),true);
  await evaluate("document.querySelector('.playback-tuning-button').click()");await wait("document.querySelector('[aria-label=\"全局倍速\"]')&&!document.querySelector('[aria-label=\"全局倍速\"]').disabled");
  assert.equal(await evaluate("document.querySelector('[aria-label=\"全局倍速\"]').value"),'1');
  await evaluate("(()=>{const e=document.querySelector('[aria-label=\"全局倍速\"]');e.value='1.5';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()");
  await wait('window.featureHarness.store.playback.rate===1.5');
  await key('Escape');await wait("!document.querySelector('.tuning-sheet')");
  await evaluate("window.featureHarness.store.navigateTo('settings')");await wait("document.querySelector('[data-settings-section=cache] > summary')");
  await evaluate("document.querySelector('[data-settings-section=cache] > summary').click()");await wait("document.querySelector('.prefetch-setting input')&&!document.querySelector('.prefetch-setting input').disabled");
  await evaluate("(()=>{const e=Array.from(document.querySelectorAll('label')).find(e=>e.textContent.includes('Wi-Fi 下预取'));e.querySelector('input').click()})()");
  await wait("JSON.parse(localStorage.getItem('feature-tuning')).prefetchWifi===true");
  await evaluate('window.featureReady=false');await page.send('Page.reload');await wait('window.featureReady===true');await evaluate("window.featureHarness.store.navigateTo('player')");await delay(500);
  assert.equal(await evaluate("document.querySelector('.playback-tuning-button').textContent.trim()"),'1.50×');
  await evaluate("window.featureHarness.backend.setConnected(false)");await delay(300);
  const before=await evaluate('window.featureHarness.backend.counts.comments||0');
  await evaluate("window.featureHarness.store.navigateTo('player')");await delay(400);
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.player-page button')).some(e=>e.textContent.includes('歌曲评论'))"),false);
  assert.equal(await evaluate('window.featureHarness.backend.counts.comments||0'),before);
  await page.send('Emulation.setDeviceMetricsOverride',{width:320,height:740,deviceScaleFactor:1,mobile:true});
  await evaluate("window.featureHarness.backend.setConnected(true)");await delay(250);await click('.player-page button','歌曲评论');await wait("document.querySelector('.comment-row')");await delay(1200);
  assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
  const picture=await page.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(root,process.env.VUTRON_TEST_SCREENSHOT||'mobile-features-comments.png'),Buffer.from(picture.data,'base64'));
  await click('.comments-sheet header button','');await wait("!document.querySelector('.comments-sheet')");
  await evaluate('window.featureHarness.backend.setCommentCount(360)');
  await click('.player-page button','歌曲评论');await wait("document.querySelectorAll('.comment-row').length===30");
  const scrollBottom=async()=>{
    await evaluate("document.querySelector('.comments-sheet').scrollTop=0");await delay(100);
    await evaluate("(()=>{const sheet=document.querySelector('.comments-sheet');sheet.scrollTop=sheet.scrollHeight})()");
  };
  for(let loaded=30;loaded<300;loaded+=30){
    await scrollBottom();await wait("document.querySelectorAll('.comment-row').length==="+(loaded+30));
  }
  const requestsAtLimit=await evaluate('window.featureHarness.backend.counts.comments');
  for(let i=0;i<3;i++){await scrollBottom();await delay(180)}
  assert.equal(await evaluate('window.featureHarness.backend.counts.comments'),requestsAtLimit);
  assert.ok(await evaluate("document.querySelector('.comment-count').textContent.includes('300')&&document.querySelector('.comment-count').textContent.includes('360')"));
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.comment-row')).contentVisibility"),'auto');
  await click('.comment-more button','继续加载');await wait("document.querySelectorAll('.comment-row').length===330");
  assert.equal(await evaluate('window.featureHarness.backend.counts.comments'),requestsAtLimit+1);
  await scrollBottom();await delay(300);
  assert.equal(await evaluate('window.featureHarness.backend.counts.comments'),requestsAtLimit+1);
  await click('.comment-more button','继续加载');await wait("document.querySelectorAll('.comment-row').length===360");
  assert.ok(await evaluate("document.querySelector('.comment-more').textContent.includes('没有更多评论')"));
  await click('.comments-sheet header button','');await wait("!document.querySelector('.comments-sheet')");
  await evaluate("(async()=>{window.reviewPlugin=(await import('/src/platform/vutronPlugin.ts')).vutronPlugin;window.originalCacheRead=window.reviewPlugin.getCachedTracks;window.cacheRows=Array.from({length:160},(_,i)=>({id:1000+i,name:'Cached '+i,cached:true,localUri:'file:///cache/'+i+'.audio',artists:['Cache']}));window.reviewPlugin.getCachedTracks=async()=>({tracks:structuredClone(window.cacheRows)});await window.featureHarness.store.loadCacheStatus(false);window.featureHarness.store.navigateTo('library')})()");
  await delay(350);await click('.segmented-control button','缓存与离线');
  await wait("document.querySelectorAll('.offline-content .track-row').length>0&&document.querySelectorAll('.offline-content .track-row').length<80");
  assert.equal(await evaluate('window.featureHarness.store.cachedTracks.length'),160);
  await evaluate("window.scrollTo({top:document.scrollingElement.scrollHeight,behavior:'instant'})");
  await wait("Array.from(document.querySelectorAll('.offline-content .track-copy b')).some(row=>row.textContent==='Cached 159')");
  const stableCacheAnchor=()=>evaluate("(async()=>{let previous='',stable=0,current;for(let frame=0;frame<20;frame++){await new Promise(requestAnimationFrame);const row=Array.from(document.querySelectorAll('.offline-content .track-row')).find(row=>row.getBoundingClientRect().bottom>0);current={name:row.querySelector('b').textContent,top:row.getBoundingClientRect().top};const key=JSON.stringify(current);stable=key===previous?stable+1:0;previous=key;if(stable>=3)return current}throw new Error('Cached row measurements did not settle')})()");
  const cacheAnchor=await stableCacheAnchor();
  await evaluate('window.featureHarness.store.loadCacheStatus(false)');await delay(150);
  assert.ok(await evaluate("document.querySelectorAll('.offline-content .track-row').length")<80);
  const refreshedAnchor=await stableCacheAnchor();
  assert.equal(refreshedAnchor.name,cacheAnchor.name);assert.ok(Math.abs(refreshedAnchor.top-cacheAnchor.top)<1);
  assert.equal(await evaluate('window.featureHarness.store.cachedTracks.length'),160);
  await evaluate("window.reviewPlugin.getCachedTracks=window.originalCacheRead;window.searchRequests=[];window.reviewPlugin.search=async query=>{window.searchRequests.push({...query});return {items:[{id:query.page,name:query.keywords+' page '+query.page}],count:4,page:query.page,nextPage:query.page+1}};window.featureHarness.store.navigateTo('search')");
  await evaluate("window.featureHarness.store.runSearch('tracks','Alpha',true)");
  await evaluate("window.featureHarness.store.searchKeywords='Beta';window.featureHarness.store.loadMoreSearch()");
  assert.deepEqual(await evaluate('window.searchRequests.map(q=>[q.keywords,q.page])'),[['Alpha',1],['Alpha',2]]);
  assert.deepEqual(await evaluate('window.featureHarness.store.searchResults.map(row=>row.name)'),['Alpha page 1','Alpha page 2']);
  assert.equal(await evaluate('window.featureHarness.store.searchKeywords'),'Beta');
  await evaluate("window.featureHarness.store.runSearch('tracks','Beta',true)");
  assert.deepEqual(await evaluate('window.featureHarness.store.searchResults.map(row=>row.name)'),['Beta page 1']);
  await evaluate("window.featureHarness.store.navigateTo('player')");await delay(350);
  await evaluate("window.queueReturnFocus=document.querySelector('.playback-queue-button');window.queueReturnFocus.focus();window.queueReturnFocus.click()");
  await wait("document.querySelector('.queue-panel')&&document.querySelector('.queue-panel').contains(document.activeElement)");
  assert.equal(await evaluate("document.querySelector('.app-shell').inert"),true);
  await evaluate("window.queueControls=()=>Array.from(document.querySelector('.queue-panel').querySelectorAll('button,input,select,textarea,a[href],summary,[tabindex]')).filter(e=>e.tabIndex>=0&&!e.matches(':disabled')&&e.getClientRects().length>0);window.queueControls().at(-1).focus()");
  await key('Tab');assert.equal(await evaluate('document.activeElement===window.queueControls()[0]'),true);
  await key('Tab',8);assert.equal(await evaluate('document.activeElement===window.queueControls().at(-1)'),true);
  await key('Escape');await wait("!document.querySelector('.queue-panel')");
  assert.equal(await evaluate('document.activeElement===window.queueReturnFocus'),true);
  assert.equal(await evaluate("document.querySelector('.app-shell').inert"),false);
  console.log('PASS: real App cache refresh keeps 160 rows; search query snapshots prevent mixed pages; queue keyboard/focus/inert; comment 300 cap and existing interactions');
 }catch(error){console.error('Feature interaction:',error.message);if(page&&process.env.VUTRON_TEST_SCENARIO==='priority-leave')try{const diagnostic=await page.send('Runtime.evaluate',{expression:'JSON.stringify({href:location.href,ready:document.readyState,errors:window.priorityBootErrors,harness:!!window.featureHarness,tab:window.featureHarness?.store.activeTab,html:document.documentElement.outerHTML.slice(0,1500),body:document.body.innerText.slice(-2500),resources:performance.getEntriesByType("resource").map(r=>({url:r.name,duration:r.duration})).slice(-12)})',returnByValue:true});console.error('Priority leave diagnostic:',diagnostic.result.value);console.error('Priority leave browser events:',JSON.stringify(page.events))}catch{}throw error}finally{
  try { await browser?.close() } finally { await server.close() }
 }
}
main().catch(error=>{console.error(error);process.exitCode=1});
