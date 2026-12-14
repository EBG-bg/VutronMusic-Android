'use strict';

// The matcher runs entirely in this app. It never accepts or stores an account Cookie.
process.env.LOG_LEVEL = 'silent';
process.env.JSON_LOG = 'true';
process.env.ENABLE_FLAC = 'true';
delete process.env.FOLLOW_SOURCE_ORDER;
process.env.ENABLE_LOCAL_VIP = 'true';
process.env.SELECT_MAX_BR = 'true';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const tasks = new AsyncLocalStorage();
// The plugin runs in isolation. Keep its AUDIO_HOSTS in sync with the gateway.
const biliAudioHosts = ['bilivideo.com', 'bilivideo.cn', 'bilivideo.net', 'akamaized.net', 'solseed.cn'];
function isBiliAudioHost(hostname) {
  return biliAudioHosts.some(host => hostname === host || hostname.endsWith('.' + host));
}
const { compareValidatedSources, describeQuality, probedAudioDuration } = require('./quality-selection.cjs');
const { selectCandidate } = require('./strict-identity.cjs');
let plugins;
const mediaGateway = require('./media-gateway.cjs').createMediaGateway({ allowKugouDns: id => plugins?.canRecoverKugouDns(id) === true });
let pluginMedia;
const diagnosticPath = process.argv[4];
let diagnosticError = '';
let stage = 'loading-runtime';
let lastError = '';

// Only fixed event names, source names and error types enter this private log.
// Account data and signed media URLs never enter a diagnostic entry.
function diagnostic(event, fields = {}) {
  if (!diagnosticPath) return;
  try {
    if (fs.existsSync(diagnosticPath) && fs.statSync(diagnosticPath).size > 262144) {
      fs.renameSync(diagnosticPath, `${diagnosticPath}.previous`);
    }
    fs.appendFileSync(diagnosticPath, `${JSON.stringify({ time: Date.now(), event, ...fields })}\n`);
  } catch (error) {
    diagnosticError = String(error.code || error.name || 'DiagnosticError');
  }
}

function errorType(error) {
  return String(error && (error.code || error.name) || typeof error).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}

diagnostic('script-start', { node: process.versions.node });
process.once('exit', (code) => diagnostic('script-exit', { code }));
process.on('uncaughtExceptionMonitor', (error) => diagnostic('script-uncaught', { errorType: errorType(error) }));

// Track each matcher's own sockets so changing songs/timeout can close its work.
for (const protocol of [http, https]) {
  const request = protocol.request;
  protocol.request = function (...args) {
    const scope = tasks.getStore();
    const outgoing = request.apply(this, args);
    if (scope) {
      scope.requests.add(outgoing);
      // A socket idle timeout starts only once a socket connects. This timer
      // also bounds slow DNS, TLS handshakes and drip-fed responses.
      const timeout = setTimeout(() => {
        const error = new Error('Source network deadline');
        error.code = 'SOURCE_NETWORK_TIMEOUT';
        outgoing.destroy(error);
      }, Math.max(1, Math.min(4000, scope.deadline - Date.now())));
      outgoing.once('close', () => { clearTimeout(timeout); scope.requests.delete(outgoing); });
      outgoing.once('error', (error) => {
        if (!scope.cancelled) {
          lastError = errorType(error);
          diagnostic('source-network-error', { source: scope.source, errorType: lastError });
        }
      });
      if (scope.cancelled) outgoing.destroy(new Error('Matcher request cancelled'));
    }
    return outgoing;
  };
}

