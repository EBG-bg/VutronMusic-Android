const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const crypto = require('node:crypto')
const { validateResult } = require('../src/main/assets/sources-runtime/plugin-contract.cjs')
const source = fs.readFileSync(path.join(__dirname, '../src/main/assets/sources-runtime/plugins/bilibili.js'), 'utf8')
const plain = value => JSON.parse(JSON.stringify(value))

function fixture(initial = {}) {
  let account = initial
  const store = new Map(), routes = new Map(), calls = [], plugin = {}
  const api = {
    db: { get: async () => account, set: async (_, value) => { account = value } },
    store: { get: async key => store.get(key), set: async (key, value) => { store.set(key, value) } },
    utils: { md5: value => crypto.createHash('md5').update(value).digest('hex') },
    http: { get: async (url, params, headers, raw) => {
      const route = new URL(url)
      assert.ok(['api.bilibili.com', 'passport.bilibili.com'].includes(route.hostname))
      calls.push(plain({ path: route.pathname, params, headers, raw }))
      assert.ok(routes.has(route.pathname), 'Unexpected endpoint: ' + route.pathname)
      return routes.get(route.pathname)(params, headers, raw)
    } }
  }
  vm.runInNewContext(source, { exports: plugin, api, URL, URLSearchParams, Buffer, console }, { timeout: 1000 })
  return { plugin, calls, routes, store, account: () => account,
    reply(endpoint, data) { routes.set(endpoint, () => ({ code: 0, data })) } }
}

test('QR waiting/confirmation never creates a session, success persists it without exposing cookies', async () => {
  const f = fixture()
  f.reply('/x/passport-login/web/qrcode/generate', { qrcode_key: 'synthetic-key', url: 'https://passport.bilibili.com/login' })
  let status = 86101
  f.routes.set('/x/passport-login/web/qrcode/poll', () => ({
    data: { code: 0, data: { code: status } },
    headers: { 'set-cookie': ['SESSDATA=test-session; Path=/', 'bili_jct=test-csrf; Path=/', 'DedeUserID=123; Path=/'] }
  }))
  await f.plugin.loginQrKey()
  const poll = () => f.plugin.loginQrCodeCheck({ qrcode: 'synthetic-key' })
  assert.equal((await poll()).code, 801)
  assert.equal(f.account().cookie, undefined)
  status = 86090
  assert.equal((await poll()).code, 802)
  status = 0
  assert.equal((await poll()).code, 803)
  const publicAccount = await f.plugin.getAccount()
  assert.equal(publicAccount.loggedIn, true)
  assert.equal(publicAccount.user.userId, '123')
  assert.ok(f.account().cookie.includes('SESSDATA=test-session'))
  assert.ok(!JSON.stringify(publicAccount).includes('test-session'))
  assert.equal((await poll()).code, 800)
  assert.ok(f.calls.every(call => !call.headers.Cookie))
  await f.plugin.doLogout()
  assert.equal((await f.plugin.getAccount()).loggedIn, false)
})

test('expired or superseded QR codes cannot issue a polling request', async () => {
  const f = fixture()
  f.store.set('bilibiliPendingQr', { key: 'old', expires: Date.now() - 1 })
  assert.equal((await f.plugin.loginQrCodeCheck({ qrcode: 'old' })).code, 800)
  f.store.set('bilibiliPendingQr', { key: 'new', expires: Date.now() + 10000 })
  assert.equal((await f.plugin.loginQrCodeCheck({ qrcode: 'old' })).code, 800)
  assert.equal(f.calls.length, 0)
})

