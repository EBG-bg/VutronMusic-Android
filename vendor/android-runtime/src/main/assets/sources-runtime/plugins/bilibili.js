/** Read-only Bilibili account, public video search and favourites. Playback requests audio only. */
const API = 'https://api.bilibili.com'
const PASSPORT = 'https://passport.bilibili.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const COOKIE_NAMES = new Set(['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid'])
const MIXIN = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52]
let wbi = { key: '', expires: 0 }

exports.meta = { name: 'Bilibili', icon: '', type: 'library', capabilities: {
  matchTrack: false, getLyric: false, getComments: false,
  comment: { read: false, like: false, submit: false, floor: false, types: [] },
  mv: { detail: false, like: false, subscribe: false }
} }
function fail(code) { throw Object.assign(new Error(code), { code }) }
function context(params = {}) { return { ...(params.sourceContext || {}), ...params } }
function positive(value) {
  const text = String(value ?? '')
  if (!/^[1-9]\d{0,15}$/.test(text) || !Number.isSafeInteger(Number(text))) fail('BILIBILI_INVALID_ID')
  return text
}
function pageNumber(value) { const n = Number(value || 1); if (!Number.isInteger(n) || n < 1 || n > 100000) fail('BILIBILI_INVALID_PAGE'); return n }
function bv(value) { if (!/^BV[0-9A-Za-z]{10}$/.test(String(value))) fail('BILIBILI_INVALID_VIDEO'); return String(value) }
function picture(url) { const value = String(url || '').replace(/^http:/, 'https:').replace(/^\/\//, 'https://'); return value.startsWith('https://') ? value : '' }
function artwork(url) { const value = picture(url); return value ? `vutron://bilibili-artwork?url=${encodeURIComponent(value)}` : '' }
function headers(cookie = '') { return { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', ...(cookie ? { Cookie: cookie } : {}) } }
async function account() { return await api.db.get('PluginData') || {} }
async function request(path, params = {}, cookie, raw = false, passport = false) {
  const credentials = cookie === undefined ? (await account()).cookie || '' : cookie
  const response = await api.http.get((passport ? PASSPORT : API) + path, params, headers(credentials), raw)
  const body = raw ? response.data : response
  if (!body || typeof body !== 'object') fail('BILIBILI_INVALID_RESPONSE')
  if (body.code !== 0) {
    if (body.code === -101 && path === '/x/web-interface/nav' && body.data?.wbi_img) return body.data;
    if (body.code === -101) fail('BILIBILI_LOGIN_REQUIRED')
    if (body.code === -403 || body.code === 403) fail('BILIBILI_FORBIDDEN')
    if (body.code === -404 || body.code === 62002 || body.code === 62012) fail('BILIBILI_UNAVAILABLE')
    if ([-352, -412, -509].includes(body.code)) fail('BILIBILI_RATE_LIMITED')
    fail('BILIBILI_API_' + Number(body.code))
  }
  return raw ? response : body.data
}
function profile(data = {}) { return { userId: String(data.mid || data.userId || 0), nickname: String(data.uname || data.name || data.nickname || ''),
  avatarUrl: picture(data.face || data.avatarUrl), isVip: Boolean(data.vipStatus || data.vip?.status), signature: '' } }
function rememberWbi(data) {
  const images = data?.wbi_img
  if (!images) return
  const raw = [images.img_url, images.sub_url].map(url => String(url || '').split('/').pop().split('.')[0]).join('')
  if (raw.length === 64) wbi = { key: MIXIN.map(index => raw[index]).join('').slice(0, 32), expires: Date.now() + 10 * 60 * 1000 }
}
async function signed(params) {
  if (Date.now() >= wbi.expires) rememberWbi(await request('/x/web-interface/nav', {}, ''))
  if (!wbi.key || Date.now() >= wbi.expires) fail('BILIBILI_LOGIN_REQUIRED')
  const values = { ...params, wts: Math.floor(Date.now() / 1000) }
  const sorted = Object.fromEntries(Object.keys(values).sort().map(key => [key, String(values[key]).replace(/[!'()*]/g, '')]))
  const query = Object.entries(sorted).map(([key, value]) => encodeURIComponent(key) + '=' + encodeURIComponent(value)).join('&')
  return { ...sorted, w_rid: api.utils.md5(query + wbi.key) }
}
exports.loginQrKey = async () => {
  const result = await request('/x/passport-login/web/qrcode/generate', { source: 'main-fe-header' }, '', false, true)
  if (!result?.qrcode_key || !String(result.url).startsWith('https://')) fail('BILIBILI_INVALID_RESPONSE')
  await api.store.set('bilibiliPendingQr', { key: result.qrcode_key, expires: Date.now() + 180000 })
  return { code: 200, data: { url: result.url, qrcode: result.qrcode_key } }
}
exports.loginQrCodeCheck = async (params = {}) => {
  const key = String(params.qrcode || params.key || params.qrcode_key || '')
  const pending = await api.store.get('bilibiliPendingQr')
  if (!key || key !== pending?.key || Date.now() > pending.expires) return { code: 800, message: 'BILIBILI_QR_EXPIRED' }
  const response = await request('/x/passport-login/web/qrcode/poll', { qrcode_key: key }, '', true, true)
  const result = response.data.data
  if (result?.code === 86101) return { code: 801, message: 'BILIBILI_QR_WAITING' }
  if (result?.code === 86090) return { code: 802, message: 'BILIBILI_QR_CONFIRM' }
  if (result?.code === 86038) { await api.store.set('bilibiliPendingQr', null); return { code: 800, message: 'BILIBILI_QR_EXPIRED' } }
  if (result?.code !== 0) fail('BILIBILI_QR_FAILED')
  const cookies = {}
  const setCookie = response.headers?.['set-cookie'] || []
  for (const line of Array.isArray(setCookie) ? setCookie : [setCookie]) {
    const pair = line.split(';', 1)[0], split = pair.indexOf('=')
    const name = pair.slice(0, split), value = pair.slice(split + 1)
    if (COOKIE_NAMES.has(name) && !/[\r\n;]/.test(value)) cookies[name] = value
  }
  // Web QR may supply the session only on its completion redirect. Never expose that URL.
  if ((!cookies.SESSDATA || !cookies.bili_jct || !cookies.DedeUserID) && result.url) {
    const url = new URL(result.url)
    // The HTTPS passport response can carry an http crossDomain URL (also biligame.com).
    // Read its query locally; never follow this URL or send credentials to it.
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password
      || !['bilibili.com', 'biligame.com'].some(host => url.hostname === host || url.hostname.endsWith('.' + host))) fail('BILIBILI_INVALID_RESPONSE')
    for (const pair of url.search.slice(1).split('&')) {
      const split = pair.indexOf('='), name = pair.slice(0, split), value = pair.slice(split + 1)
      if (COOKIE_NAMES.has(name) && !cookies[name] && !/[\r\n;]/.test(value)) cookies[name] = value
    }
  }
  if (!cookies.SESSDATA || !cookies.bili_jct || !cookies.DedeUserID) fail('BILIBILI_SESSION_MISSING')
  const userId = positive(cookies.DedeUserID), cookie = Object.entries(cookies).map(([key, value]) => key + '=' + value).join('; ')
  // Profile hydration is an explicit systemPing step; a consumed QR login must not depend on a second request.
  const user = profile({ userId })
  await api.db.set('PluginData', { userId, cookie, profile: user })
  await api.store.set('bilibiliPendingQr', null)
  wbi = { key: '', expires: 0 }
  return { code: 803, message: 'BILIBILI_QR_SUCCESS', user }
}
exports.getAccount = async () => {
  const data = await account()
  return { code: 200, baseUrl: '', userName: '', pwd: '', loggedIn: Boolean(data.cookie), user: data.profile || null }
}
exports.systemPing = async () => {
  const previous = await account()
  if (!previous.cookie) return { code: 200, status: 'logout' }
  try {
    const data = await request('/x/web-interface/nav')
    if (!data.isLogin || String(data.mid) !== String(previous.userId)) fail('BILIBILI_LOGIN_REQUIRED')
    rememberWbi(data); await api.db.set('PluginData', { ...previous, profile: profile(data) })
    return { code: 200, status: 'login' }
  } catch (error) {
    if (error.code !== 'BILIBILI_LOGIN_REQUIRED') throw error
    await api.db.set('PluginData', { userId: previous.userId, profile: previous.profile })
    return { code: 200, status: 'logout' }
  }
}
exports.doLogout = async () => { wbi = { key: '', expires: 0 }; await api.store.set('bilibiliPendingQr', null); await api.db.set('PluginData', {}); return { code: 200 } }
function folder(row, owner, own) {
  const upper = row.upper || { mid: owner }, id = positive(row.id)
  return { id, name: String(row.title || ''), picUrl: artwork(row.cover), playCount: Number(row.cnt_info?.play || 0), copywriter: String(row.intro || ''),
    isMine: String(upper.mid || owner) === String(own), trackCount: Number(row.media_count || 0), isPrivate: (Number(row.attr) & 1) === 1,
    pluginId: '', creator: profile(upper), sourceContext: { mediaId: id, ownerId: String(upper.mid || owner), readOnly: true } }
}
exports.userPlaylist = async (params = {}) => {
  const data = context(params), session = await account()
  if (!data.ownerId && !data.up_mid && !session.cookie) fail('BILIBILI_LOGIN_REQUIRED')
  const owner = positive(data.ownerId || data.up_mid || session.userId)
  const visibility = data.visibility || 'all'
  if (!['all', 'public', 'private'].includes(visibility)) fail('BILIBILI_INVALID_FILTER')
  if (visibility === 'private' && (!session.cookie || owner !== String(session.userId))) fail('BILIBILI_FORBIDDEN')
  // Read directory pages with artwork, not one detail request per folder.
  const rows = [], seen = new Set()
  for (let pn = 1; ; pn++) {
    if (pn > 100) fail('BILIBILI_FOLDER_LIMIT')
    const response = await request('/x/v3/fav/folder/created/list', { up_mid: owner, pn, ps: 20, web_location: '333.1387' })
    if (!response || !Array.isArray(response.list) && Number(response.count) !== 0) fail('BILIBILI_INVALID_RESPONSE')
    let added = 0
    for (const row of response.list || []) if (!seen.has(String(row.id))) { seen.add(String(row.id)); rows.push(row); added++ }
    if (!response.has_more) break
    if (!added) fail('BILIBILI_INVALID_RESPONSE')
  }
  const playlists = rows.map(row => folder(row, owner, session.userId)).filter(row => visibility === 'all' || row.isPrivate === (visibility === 'private'))
  return { code: 200, liked: null, playlists, albums: [], sourceContext: {}, hasMore: false, count: playlists.length }
}
function videoTrack(row, part = 1, page) {
  const bvid = String(row.bvid || row.bv_id || ''), available = /^BV[0-9A-Za-z]{10}$/.test(bvid) && (row.type === undefined || row.type === 2) && !(Number(row.attr) & 9)
  const upper = row.upper || row.owner || {}, creator = { id: String(upper.mid || 0), name: String(upper.name || ''), picUrl: artwork(upper.face), pluginId: '', sourceContext: {} }
  // Favourite cards report the whole multipart video's duration, not P1's audio duration.
  const duration = page ? Number(page.duration || 0) : Number(row.page || row.videos || 1) > 1 ? 0 : Number(row.duration || 0)
  return { id: available ? `${bvid}:p${part}` : `unavailable:${row.id || row.aid || 0}`, name: page && part > 1 ? `${row.title} · P${part} ${page.part || ''}` : String(row.title || ''),
    picUrl: artwork(row.cover || row.pic), duration: duration * 1000, alias: [], createTime: Number(row.pubtime || row.pubdate || 0) * 1000,
    album: { id: bvid, name: String(row.title || ''), picUrl: artwork(row.cover || row.pic), pluginId: '', sourceContext: {} },
    no: part, artists: [creator], albumArtists: [creator], mvid: bvid, playCount: Number(row.cnt_info?.play || row.stat?.view || 0), pluginId: '',
    playable: available, reason: available ? '' : 'BILIBILI_UNAVAILABLE', type: 'library',
    sourceContext: { bvid, page: part, ...(page?.cid ? { cid: String(page.cid) } : {}), pageCount: Number(row.page || row.videos || 1),
      durationPending: !page && Number(row.page || row.videos || 1) > 1 } }
}
function searchDuration(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : 0
  if (typeof value !== 'string' || !/^\d{1,5}(?::[0-5]?\d){1,2}$/.test(value)) return 0
  return value.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
}
function searchText(value) {
  // Search hits wrap matching words in <em>. Return plain text only.
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }
  return String(value || '').replace(/<\/?em\b[^>]*>/gi, '')
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => entities[name]).trim()
}
exports.search = async (params = {}) => {
  const input = context(params)
  if (input.tab && input.tab !== 'tracks') return { code: 404, data: [], count: 0, sourceContext: {} }
  const keyword = String(input.keywords || '').trim()
  if (!keyword || input.hasMore === false && !input.reset) return { code: 200, data: [], count: 0, sourceContext: {} }
  const page = input.reset ? 1 : pageNumber(input.page)
  const result = await request('/x/web-interface/wbi/search/type',
    await signed({ search_type: 'video', keyword, page, page_size: 20 }), '')
  if (!result || !Array.isArray(result.result) && Number(result.numResults) !== 0) fail('BILIBILI_INVALID_RESPONSE')
  const rows = [], seen = new Set()
  for (const hit of result.result || []) {
    if (!hit || hit.type && hit.type !== 'video' || !/^BV[0-9A-Za-z]{10}$/.test(hit.bvid || '') || seen.has(hit.bvid)) continue
    const title = searchText(hit.title)
    if (!title) continue
    seen.add(hit.bvid)
    rows.push(videoTrack({
      bvid: hit.bvid, title, duration: searchDuration(hit.duration), pubdate: Number(hit.pubdate) || 0,
      pic: hit.pic, owner: { mid: hit.mid, name: searchText(hit.author) }, stat: { view: Number(hit.play) || 0 },
    }))
  }
  const count = Math.max(rows.length, Number(result.numResults) || 0)
  const hasMore = rows.length > 0 && (result.numPages !== undefined ? page < Number(result.numPages) : page * 20 < count)
  return { code: 200, data: rows, count, sourceContext: { page: page + 1, hasMore } }
}
async function favouritePage(params) {
  const data = context(params), mediaId = positive(data.mediaId || data.id), pn = pageNumber(data.pn)
  const result = await request('/x/v3/fav/resource/list', { media_id: mediaId, pn, ps: 20, order: 'mtime', type: 0, tid: 0, platform: 'web', web_location: '333.1387' })
  if (!result?.info || !Array.isArray(result.medias) && Number(result.info.media_count) > 0) fail('BILIBILI_INVALID_RESPONSE')
  const rows = (result.medias || []).map(row => videoTrack(row))
  const hasMore = Boolean(result.has_more) && rows.length > 0
  return { result, rows, hasMore, next: { mediaId, pn: pn + 1, hasMore, count: Number(result.info.media_count || 0) } }
}
exports.getPlaylistDetail = async (params = {}) => {
  const value = await favouritePage({ ...context(params), pn: 1 }), session = await account()
  const item = folder(value.result.info, value.result.info.upper?.mid, session.userId)
  if (!item.picUrl) item.picUrl = value.rows.find(row => row.picUrl)?.picUrl || ''
  return { code: 200, data: { ...item, subscribed: false, trackIds: value.rows.map(row => row.id), tracks: value.rows,
    updateTime: Number(value.result.info.mtime || 0) * 1000, description: String(value.result.info.intro || ''),
    updateFrequency: null, specialPlaylistInfo: null, tags: [], sourceContext: { ...item.sourceContext, ...value.next } } }
}
exports.getPlaylistTracks = async (params = {}) => {
  const data = context(params)
  if (data.hasMore === false) return { code: 200, data: [], sourceContext: data, hasMore: false, count: Number(data.count || 0) }
  const value = await favouritePage(data)
  return { code: 200, data: value.rows, sourceContext: value.next, hasMore: value.hasMore, count: value.next.count }
}
exports.getTrackDetail = async (params = {}) => {
  const data = context(params), video = await request('/x/web-interface/view', { bvid: bv(data.bvid || String(data.id || '').split(':')[0]) })
  return { code: 200, data: (video.pages || []).map((page, index) => videoTrack(video, Number(page.page || index + 1), page)) }
}
const AUDIO_HOSTS = ['bilivideo.com', 'bilivideo.cn', 'bilivideo.net', 'akamaized.net', 'solseed.cn']
const AUDIO_URL_LIMIT = 3
function audioUrl(value) {
  if (typeof value !== 'string') return null
  let url
  try { url = new URL(value) } catch { return null }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash ||
      !AUDIO_HOSTS.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) return null
  url.protocol = 'https:'
  return url
}
function audioMirrors(rows) {
  const tracks = rows.filter(row => String(row?.codecs || '').startsWith('mp4a') && String(row.mimeType || row.mime_type || 'audio/mp4') === 'audio/mp4')
    .sort((a, b) => Number(b.bandwidth || 0) - Number(a.bandwidth || 0))
  const direct = new Set(), peers = new Set()
  let rejected = false
  function add(value) {
    if (!value) return
    const url = audioUrl(value)
    if (!url) { rejected = true; return }
    const group = url.hostname.endsWith('.mcdn.bilivideo.cn') ? peers : direct
    if (group.size < AUDIO_URL_LIMIT) group.add(url.href)
  }
  // Prefer direct mirrors, but never splice different representations on retry.
  for (const track of tracks) {
    add(track.baseUrl || track.base_url)
    const backups = track.backupUrl || track.backup_url || []
    for (const backup of Array.isArray(backups) ? backups : [backups]) {
      add(backup)
      if (direct.size === AUDIO_URL_LIMIT) return [...direct]
    }
    if (direct.size || peers.size) return [...direct, ...peers].slice(0, AUDIO_URL_LIMIT)
  }
  fail(rejected ? 'BILIBILI_MEDIA_HOST' : 'BILIBILI_AUDIO_UNAVAILABLE')
}
exports.songUrl = async (params = {}) => {
  const data = context(params), bvid = bv(data.bvid), part = pageNumber(data.page)
  let cid = data.cid
  if (!cid) {
    const video = await request('/x/web-interface/view', { bvid }), page = (video.pages || []).find(row => Number(row.page) === part)
    if (!page) fail('BILIBILI_UNAVAILABLE')
    cid = page.cid
  }
  const result = await request('/x/player/wbi/playurl', await signed({ bvid, cid: positive(cid), fnval: 16, fnver: 0, fourk: 0, qn: 64 }))
  if (result?.is_drm || result?.is_preview) fail('BILIBILI_RESTRICTED_AUDIO')
  const urls = audioMirrors(result?.dash?.audio || [])
  return { code: 200, data: { url: urls.map(url => 'vutron://get-plugin-asset?type=stream&bvid=' + bvid + '&url=' + encodeURIComponent(url)), replayGain: -14, peak: 1 } }
}
exports.getStream = async (params = {}) => {
  const data = context(params)
  const url = audioUrl(data.url)
  if (!url) fail('BILIBILI_MEDIA_HOST')
  return { url: url.href, headers: { ...headers(), ...(data.bvid ? { Referer: 'https://www.bilibili.com/video/' + bv(data.bvid) + '/' } : {}) } }
}
exports.getPic = async (params = {}) => {
  let url
  try { url = new URL(String(context(params).url || '')) } catch { fail('BILIBILI_MEDIA_HOST') }
  if (url.protocol !== 'https:' || url.username || url.password || url.port
    || !['hdslb.com', 'biliimg.com'].some(host => url.hostname === host || url.hostname.endsWith('.' + host))) fail('BILIBILI_MEDIA_HOST')
  return { url: url.toString(), headers: headers() }
}