// Upstream providers discard their selected song metadata and return only an
// audio URL. Wrap its shared find/select modules before loading the matcher so
// every source candidate is checked against the authoritative Netease record.
let upstreamRequest, match;
const validatedTracks = new WeakMap();
function targetMetadata(song) {
  if (!song || !song.name || !Array.isArray(song.artists) || !song.artists.length) {
    const error = new Error('Incomplete target metadata');
    error.code = 'TARGET_METADATA_MISSING';
    throw error;
  }
  return {
    id: song.id,
    // Upstream find removes cover annotations. Keep the original title so
    // live, remix, cover and instrumental recordings remain distinguishable.
    name: song.name,
    album: song.album,
    artists: song.artists,
    duration: song.duration,
    keyword: `${song.name} - ${song.artists.map((artist) => artist.name).filter(Boolean).join(' / ')}`,
  };
}
function candidateDetails(track) {
  const nameOf = value => typeof value === 'string' ? value : value?.name;
  return {
    name: track.name,
    album: nameOf(track.album) || '',
    artists: track.artists.map(nameOf).filter(name => typeof name === 'string' && name.trim()),
    duration: Number(track.duration) || 0,
  };
}
// Plugin libraries, QR login and media registration do not use the fallback
// matcher. Initialize its provider graph only on the first actual match.
// This function is synchronous: concurrent first requests cannot wrap twice.
function ensureMatcher() {
  if (match) return;
  const matcherDirectory = path.dirname(require.resolve('@unblockneteasemusic/server'));
  const findModulePath = path.join(matcherDirectory, 'find.js');
  require(findModulePath);
  const requestModulePath = path.join(matcherDirectory, '../request.js');
  upstreamRequest = require(requestModulePath);
  require.cache[requestModulePath].exports = function (method, url, headers, ...options) {
    const scope = tasks.getStore();
    const request = upstreamRequest.call(this, method, url, headers, ...options);
    if (!scope?.operation || method !== 'GET' || headers?.range !== 'bytes=0-8191' || headers['accept-encoding'] !== 'identity') return request;
    return request.then(response => {
      const body = response.body;
      response.body = function (raw) {
        const consumed = body.call(this, raw);
        if (raw !== true) return consumed;
        return consumed.then(bytes => {
          const total = Number(/^bytes 0-8191\/(\d+)$/i.exec(response.headers['content-range'] || '')?.[1]);
          scope.probe = { url: response.url.href, durationMs: probedAudioDuration(bytes, total) };
          return bytes;
        });
      };
      return response;
    });
  };
  require.cache[findModulePath].exports = async (id, data) => {
    const scope = tasks.getStore();
    let info;
    if (data) info = targetMetadata(data);
    else {
      const operation = scope && scope.operation;
      if (!operation || !operation.reference) throw Object.assign(new Error('Missing authoritative target metadata'), { code: 'TARGET_SCOPE_MISSING' });
      info = operation.reference;
    }
    if (scope) scope.track = info;
    return info;
  };
  const selectModulePath = path.join(matcherDirectory, 'select.js');
  const upstreamSelect = require(selectModulePath);
  require.cache[selectModulePath].exports = (list, info) => {
    const scope = tasks.getStore();
    const selection = selectCandidate(list, info);
    if (!selection) {
      const error = new Error('No identity-validated candidate');
      error.code = 'IDENTITY_MISMATCH';
      throw error;
    }
    if (scope) {
      let sources = validatedTracks.get(info);
      if (!sources) { sources = new Map(); validatedTracks.set(info, sources); }
      scope.candidate = candidateDetails(targetMetadata(selection.candidate));
      scope.identityRank = selection.rank;
      sources.set(scope.source, { rank: scope.identityRank, candidate: scope.candidate });
    }
    return selection.candidate;
  };
  require.cache[selectModulePath].exports.ENABLE_FLAC = upstreamSelect.ENABLE_FLAC;
  match = require('@unblockneteasemusic/server');
  diagnostic('matcher-loaded');
}
const SOURCES = require('./source-policy.json').fallbackSources;
const SOURCE_CONCURRENCY = 3;
const SOURCE_TIMEOUT_MS = 4500;
const QUALITY_SELECTION_TIMEOUT_MS = 15000;
const port = Number(process.argv[2]);
const token = process.argv[3];
if (!(port >= 49152 && port <= 49251) || !/^[a-f0-9]{64}$/.test(token || '')) {
  throw new Error('Invalid embedded runtime configuration');
}
function cancel(scope) {
  scope.cancelled = true;
  for (const outgoing of scope.requests) outgoing.destroy(new Error('Matcher request cancelled'));
  scope.requests.clear();
}