test('own public/private favourites retain read-only identity; requesting another user private folders is rejected', async () => {
  const f = fixture({ userId: '123', cookie: 'SESSDATA=test-session' })
  f.reply('/x/v3/fav/folder/created/list', { list: [
    { id: 11, title: 'Public', attr: 0, media_count: 1 },
    { id: 12, title: 'Private', attr: 1, media_count: 2 }
  ] })
  assert.equal((await f.plugin.userPlaylist()).playlists.length, 2)
  const privateRows = (await f.plugin.userPlaylist({ visibility: 'private' })).playlists
  assert.equal(privateRows.length, 1)
  assert.equal(privateRows[0].id, '12')
  assert.equal(privateRows[0].isPrivate, true)
  assert.equal(privateRows[0].sourceContext.readOnly, true)
  const before = f.calls.length
  await assert.rejects(f.plugin.userPlaylist({ ownerId: '456', visibility: 'private' }), { code: 'BILIBILI_FORBIDDEN' })
  assert.equal(f.calls.length, before)
})

test('directory pages retain covers and private folders without fetching every folder detail', async () => {
  const f = fixture({ userId: '123', cookie: 'SESSDATA=test-session' })
  f.routes.set('/x/v3/fav/folder/created/list', ({ pn, ps }) => {
    assert.equal(ps, 20)
    return { code: 0, data: { count: 2, has_more: pn === 1, list: [{ id: pn, title: 'Folder', attr: pn === 2 ? 1 : 0,
      cover: '//i0.hdslb.com/bfs/archive/test.jpg' }] } }
  })
  const result = await f.plugin.userPlaylist({ visibility: 'private' })
  assert.equal(result.playlists.length, 1); assert.equal(result.playlists[0].id, '2')
  assert.equal(f.calls.length, 2)
  const image = await f.plugin.getPic({ url: new URL(result.playlists[0].picUrl).searchParams.get('url') })
  assert.equal(image.url, 'https://i0.hdslb.com/bfs/archive/test.jpg')
  assert.equal(image.headers.Referer, 'https://www.bilibili.com/')
  assert.equal(image.headers.Cookie, undefined)
  for (const url of ['http://i0.hdslb.com/a', 'https://i0.hdslb.com.evil.invalid/a', 'https://token@i0.hdslb.com/a', 'https://i0.hdslb.com:123/a'])
    await assert.rejects(f.plugin.getPic({ url }), { code: 'BILIBILI_MEDIA_HOST' })
})

test('malformed or repeated directory pages fail without silently returning an incomplete catalogue', async () => {
  const f = fixture()
  f.reply('/x/v3/fav/folder/created/list', { count: 2, list: null })
  await assert.rejects(f.plugin.userPlaylist({ ownerId: '123' }), { code: 'BILIBILI_INVALID_RESPONSE' })
  f.reply('/x/v3/fav/folder/created/list', { count: 2, list: [{ id: 1, title: 'Same' }], has_more: true })
  await assert.rejects(f.plugin.userPlaylist({ ownerId: '123' }), { code: 'BILIBILI_INVALID_RESPONSE' })
  assert.equal(f.calls.length, 3)
})

test('favourite paging is 20 items and multipart expansion keeps P-specific stable IDs and durations', async () => {
  const f = fixture(), bvid = 'BV1234567890'
  f.reply('/x/v3/fav/resource/list', { info: { id: 11, title: 'Folder', media_count: 2, upper: { mid: 123 } },
    medias: [{ bvid, id: 1, title: 'Video', page: 2, type: 2, duration: 300 }], has_more: true })
  const detail = await f.plugin.getPlaylistDetail({ mediaId: '11' })
  assert.equal(f.calls[0].params.ps, 20)
  assert.equal(detail.data.tracks[0].duration, 0)
  assert.equal(detail.data.tracks[0].id, bvid + ':p1')
  await f.plugin.getPlaylistTracks(detail.data.sourceContext)
  assert.equal(f.calls[1].params.pn, 2)
  assert.equal(f.calls[1].params.ps, 20)
  f.reply('/x/web-interface/view', { bvid, title: 'Video', videos: 2, pages: [
    { page: 1, cid: 31, part: 'One', duration: 100 }, { page: 2, cid: 32, part: 'Two', duration: 200 }
  ] })
  const parts = (await f.plugin.getTrackDetail({ bvid })).data
  assert.deepEqual(plain(parts.map(row => [row.id, row.duration, row.sourceContext.cid])),
    [[bvid + ':p1', 100000, '31'], [bvid + ':p2', 200000, '32']])
})

