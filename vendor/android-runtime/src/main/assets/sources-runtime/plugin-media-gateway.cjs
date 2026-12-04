'use strict';
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const mediaPath = /^\/plugin-media\/([a-f0-9]{48})$/;

/** Only user-configured plugin origins may use private/LAN media targets. */
function createPluginMediaGateway({ now = Date.now, allowed = () => true, request = (url, options, callback) => (url.protocol === 'https:' ? https : http).request(url, options, callback), connectTimeoutMs = 5000, startTimeoutMs = 8000, idleTimeoutMs = 20000 } = {}) {
  const registered = new Map();
  const active = new Map();
  function register(pluginId, baseUrl, value) {
    const base = new URL(baseUrl), url = new URL(value.url);
    if (!['http:', 'https:'].includes(url.protocol) || !['http:', 'https:'].includes(base.protocol)
        || url.origin !== base.origin || url.username || url.password || url.hash || base.username || base.password) throw new Error('Media URL must belong to the configured plugin server');
    const headers = {};
    for (const [name, headerValue] of Object.entries(value.headers || {})) {
      if (!['authorization', 'cookie', 'x-emby-token', 'x-mediabrowser-token', 'x-emby-authorization', 'referer', 'origin', 'user-agent', 'accept'].includes(name.toLowerCase())) continue;
      if (typeof headerValue !== 'string' || /[\r\n]/.test(headerValue) || headerValue.length > 16384) throw new Error('Invalid media authentication header');
      headers[name.toLowerCase()] = headerValue;
    }
    for (const [key, item] of registered) if (item.expires < now()) registered.delete(key);
    while (registered.size >= 96) registered.delete(registered.keys().next().value);
    const id = crypto.randomBytes(24).toString('hex');
    registered.set(id, { pluginId, url, headers, expires: now() + 6*60*60*1000, playback: { phase: 'registered' } });
    return '/plugin-media/' + id;
  }
  function describe(path) {
    const id = mediaPath.exec(path)?.[1], item = id && registered.get(id);
    return item && item.expires >= now() && allowed(item.pluginId) ? { ...item.playback } : null;
  }
  function revoke(pluginId) {
    for (const [id, item] of registered) if (!pluginId || item.pluginId === pluginId) registered.delete(id);
    for (const [request, id] of active) if (!pluginId || id === pluginId) request.destroy();
  }
  function handle(incoming, outgoing, target) {
    if (!target.pathname.startsWith('/plugin-media/')) return false;
    const id = mediaPath.exec(target.pathname)?.[1], item = id && registered.get(id);
    if (!item || item.expires < now() || !allowed(item.pluginId) || !['GET', 'HEAD'].includes(incoming.method)) { outgoing.writeHead(404); outgoing.end(); return true; }
    const state = { phase: 'connecting', range: Boolean(incoming.headers.range), bytes: false };
    const fail = reason => { if (state.phase !== 'failed') { state.phase = 'failed'; state.reason = reason; } };
    if (incoming.method === 'GET') item.playback = state;
    const headers = { ...item.headers };
    if (incoming.headers.range) {
      if (!/^bytes=\d*-\d*(?:,\d*-\d*)*$/.test(incoming.headers.range)) { fail('range'); outgoing.writeHead(416); outgoing.end(); return true; }
      headers.range = incoming.headers.range;
    }
    let upstream, startTimer, connectTimer, closed = false;
    const clearTimers = () => { clearTimeout(startTimer); clearTimeout(connectTimer); };
    const abort = reason => {
      if (closed) return;
      closed = true;
      fail(reason); clearTimers(); upstream?.destroy();
      if (!outgoing.headersSent) { outgoing.writeHead(502); outgoing.end(); }
      else outgoing.destroy();
    };
    function open(url, redirects = 0) {
      if (closed || !allowed(item.pluginId)) { abort('revoked'); return; }
      const current = request(url, { method: incoming.method, headers }, response => {
        if (closed || upstream !== current) { response.destroy(); return; }
        clearTimeout(connectTimer);
        state.status = response.statusCode || 502;
        if (state.status >= 300 && state.status < 400) {
          let next;
          try { next = new URL(response.headers.location, url); } catch { }
          // Authentication headers may follow same-origin redirects only, never another server.
          if (!response.headers.location || !next || next.origin !== item.url.origin || next.username || next.password || next.hash || redirects >= 3) { response.destroy(); abort('redirect'); return; }
          upstream = undefined; active.delete(current); response.destroy(); current.destroy();
          try { open(next, redirects + 1); } catch { abort('connection'); }
          return;
        }
        if (state.status < 200 || state.status >= 300) fail('http');
        else state.phase = 'headers';
        response.once('data', () => {
          clearTimeout(startTimer);
          if (state.phase !== 'failed') { state.phase = 'streaming'; state.bytes = true; }
        });
        response.once('end', () => {
          clearTimers();
          if (state.phase !== 'failed') {
            if (incoming.method === 'GET' && !state.bytes) fail('empty');
            else state.phase = 'complete';
          }
        });
        const forwarded = { 'Cache-Control': 'no-store' };
        for (const name of ['content-type','content-length','content-range','accept-ranges','etag','last-modified']) if (response.headers[name]) forwarded[name] = response.headers[name];
        outgoing.writeHead(response.statusCode || 502, forwarded);
        response.on('error', () => { if (!outgoing.destroyed) fail('truncated'); outgoing.destroy(); });
        response.pipe(outgoing);
      });
      upstream = current;
      active.set(current, item.pluginId);
      // Bound startup and stalled reads, not the total duration of a song/podcast.
      connectTimer = setTimeout(() => abort('connection_timeout'), connectTimeoutMs);
      current.once('socket', socket => {
        if (!socket.connecting) clearTimeout(connectTimer);
        else socket.once(url.protocol === 'https:' ? 'secureConnect' : 'connect', () => { if (upstream === current) clearTimeout(connectTimer); });
      });
      current.setTimeout?.(idleTimeoutMs, () => { if (upstream === current) abort('idle_timeout'); });
      current.once('error', error => {
        if (upstream !== current) return;
        abort(['ENOTFOUND', 'EAI_AGAIN'].includes(error?.code) ? 'dns'
          : ['ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN'].includes(error?.code) ? 'network_unreachable'
            : error?.code === 'ETIMEDOUT' ? 'connection_timeout' : 'connection');
      });
      current.once('close', () => {
        active.delete(current);
        if (upstream !== current) return;
        clearTimers();
        if (!closed && state.phase !== 'complete' && state.phase !== 'failed') abort(state.bytes ? 'truncated' : 'connection');
      });
      current.end();
    }
    outgoing.once('close', () => { closed = true; clearTimers(); upstream?.destroy(); });
    // Redirects share the same startup budget instead of each adding another wait.
    startTimer = setTimeout(() => abort(state.phase === 'headers' ? 'first_byte_timeout' : 'headers_timeout'), startTimeoutMs);
    try { open(item.url); } catch { abort('connection'); }
    return true;
  }
  return { register, revoke, handle, describe };
}
module.exports = { createPluginMediaGateway };