// Let the upstream matcher preserve its metadata and full 8192-byte Range check,
// while comparing validated results with bounded concurrency and deadlines.
async function highestQualityMatch(id, operation, excluded = '', options = {}) {
  ensureMatcher();
  const deadline = Date.now() + QUALITY_SELECTION_TIMEOUT_MS;
  const forcedSource = options.forcedSource || '';
  const configuredSources = forcedSource ? [forcedSource] : SOURCES;
  const candidateMetadata = new Map();
  const candidates = [];
  const metadataDeadline = Math.min(Date.now() + SOURCE_TIMEOUT_MS, deadline);
  const metadataScope = { source: 'metadata', requests: new Set(), cancelled: false, deadline: metadataDeadline };
  operation.scopes.add(metadataScope);
  let metadataTimer;
  try {
    stage = 'loading-song-metadata';
    operation.reference = await Promise.race([
      tasks.run(metadataScope, async () => {
        const response = await upstreamRequest('GET', `https://music.163.com/api/song/detail?ids=[${id}]`);
        return targetMetadata((await response.json()).songs?.[0]);
      }),
      new Promise((_, reject) => {
        metadataTimer = setTimeout(() => reject(Object.assign(new Error('Metadata deadline'), { code: 'METADATA_TIMEOUT' })), Math.max(1, metadataDeadline - Date.now()));
      }),
    ]);
  } finally {
    clearTimeout(metadataTimer);
    cancel(metadataScope);
    operation.scopes.delete(metadataScope);
  }
  if (operation.cancelled) return null;
  const remainingBudget = Math.max(1, deadline - Date.now());
  const selected = await compareValidatedSources({
    sources: configuredSources,
    excludedSource: excluded,
    referenceDurationMs: operation.reference.duration,
    concurrency: SOURCE_CONCURRENCY,
    sourceTimeoutMs: SOURCE_TIMEOUT_MS,
    totalTimeoutMs: remainingBudget,
    settleMs: options.collectCandidates || forcedSource ? 0 : 650,
    isCancelled: () => operation.cancelled,
    createScope(source, deadline) {
      const scope = { source, requests: new Set(), cancelled: false, deadline, operation };
      operation.scopes.add(scope);
      stage = `source-${source}`;
      diagnostic('source-start', { source });
      return scope;
    },
    cancelScope(scope) {
      cancel(scope);
      operation.scopes.delete(scope);
    },
    async find(source, scope) {
      const result = await tasks.run(scope, () => match(id, [source]));
      if (!result || typeof result.url !== 'string' || !/^https?:\/\//i.test(result.url)) {
        throw new Error('Invalid validated audio candidate');
      }
      const cached = validatedTracks.get(scope.track)?.get(source);
      const identityRank = scope.identityRank || cached?.rank || (source === 'pyncmd' ? 1 : 0);
      if (!identityRank) {
        const error = new Error('Source supplied no checked identity evidence');
        error.code = 'IDENTITY_EVIDENCE_MISSING';
        throw error;
      }
      if (options.collectCandidates) {
        const track = scope.candidate || cached?.candidate || (source === 'pyncmd' ? candidateDetails(operation.reference) : null);
        if (track) candidateMetadata.set(source, track);
      }
      return {
        ...describeQuality(result),
        probedDurationMs: scope.probe?.url === result.url ? scope.probe.durationMs : 0,
        // pyncmd resolves the exact Netease ID directly and performs no
        // text search; searched providers are ranked by checked metadata.
        identityRank,
      };
    },
    onSuccess(source, result) {
      diagnostic('source-ready', {
        source, br: Number(result.br) || 0, size: Number(result.size) || 0,
        audioType: result.audioType,
      });
      if (!options.collectCandidates) return;
      const track = candidateMetadata.get(source);
      if (!track) return;
      candidates.push({
        source, ...track, identityRank: Number(result.identityRank) || 0,
        bitrate: Number(result.br) || 0, audioType: result.audioType || 'unknown', lossless: result.lossless === true,
      });
    },
    onFailure(source, error) {
      lastError = errorType(error);
      diagnostic('source-failed', { source, errorType: lastError });
    },
    onTimeout() {
      diagnostic('quality-selection-timeout', { timeoutMs: QUALITY_SELECTION_TIMEOUT_MS });
    },
  });
  if (!selected) {
    if (operation.cancelled) return null;
    const error = new Error('No available audio source');
    error.code = 'NO_AUDIO_SOURCE';
    throw error;
  }
  if (options.collectCandidates) {
    candidates.sort((left, right) => right.identityRank - left.identityRank
      || Number(right.lossless) - Number(left.lossless)
      || right.bitrate - left.bitrate
      || SOURCES.indexOf(left.source) - SOURCES.indexOf(right.source));
  }
  diagnostic('quality-selected', {
    source: selected.source,
    br: Number(selected.result.br) || 0,
    size: Number(selected.result.size) || 0,
    audioType: selected.result.audioType,
    candidateCount: selected.candidateCount,
    elapsedMs: selected.elapsedMs,
  });
  if (options.collectCandidates) return { matches: candidates };
  const { probedDurationMs, ...result } = selected.result;
  return result;
}