function playbackFixture(account) {
  const f = fixture(account)
  f.reply('/x/web-interface/nav', { wbi_img: {
    img_url: 'https://i0.hdslb.com/bfs/wbi/' + 'a'.repeat(32) + '.png',
    sub_url: 'https://i0.hdslb.com/bfs/wbi/' + 'b'.repeat(32) + '.png'
  } })
  return f
}

test('public video search needs neither login nor UID and resolves the chosen part through the playback contract', async () => {
  const f = fixture(), bvid = 'BV1234567890'
  f.routes.set('/x/web-interface/nav', () => ({ code: -101, data: { wbi_img: {
    img_url: 'https://i0.hdslb.com/bfs/wbi/' + 'a'.repeat(32) + '.png',
    sub_url: 'https://i0.hdslb.com/bfs/wbi/' + 'b'.repeat(32) + '.png'
  } } }))
  f.routes.set('/x/web-interface/wbi/search/type', params => {
    assert.equal(params.search_type, 'video')
    assert.equal(params.keyword, '钢琴')
    assert.equal(params.page_size, '20')
    assert.match(params.w_rid, /^[0-9a-f]{32}$/)
    const result = params.page === '1' ? [
      { type: 'video', bvid, title: '<em class="keyword">钢琴</em> &amp; Strings', author: '<em>Player</em>', duration: '1:02:03', pic: '//i0.hdslb.com/cover' },
      { type: 'video', bvid, title: 'Duplicate' },
      { type: 'activity', bvid: 'BV1234567891', title: 'Not a video' },
      { type: 'video', bvid: 'unknown', title: 'Not playable' }
    ] : [{ type: 'video', bvid: 'BV1234567892', title: 'Solo', author: 'Pianist', duration: '12:34' }]
    return { code: 0, data: { result, numResults: 21, numPages: 2 } }
  })
  const search = async params => validateResult('search', plain(await f.plugin.search({ keywords: ' 钢琴 ', tab: 'tracks', ...params })))
  const first = await search({ reset: true })
  assert.equal(first.data.length, 1)
  const track = first.data[0]
  assert.equal(track.id, bvid + ':p1')
  assert.equal(track.name, '钢琴 & Strings')
  assert.equal(track.artists[0].name, 'Player')
  assert.equal(track.duration, 3723000)
  assert.equal(track.sourceContext.bvid, bvid)
  assert.deepEqual(first.sourceContext, { page: 2, hasMore: true })
  const second = await search({ sourceContext: first.sourceContext })
  assert.equal(second.data[0].duration, 754000)
  assert.equal(second.sourceContext.hasMore, false)
  const before = f.calls.length
  assert.equal((await search({ sourceContext: second.sourceContext })).data.length, 0)
  assert.equal((await search({ keywords: '  ' })).data.length, 0)
  assert.equal(f.calls.length, before)
  f.reply('/x/web-interface/view', { bvid, title: '钢琴 & Strings', videos: 2, pages: [
    { page: 1, cid: 31, part: 'One', duration: 100 }, { page: 2, cid: 32, part: 'Two', duration: 200 }
  ] })
  const parts = validateResult('getTrackDetail', plain(await f.plugin.getTrackDetail({ sourceContext: track.sourceContext }))).data
  assert.equal(parts[1].id, bvid + ':p2')
  f.reply('/x/player/wbi/playurl', { dash: { audio: [{ codecs: 'mp4a.40.2', baseUrl: 'https://audio.bilivideo.com/part.m4s' }] } })
  const resolved = validateResult('songUrl', plain(await f.plugin.songUrl({ sourceContext: parts[1].sourceContext })))
  assert.equal(f.calls.at(-1).params.cid, '32')
  assert.equal(new URL(resolved.data.url[0]).searchParams.get('bvid'), bvid)
  assert.ok(f.calls.every(call => !call.headers.Cookie))
})

test('search leaves saved account credentials off public calls and reports provider errors', async () => {
  const f = playbackFixture({ userId: '123', cookie: 'SESSDATA=test-session' })
  const endpoint = '/x/web-interface/wbi/search/type'
  f.routes.set(endpoint, () => ({ code: -412 }))
  await assert.rejects(f.plugin.search({ keywords: 'piano' }), { code: 'BILIBILI_RATE_LIMITED' })
  f.reply(endpoint, { numResults: 1, result: null })
  await assert.rejects(f.plugin.search({ keywords: 'piano' }), { code: 'BILIBILI_INVALID_RESPONSE' })
  f.reply(endpoint, { numResults: 0 })
  assert.equal((await f.plugin.search({ keywords: 'piano' })).data.length, 0)
  assert.ok(f.calls.every(call => !call.headers.Cookie))
})

test('audio resolution selects AAC for the requested P and CDN requests never receive account cookies', async () => {
  const f = playbackFixture({ userId: '123', cookie: 'SESSDATA=test-session' })
  f.reply('/x/player/wbi/playurl', { dash: { audio: [
    { codecs: 'ec-3', mimeType: 'audio/mp4', bandwidth: 500000, baseUrl: 'https://audio.bilivideo.com/unused' },
    { codecs: 'mp4a.40.2', mimeType: 'audio/mp4', bandwidth: 128000, baseUrl: 'https://audio.bilivideo.com/p2.m4s' }
  ] } })
  const result = await f.plugin.songUrl({ bvid: 'BV1234567890', page: 2, cid: '32' })
  const request = f.calls.find(call => call.path === '/x/player/wbi/playurl')
  assert.equal(request.params.cid, '32')
  assert.match(request.params.w_rid, /^[a-f0-9]{32}$/)
  const stream = await f.plugin.getStream({ url: new URL(result.data.url[0]).searchParams.get('url') })
  assert.equal(stream.url, 'https://audio.bilivideo.com/p2.m4s')
  assert.equal(stream.headers.Cookie, undefined)
  assert.equal(stream.headers.Referer, 'https://www.bilibili.com/')
  await assert.rejects(f.plugin.getStream({ url: 'https://example.invalid/audio' }), { code: 'BILIBILI_MEDIA_HOST' })
  f.reply('/x/player/wbi/playurl', { is_preview: true })
  await assert.rejects(f.plugin.songUrl({ bvid: 'BV1234567890', cid: '32' }), { code: 'BILIBILI_RESTRICTED_AUDIO' })
})

test('the local CDN host stays playable and its accepted backups are retained', async () => {
  const f = playbackFixture()
  f.reply('/x/player/wbi/playurl', { dash: { audio: [{ codecs: 'mp4a.40.2', mimeType: 'audio/mp4', bandwidth: 228222,
    baseUrl: 'https://upos-lcdn-cqgl01.solseed.cn/a.m4s',
    backupUrl: ['https://upos-sz-mirrorcos.bilivideo.com/a.m4s'] }] } })
  const result = await f.plugin.songUrl({ bvid: 'BV1234567890', cid: '32' })
  const candidates = result.data.url.map(value => new URL(value).searchParams.get('url'))
  assert.deepEqual(plain(candidates.map(value => new URL(value).hostname)),
    ['upos-lcdn-cqgl01.solseed.cn', 'upos-sz-mirrorcos.bilivideo.com'])
  const stream = await f.plugin.getStream({ url: candidates[0], bvid: 'BV1234567890' })
  assert.equal(new URL(stream.url).hostname, 'upos-lcdn-cqgl01.solseed.cn')
  assert.equal(stream.headers.Referer, 'https://www.bilibili.com/video/BV1234567890/')
})