function json(response, code, value) {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

const server = http.createServer((request, response) => {
  let target;
  try { target = new URL(request.url, 'http://127.0.0.1'); }
  catch { json(response, 400, { code: 400, message: 'Invalid runtime request URL' }); return; }
  if (mediaGateway.handle(request, response, target)) return;
  if (pluginMedia && pluginMedia.handle(request, response, target)) return;
  if (request.headers.authorization !== `Bearer ${token}`) {
    json(response, 403, { code: 403, message: 'Unauthorized runtime request' });
    return;
  }
  if (request.method === 'POST' && target.pathname === '/plugins') {
    const readAbort = new AbortController();
    response.once('close', () => { if (!response.writableEnded) readAbort.abort(); });
    const chunks = []; let length = 0;
    request.on('data', chunk => { length += chunk.length; if (length > 8*1024*1024) request.destroy(); else chunks.push(chunk); });
    request.on('end', async () => {
      try {
        const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!plugins) {
          const contract = require('./plugin-contract.cjs');
          plugins = require('./plugin-host.cjs').createPluginHost({ root: path.join(path.dirname(diagnosticPath), 'music-plugins-v1'),
            validateMeta: contract.validateMeta, validateResult: contract.validateResult,
            parseLyric: require('./plugin-lyrics.cjs').parseLyric,
            fallbackSongUrl: async id => {
              if (!/^[1-9]\d{0,17}$/.test(id)) return { code:400 };
              const operation = { scopes: new Set(), cancelled: false };
              try {
                const item = await highestQualityMatch(id, operation);
                if (!item || !item.url) return { code:404 };
                const source = { ...item, headers: { ...(item.headers || {}) } };
                const hostname = new URL(source.url).hostname;
                if (isBiliAudioHost(hostname)) source.headers.Referer = 'https://www.bilibili.com/';
                return { code:200,url:'http://127.0.0.1:' + port + mediaGateway.register(source) };
              } finally { operation.cancelled = true; for (const scope of operation.scopes) cancel(scope); }
            } });
          pluginMedia = require('./plugin-media-gateway.cjs').createPluginMediaGateway({ allowed: id => plugins.canNetwork(id) });
        }
        if (input.action === 'resolveMedia') {
          if (!input.allowNetwork) throw Object.assign(new Error('Plugin networking is paused'), { code:'PLUGIN_OFFLINE' });
          const configured = plugins.list().plugins.find(item => item.id === input.id && item.enabled);
          if (!configured) throw Object.assign(new Error('Plugin is disabled or not installed'), { code:'PLUGIN_DISABLED' });
          const media = input.media || {};
          const remote = new URL(media.url), base = configured.baseUrl ? new URL(configured.baseUrl) : null;
          const bili = configured.baseId === 'bilibili' && remote.protocol === 'https:' && isBiliAudioHost(remote.hostname);
          // Keep private-favourite streams tied to the provider lifecycle; disable/logout revokes them.
          const registered = bili ? pluginMedia.register(input.id, remote.origin, media) : base && remote.origin === base.origin
            ? pluginMedia.register(input.id, configured.baseUrl, media)
            : mediaGateway.register(media, configured.baseId === 'kugou' && !base ? configured.id : '');
          json(response, 200, { code: 200, path: registered,
            ...(mediaGateway.hasStartFailureWatch(registered) ? { watchStartFailure: true } : {}) });
          return;
        }
        if (input.action === 'policy' && !input.allowNetwork) pluginMedia.revoke();
        if (['policy', 'call'].includes(input.action) && input.allowNetwork !== true) mediaGateway.revokeStartFailures();
        const result = await plugins.handle(input, readAbort.signal);
        if (input.action === 'beginAccountRestore') {
          for (const id of input.ids) { pluginMedia.revoke(id); mediaGateway.revokeStartFailures(id); }
        }
        const ownershipChanged = ['disable', 'remove', 'reset', 'configure'].includes(input.action)
          || input.action === 'call' && ((['doLogin', 'doLogout', 'updateBaseUrl'].includes(input.method) && result.result?.code === 200)
            || input.method === 'loginQrCodeCheck' && result.result?.code === 803);
        if (ownershipChanged) {
          pluginMedia.revoke(input.id);
          mediaGateway.revokeStartFailures(input.id);
        }
        json(response, 200, { code: 200, ...result });
      } catch (error) {
        json(response, 400, { code:400,errorCode:String(error.code || 'PLUGIN_ERROR'),message:require('./plugin-host.cjs').redact(error.message || 'Plugin operation failed') });
      }
    });
    return;
  }
  if (request.method === 'GET' && target.pathname === '/media-status') {
    const mediaPath = target.searchParams.get('path') || '';
    if (!/^\/(?:media|plugin-media)\/[a-f0-9]{48}$/.test(mediaPath)) {
      json(response, 400, { code:400 }); return;
    }
    const result = (mediaPath.startsWith('/media/') ? mediaGateway : pluginMedia)?.describe?.(mediaPath);
    json(response, result ? 200 : 404, result ? { code:200, ...result } : { code:404 });
    return;
  }
  if (request.method === 'GET' && target.pathname === '/media-start-failure') {
    const cancel = mediaGateway.watchStartFailure(target.searchParams.get('path'), result => {
      if (result) { json(response, 200, { code: 200, ...result }); return; }
      if (response.destroyed || response.writableEnded) return;
      response.writeHead(204, { 'Cache-Control': 'no-store' });
      response.end();
    });
    if (cancel) response.once('close', cancel);
    return;
  }
  if (request.method === 'GET' && target.pathname === '/media/register') {
    try {
      const raw = target.searchParams.get('source') || '';
      if (raw.length > 16384) throw new Error('Media registration too large');
      json(response, 200, { code: 200, path: mediaGateway.register(JSON.parse(raw)) });
    } catch { json(response, 400, { code: 400, message: 'Invalid media registration' }); }
    return;
  }
  if (request.method === 'GET' && target.pathname === '/health') {
    json(response, 200, { code: 200, ready: true, node: process.versions.node, matcher: '0.28.0', stage, lastError, diagnosticError });
    return;
  }
  const id = target.searchParams.get('id');
  const excluded = target.searchParams.get('exclude') || '';
  const forcedSource = target.searchParams.get('source') || '';
  if (request.method === 'GET' && target.pathname === '/song/matches'
      && /^[1-9]\d{0,17}$/.test(id || '')) {
    const operation = { scopes: new Set(), cancelled: false };
    function cancelMatches() {
      operation.cancelled = true;
      for (const scope of operation.scopes) cancel(scope);
    }
    const timeout = setTimeout(() => {
      cancelMatches();
      stage = 'match-candidates-timeout';
      json(response, 504, { code: 504, message: '音源匹配列表超时，请重试' });
    }, 35000);
    response.once('close', () => { clearTimeout(timeout); cancelMatches(); });
    (async () => {
      try {
        const item = await highestQualityMatch(id, operation, '', { collectCandidates: true });
        if (operation.cancelled) return;
        const matches = item?.matches || [];
        if (!matches.length) { json(response, 404, { code: 404, message: '没有找到身份信息一致的其它音源' }); return; }
        json(response, 200, { code: 200, data: { matches } });
      } catch {
        if (!operation.cancelled) json(response, 502, { code: 502, message: '暂时无法核对音源候选，请稍后重试' });
      } finally {
        clearTimeout(timeout);
        for (const scope of operation.scopes) cancel(scope);
      }
    })();
    return;
  }
  if (request.method !== 'GET' || target.pathname !== '/song' || !/^[1-9]\d{0,17}$/.test(id || '')
      || (excluded && !SOURCES.includes(excluded)) || (forcedSource && !SOURCES.includes(forcedSource))
      || (excluded && forcedSource)) {
    json(response, 400, { code: 400, message: 'Invalid song request' });
    return;
  }
  const operation = { scopes: new Set(), cancelled: false };
  function cancelOperation() {
    operation.cancelled = true;
    for (const scope of operation.scopes) cancel(scope);
  }
  const timeout = setTimeout(() => {
    cancelOperation();
    stage = 'match-timeout';
    diagnostic('match-timeout');
    json(response, 504, { code: 504, message: '音源查找超时，请重试或选择本地文件' });
  }, 35000);
  response.once('close', () => { clearTimeout(timeout); cancelOperation(); });
  (async () => {
    try {
      const item = await highestQualityMatch(id, operation, excluded, { forcedSource });
      if (operation.cancelled) return;
      if (!item || typeof item.url !== 'string' || !/^https?:\/\//i.test(item.url)) {
        json(response, 404, { code: 404, message: '暂未找到这首歌的可用音源' });
        return;
      }
      // Preserve all matcher metadata. Some CDNs require the same Referer
      // that upstream match.js used when checking the returned audio URL.
      const result = { ...item, headers: { ...(item.headers || {}) } };
      const host = new URL(result.url).hostname;
      if (isBiliAudioHost(host)) {
        result.headers.Referer = 'https://www.bilibili.com/';
      }
      stage = 'match-ready';
      diagnostic('match-ready');
      json(response, 200, { code: 200, data: result });
    } catch (error) {
      if (!operation.cancelled) {
        stage = 'match-failed';
        lastError = errorType(error);
        diagnostic('match-failed', { errorType: lastError });
        const code = !excluded || (error && error.code === 'NO_AUDIO_SOURCE') ? 404 : 502;
        json(response, code, { code, message: code === 404 ? '暂未找到这首歌的可用音源，可重试或使用本地文件' : '暂时无法核对曲目信息，请稍后重试' });
      }
    } finally {
      clearTimeout(timeout);
      for (const scope of operation.scopes) cancel(scope);
    }
  })();
});
server.requestTimeout = 40000;
server.headersTimeout = 5000;
server.keepAliveTimeout = 1000;
server.on('error', (error) => {
  // Return a failed node::Start status to Java without calling process.exit(),
  // which would terminate the Android host process as well.
  process.exitCode = 1;
  stage = 'server-failed';
  diagnostic('server-failed', { errorType: errorType(error) });
});
server.listen(port, '127.0.0.1', () => {
  stage = 'ready';
  diagnostic('server-ready');
});