test('an unknown primary CDN host falls back to the checked backups instead of failing the track', async () => {
  const f = playbackFixture()
  f.reply('/x/player/wbi/playurl', { dash: { audio: [{ codecs: 'mp4a.40.2', mimeType: 'audio/mp4', bandwidth: 228222,
    baseUrl: 'https://cdn.example-newnet.invalid/a.m4s',
    backupUrl: ['https://upos-sz-mirrorhw.bilivideo.com/a.m4s'] }] } })
  const result = await f.plugin.songUrl({ bvid: 'BV1234567890', cid: '32' })
  assert.deepEqual(plain(result.data.url.map(value => new URL(new URL(value).searchParams.get('url')).hostname)),
    ['upos-sz-mirrorhw.bilivideo.com'])
  f.reply('/x/player/wbi/playurl', { dash: { audio: [{ codecs: 'mp4a.40.2', mimeType: 'audio/mp4', bandwidth: 228222,
    baseUrl: 'https://cdn.example-newnet.invalid/a.m4s' }] } })
  await assert.rejects(f.plugin.songUrl({ bvid: 'BV1234567890', cid: '32' }), { code: 'BILIBILI_MEDIA_HOST' })
})

test('AAC resolution exhausts one representation before falling back and never mixes mirrors across bitrates', async () => {
  const f = playbackFixture()
  const resolve = async audio => {
    f.reply('/x/player/wbi/playurl', { dash: { audio } })
    const result = await f.plugin.songUrl({ bvid: 'BV1234567890', cid: '32' })
    return plain(result.data.url.map(value => new URL(value).searchParams.get('url')))
  }
  const low = { codecs: 'mp4a.40.2', bandwidth: 64000, base_url: 'https://audio.bilivideo.net/low.m4s' }
  const high = { codecs: 'mp4a.40.2', bandwidth: 192000, baseUrl: 'https://notsolseed.cn/a.m4s' }
  const peer = 'https://xy.mcdn.bilivideo.cn/hi.m4s'
  const direct = 'https://cdn.solseed.cn/hi.m4s'
  const mirror = 'https://audio.bilivideo.com/hi.m4s'
  assert.deepEqual(await resolve([low, { ...high, backup_url: [peer, 'bad url', direct, direct, mirror] }]),
    [direct, mirror, peer])
  assert.deepEqual(await resolve([low, { ...high, backupUrl: ['bad url', 'https://solseed.cn.invalid/x'] }]), [low.base_url])
  assert.deepEqual(await resolve([high, { ...high, baseUrl: direct }, low]), [direct])
  await assert.rejects(resolve([high, { ...low, base_url: 'bad url' }]), { code: 'BILIBILI_MEDIA_HOST' })
  await assert.rejects(resolve([{ ...low, base_url: '' }, { ...high, codecs: 'ec-3' }]), { code: 'BILIBILI_AUDIO_UNAVAILABLE' })
  await assert.rejects(f.plugin.getStream({ url: 'bad url' }), { code: 'BILIBILI_MEDIA_HOST' })
})

test('late direct mirrors displace peers within the three unique URL limit', async () => {
  const f = playbackFixture()
  const peers = ['a', 'b', 'c', 'd'].map(id => 'https://' + id + '.mcdn.bilivideo.cn/track')
  const direct = ['a', 'b', 'c', 'd'].map(id => 'https://' + id + '.bilivideo.net/track')
  const resolve = async backupUrl => {
    f.reply('/x/player/wbi/playurl', { dash: { audio: [{ codecs: 'mp4a.40.2', baseUrl: peers[0], backupUrl }] } })
    const result = await f.plugin.songUrl({ bvid: 'BV1234567890', cid: '32' })
    return plain(result.data.url.map(value => new URL(value).searchParams.get('url')))
  }
  assert.deepEqual(await resolve(peers), peers.slice(0, 3))
  assert.deepEqual(await resolve([...peers, direct[0]]), [direct[0], peers[0], peers[1]])
  assert.deepEqual(await resolve([...peers, direct[0].replace('https:', 'http:'), ...direct]), direct.slice(0, 3))
  assert.deepEqual(await resolve(direct[0]), [direct[0], peers[0]])
})
