package io.github.vutronmusic.personal;

import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

import java.io.IOException;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.*;

/** Synthetic tracks, monotonic times and injected transports only. */
public class NeteaseListenSyncTest {
    private static JSONObject song() {
        try { return new JSONObject().put("id", 61).put("playbackSource", "netease")
                .put("playlistVolumeKey", "netease:71").put("playlistOrderScope", "netease:7"); }
        catch (JSONException invalid) { throw new AssertionError(invalid); }
    }

    private static JSONObject response(int code) {
        try { return new JSONObject().put("code", code); }
        catch (JSONException invalid) { throw new AssertionError(invalid); }
    }

    private static JSONObject event(JSONObject data) {
        try {
            JSONArray logs = new JSONArray(data.getString("logs"));
            assertEquals(1, logs.length());
            return logs.getJSONObject(0);
        } catch (JSONException invalid) { throw new AssertionError(invalid); }
    }

    @Test public void onlyOfficialNativeSongsAndVerifiedCacheCanQualify() throws Exception {
        assertTrue(NeteaseListenSync.eligible(song(), true, false));
        assertFalse(NeteaseListenSync.eligible(song(), false, false));
        assertTrue(NeteaseListenSync.eligible(song().put("source", "cache").put("playbackCached", true), false, false));
        assertFalse(NeteaseListenSync.eligible(song(), true, true));
        assertFalse(NeteaseListenSync.eligible(null, true, false));
        for (JSONObject invalid : List.of(song().put("id", -1), song().put("matchedLocalAudio", true),
                song().put("playbackSource", "kugou"), song().put("pluginId", "netease:instance"),
                song().put("radioProgramId", 55), song().put("guestCatalog", true), song().put("manualLocalAudio", true),
                song().put("playbackCached", true).put("cachedListenExcluded", true),
                song().put("source", "plugin-snapshot"), song().put("source", "local"), new JSONObject().put("id", 61))) {
            assertFalse(invalid.toString(), NeteaseListenSync.eligible(invalid, true, false));
        }
        assertEquals(71, NeteaseListenSync.sourceId(song().put("albumId", 62)));
        JSONObject searchResult = song().put("playlistVolumeKey", "").put("albumId", 62);
        assertEquals(62, NeteaseListenSync.sourceId(searchResult));
        assertEquals(62, NeteaseListenSync.sourceId(AudioCache.metadata(searchResult)));
    }

    @Test public void missingSourceNeverUsesTheSongIdOrStartsTracking() throws Exception {
        SharedPreferences prefs = preferences(true);
        NeteaseListenSync.setting(prefs, "7:synthetic", true);
        for (String key : List.of("", "cache:all", "local:71", "plugin:71", "netease:-71", "netease:abc", "netease:123456789012345678901")) {
            JSONObject row = song().put("playlistVolumeKey", key).put("album", "Title only");
            row.remove("playlistOrderScope");
            if (key.equals("cache:all")) row.put("source", "cache").put("playbackCached", true);
            assertEquals(key, 0, NeteaseListenSync.sourceId(row));
            assertNull(key, NeteaseListenSync.begin(prefs, row, 90000, () -> false, (grant, id, source, time) -> fail()));
        }
    }

    @Test public void rawAlbumIdsRemainUsableWhenThePlaybackQueueHasNoPlaylist() throws Exception {
        for (String name : List.of("al", "album")) {
            JSONObject raw = song().put("playlistVolumeKey", "cache:all").put(name, new JSONObject().put("id", 62));
            assertEquals(62, NeteaseListenSync.sourceId(AudioCache.metadata(raw)));
        }
    }

    @Test public void consentNeedsTheSameAccountAndLogin() {
        assertEquals("", NeteaseListenSync.consentKey(0, "login"));
        assertEquals("", NeteaseListenSync.consentKey(7, ""));
        String key = NeteaseListenSync.consentKey(7, "login-a");
        assertNotEquals("", key);
        assertNotEquals(key, NeteaseListenSync.consentKey(8, "login-a"));
        assertNotEquals(key, NeteaseListenSync.consentKey(7, "login-b"));
    }

    private static SharedPreferences preferences(boolean writable) {
        Map<String, String> saved = new java.util.concurrent.ConcurrentHashMap<>();
        return (SharedPreferences) Proxy.newProxyInstance(SharedPreferences.class.getClassLoader(),
                new Class<?>[]{SharedPreferences.class}, (proxy, method, args) -> {
                    if ("getString".equals(method.getName())) return saved.getOrDefault(args[0], (String) args[1]);
                    if ("getAll".equals(method.getName())) return new HashMap<>(saved);
                    if (!"edit".equals(method.getName())) throw new AssertionError(method.getName());
                    Map<String, String> next = new HashMap<>(saved);
                    return Proxy.newProxyInstance(SharedPreferences.Editor.class.getClassLoader(),
                            new Class<?>[]{SharedPreferences.Editor.class}, (editor, action, values) -> {
                                switch (action.getName()) {
                                    case "remove": next.remove(values[0]); return editor;
                                    case "putString": next.put((String) values[0], (String) values[1]); return editor;
                                    case "apply": case "commit":
                                        saved.clear(); saved.putAll(next);
                                        return writable;
                                    default: throw new AssertionError(action.getName());
                                }
                            });
                });
    }

    @Test public void defaultOffFailedStorageAndUnrelatedAccountNeverAdmitAPlay() throws Exception {
        SharedPreferences prefs = preferences(true);
        String key = NeteaseListenSync.consentKey(7, "synthetic");
        NeteaseListenSync.Upload none = (grant, id, list, time) -> fail();
        assertFalse(NeteaseListenSync.setting(prefs, key, null));
        assertNull(NeteaseListenSync.begin(prefs, song(), 90000, () -> false, none));
        assertTrue(NeteaseListenSync.setting(prefs, key, true));
        assertTrue(NeteaseListenSync.setting(prefs, key, null));
        assertFalse(NeteaseListenSync.setting(prefs, "8:synthetic", null));
        assertFalse(NeteaseListenSync.setting(prefs, "7:new", null));
        assertNull(NeteaseListenSync.begin(prefs, song(), 90000, () -> true, none));
        assertNull(NeteaseListenSync.begin(prefs, song().put("playlistOrderScope", "netease:8"), 90000, () -> false, none));
        assertFalse(NeteaseListenSync.setting(prefs, key, false));
        assertNull(NeteaseListenSync.begin(prefs, song(), 90000, () -> false, none));
        SharedPreferences failed = preferences(false);
        assertThrows(IOException.class, () -> NeteaseListenSync.setting(failed, key, true));
        assertFalse(NeteaseListenSync.setting(failed, key, null));
    }

    @Test public void replacingLoginRevokesConsentAndFailedRestorePreservesOnlyOriginalGrant() throws Exception {
        SharedPreferences prefs = preferences(true);
        String key = NeteaseListenSync.consentKey(7, "old");
        NeteaseListenSync.setting(prefs, key, true);
        NeteaseListenSync.Listen before = NeteaseListenSync.begin(prefs, song(), 90000, () -> false,
                (grant, id, source, time) -> fail());
        assertNotNull(before);
        assertThrows(IOException.class, () -> BackupRestoreTransaction.run(transaction -> {
            NeteaseListenSync.forgetLogin(prefs, transaction);
            assertFalse(NeteaseListenSync.setting(prefs, key, null));
            throw new IOException("Synthetic restore failure");
        }));
        assertFalse(before.active());
        assertTrue(NeteaseListenSync.setting(prefs, key, null));
        assertFalse(NeteaseListenSync.setting(prefs, "7:new", null));
        BackupRestoreTransaction.run(transaction -> {
            NeteaseListenSync.forgetLogin(prefs, transaction);
            return null;
        });
        assertFalse(NeteaseListenSync.setting(prefs, key, null));
        assertNull(NeteaseListenSync.begin(prefs, song(), 90000, () -> false,
                (grant, id, source, time) -> fail()));
    }

    private static void finishPlay(NeteaseListenSync.Listen listen) {
        assertNotNull(listen);
        listen.resume(0, 5000);
        listen.sample(32000, 37000, 1);
        listen.finish();
    }

    @Test public void cachedPlaylistReachesBothEventsOnlyForItsOwner() throws Exception {
        JSONObject queued = new JSONObject().put("id", 61).put("source", "cache").put("playlistVolumeKey", "cache:all")
                .put("playbackSource", "netease").put("playbackCached", true);
        NeteaseListenSync.applyCachedOrigin(queued, AudioCache.metadata(song()));
        SharedPreferences prefs = preferences(true);
        List<JSONObject> events = new ArrayList<>();
        CountDownLatch sent = new CountDownLatch(1);
        NeteaseApi api = new NeteaseApi("", () -> true, (path, data, web) -> {
            events.add(event(data));
            return response(200);
        });
        NeteaseListenSync.Upload upload = (grant, id, source, time) -> {
            api.reportListen(id, source, time, false);
            sent.countDown();
        };
        NeteaseListenSync.setting(prefs, "70:other", true);
        assertNull(NeteaseListenSync.begin(prefs, queued, 90000, () -> false, upload));
        NeteaseListenSync.setting(prefs, "7:synthetic", true);
        finishPlay(NeteaseListenSync.begin(prefs, queued, 90000, () -> false, upload));
        assertTrue(sent.await(3, TimeUnit.SECONDS));
        assertEquals(2, events.size());
        assertEquals("startplay", events.get(0).getString("action"));
        assertEquals("play", events.get(1).getString("action"));
        for (JSONObject event : events) {
            assertEquals(61, event.getJSONObject("json").getLong("id"));
            assertEquals("id=71", event.getJSONObject("json").getString("content"));
        }
        assertEquals(71, events.get(1).getJSONObject("json").getLong("sourceId"));
        assertEquals(32, events.get(1).getJSONObject("json").getLong("time"));
    }

    @Test public void disablingAbortsActiveAndQueuedRequestsEvenAfterImmediateReenable() throws Exception {
        SharedPreferences prefs = preferences(true);
        String key = NeteaseListenSync.consentKey(7, "synthetic");
        NeteaseListenSync.setting(prefs, key, true);
        CountDownLatch started = new CountDownLatch(1), release = new CountDownLatch(1), fresh = new CountDownLatch(1);
        List<Long> sent = new java.util.concurrent.CopyOnWriteArrayList<>();
        NeteaseListenSync.Upload blocked = (grant, id, list, time) -> {
            started.countDown();
            release.await(3, TimeUnit.SECONDS);
            NetworkReadScope.check();
            sent.add(id);
        };
        try {
            finishPlay(NeteaseListenSync.begin(prefs, song(), 90000, () -> false, blocked));
            assertTrue(started.await(3, TimeUnit.SECONDS));
            finishPlay(NeteaseListenSync.begin(prefs, song().put("id", 62), 90000, () -> false, blocked));
            NeteaseListenSync.Listen inProgress = NeteaseListenSync.begin(prefs, song().put("id", 63), 90000, () -> false, blocked);
            NeteaseListenSync.setting(prefs, key, false);
            NeteaseListenSync.setting(prefs, key, true);
            assertFalse(inProgress.active());
            finishPlay(inProgress);
        } finally { release.countDown(); }
        finishPlay(NeteaseListenSync.begin(prefs, song().put("id", 64), 90000, () -> false,
                (grant, id, list, time) -> { sent.add(id); fresh.countDown(); }));
        assertTrue(fresh.await(3, TimeUnit.SECONDS));
        assertEquals(List.of(64L), sent);
    }

    @Test public void queuedWorkChecksOfflineAgainBeforeUpload() throws Exception {
        SharedPreferences prefs = preferences(true);
        String key = NeteaseListenSync.consentKey(7, "synthetic");
        NeteaseListenSync.setting(prefs, key, true);
        CountDownLatch started = new CountDownLatch(1), release = new CountDownLatch(1), finished = new CountDownLatch(1);
        AtomicBoolean offline = new AtomicBoolean(false);
        List<Long> sent = new java.util.concurrent.CopyOnWriteArrayList<>();
        try {
            finishPlay(NeteaseListenSync.begin(prefs, song(), 90000, offline::get, (grant, id, list, time) -> {
                started.countDown();
                release.await(3, TimeUnit.SECONDS);
            }));
            assertTrue(started.await(3, TimeUnit.SECONDS));
            finishPlay(NeteaseListenSync.begin(prefs, song().put("id", 62), 90000, offline::get,
                    (grant, id, list, time) -> sent.add(id)));
            offline.set(true);
            finishPlay(NeteaseListenSync.begin(prefs, song().put("id", 63), 90000, () -> false,
                    (grant, id, list, time) -> { sent.add(id); finished.countDown(); }));
        } finally { release.countDown(); }
        assertTrue(finished.await(3, TimeUnit.SECONDS));
        assertEquals(List.of(63L), sent);
    }

    @Test public void seeksRestoredOffsetsPausesBufferingAndDuplicateEndsDoNotInflateTime() {
        List<Long> listenedMillis = new ArrayList<>();
        NeteaseListenSync.Listen listen = new NeteaseListenSync.Listen(180000, () -> true, listenedMillis::add);
        listen.resume(1000, 65000);
        listen.sample(11000, 75000, 1);
        listen.pause();
        listen.sample(121000, 155000, 1);
        listen.resume(122000, 155000);
        listen.sample(145000, 155000, 1);
        listen.sample(153000, 163000, 1);
        listen.pause();
        listen.resume(200000, 5000);
        listen.sample(212000, 17000, 1);
        listen.finish();
        listen.finish();
        assertEquals(List.of(30000L), listenedMillis);
    }

    @Test public void noUploadForNoProgressShortPlaybackOrRevocation() {
        for (int progress : new int[]{0, 900, 29999}) {
            NeteaseListenSync.Listen listen = new NeteaseListenSync.Listen(180000, () -> true, time -> fail());
            listen.resume(500, 0);
            listen.sample(90500, progress, 1);
            listen.finish();
        }
        AtomicBoolean grant = new AtomicBoolean(true);
        NeteaseListenSync.Listen listen = new NeteaseListenSync.Listen(180000, grant::get, time -> fail());
        listen.resume(0, 0);
        listen.sample(40000, 40000, 1);
        grant.set(false);
        listen.finish();
        grant.set(true);
        listen.finish();
    }

    @Test public void speedAndRepeatedSectionsUseActualMillisecondsAndCapAtDuration() {
        List<Long> listenedMillis = new ArrayList<>();
        NeteaseListenSync.Listen listen = new NeteaseListenSync.Listen(180000, () -> true, listenedMillis::add);
        listen.resume(0, 0);
        listen.sample(15000, 30000, 2);
        listen.sample(31000, 38000, .5f);
        listen.finish();
        assertEquals(List.of(31000L), listenedMillis);
        NeteaseListenSync.Listen loop = new NeteaseListenSync.Listen(12000, () -> true, listenedMillis::add);
        for (int i = 0; i < 5; i++) {
            loop.resume(i * 5000, 0);
            loop.sample(i * 5000 + 4000, 4000, 1);
            loop.pause();
        }
        loop.finish();
        assertEquals(List.of(31000L, 12000L), listenedMillis);
    }

    @Test public void endingPlayIncludesTheFinalUnsampledPlaybackInterval() {
        List<Long> listenedMillis = new ArrayList<>();
        NeteaseListenSync.Listen listen = new NeteaseListenSync.Listen(20000, () -> true, listenedMillis::add);
        listen.resume(0, 0);
        listen.sample(9900, 9900, 1);
        assertTrue(listenedMillis.isEmpty());
        listen.finish(10100, 10000, 1);
        assertEquals(List.of(10000L), listenedMillis);

        NeteaseListenSync.Listen paused = new NeteaseListenSync.Listen(20000, () -> true, time -> fail());
        paused.resume(0, 0);
        paused.sample(5000, 5000, 1);
        paused.pause();
        paused.finish(15000, 15000, 1);
    }

    @Test public void shortSongAtHalfLengthSendsSecondsAndPlayendWhenSwitched() throws Exception {
        List<JSONObject> calls = new ArrayList<>();
        NeteaseApi api = new NeteaseApi("", () -> true, (path, data, web) -> {
            assertFalse(web);
            assertEquals("/api/feedback/weblog", path);
            assertEquals("https://clientlog.music.163.com/eapi/feedback/weblog", NeteaseApi.requestAddress(path, web));
            calls.add(event(data));
            return response(200);
        });
        NeteaseListenSync.Listen listen = new NeteaseListenSync.Listen(20000, () -> true, time -> {
            try { api.reportListen(61, NeteaseListenSync.sourceId(song()), time, true); }
            catch (IOException error) { throw new AssertionError(error); }
        });
        listen.resume(50, 0);
        listen.sample(10050, 10000, 1f);
        assertTrue(calls.isEmpty());
        listen.finish(); // Track-switch cleanup uses the same service playend marker.
        listen.finish();
        assertEquals(2, calls.size());
        assertEquals("startplay", calls.get(0).getString("action"));
        assertEquals("play", calls.get(1).getString("action"));
        for (JSONObject call : calls) {
            JSONObject payload = call.getJSONObject("json");
            assertEquals(61, payload.getLong("id"));
            assertEquals("song", payload.getString("type"));
            assertEquals("id=71", payload.getString("content"));
            assertEquals("1", payload.getString("mainsite"));
            assertEquals("1", payload.getString("mainsiteWeb"));
            assertFalse(payload.has("nickname") || payload.has("cookie") || payload.has("userId"));
        }
        JSONObject play = calls.get(1).getJSONObject("json");
        assertEquals(10, play.getLong("time"));
        assertEquals(71, play.getLong("sourceId"));
        assertEquals(0, play.getInt("download"));
        assertEquals("list", play.getString("source"));
        assertEquals(1, play.getInt("wifi"));
        assertEquals("playend", play.getString("end"));
        assertEquals("https://interface.music.163.com/eapi/song/lyric/v1", NeteaseApi.requestAddress("/api/song/lyric/v1", false));
        assertEquals("https://music.163.com/weapi/song/detail", NeteaseApi.requestAddress("/api/song/detail", true));
    }

    @Test public void scrobbleUsesWholeSecondsWithoutRoundingUpOrSendingZero() throws Exception {
        List<JSONObject> calls = new ArrayList<>();
        NeteaseApi api = new NeteaseApi("", () -> true, (path, data, web) -> {
            calls.add(event(data));
            return response(200);
        });
        assertThrows(IOException.class, () -> api.reportListen(61, 71, 999, false));
        assertTrue(calls.isEmpty());
        for (long[] entry : new long[][]{{1000, 1}, {30000, 30}, {30999, 30}, {291000, 291}}) {
            calls.clear();
            api.reportListen(61, 71, entry[0], false);
            assertEquals(2, calls.size());
            assertFalse(calls.get(0).getJSONObject("json").has("time"));
            assertEquals(entry[1], calls.get(1).getJSONObject("json").getLong("time"));
        }
    }

    @Test public void cachedRadioAndGuestSongsStayExcludedAfterMetadataRoundTrip() throws Exception {
        for (JSONObject original : List.of(song().put("radioProgramId", 55).put("radioId", 12),
                song().put("guestCatalog", true), song().put("playlistOrderScope", "netease-radio"))) {
            JSONObject cached = AudioCache.metadata(original).put("playbackSource", "netease")
                    .put("source", "cache").put("playbackCached", true);
            assertFalse(cached.toString(), NeteaseListenSync.eligible(cached, false, false));
        }
    }

    @Test public void invalidOrDeniedEventsNeverStartAndRevocationStopsTheSecondRequest() throws Exception {
        AtomicBoolean allowed = new AtomicBoolean(false);
        AtomicInteger calls = new AtomicInteger();
        NeteaseApi api = new NeteaseApi("", allowed::get, (path, data, web) -> {
            calls.incrementAndGet();
            allowed.set(false);
            return response(200);
        });
        assertThrows(IOException.class, () -> api.reportListen(61, 0, 30000, false));
        allowed.set(true);
        assertThrows(IOException.class, () -> api.reportListen(0, 0, 30000, false));
        assertThrows(IOException.class, () -> api.reportListen(61, 0, 0, false));
        assertEquals(0, calls.get());
        assertThrows(IOException.class, () -> api.reportListen(61, 71, 30000, false));
        assertEquals(1, calls.get());
        NetworkReadScope cancelled = new NetworkReadScope();
        cancelled.cancel();
        allowed.set(true);
        assertThrows(IOException.class, () -> cancelled.run(() -> { api.reportListen(61, 71, 30000, false); return null; }));
        assertEquals(1, calls.get());
    }

    @Test public void rejectedListenEventStopsTheSequenceEvenWithSuccessfulHttpTransport() {
        for (int code : new int[]{401, 500}) {
            for (String rejected : List.of("startplay", "play")) {
                List<String> actions = new ArrayList<>();
                NeteaseApi api = new NeteaseApi("", () -> true, (path, data, web) -> {
                    String action = event(data).optString("action");
                    actions.add(action);
                    return response(rejected.equals(action) ? code : 200);
                });
                IOException failure = assertThrows(IOException.class, () -> api.reportListen(61, 71, 35000, false));
                assertTrue(failure.getMessage(), failure.getMessage().contains(String.valueOf(code)));
                assertEquals(rejected.equals("startplay") ? List.of("startplay") : List.of("startplay", "play"), actions);
            }
        }
    }

    @Test public void failedRequestIsNotRetriedOrReportedAsSuccess() {
        for (int failedAt : new int[]{1, 2}) {
            AtomicInteger calls = new AtomicInteger();
            NeteaseApi api = new NeteaseApi("", () -> true, (path, data, web) -> {
                int index = calls.incrementAndGet();
                if (index == 2) {
                    JSONObject info = event(data).optJSONObject("json");
                    assertEquals("playend", info.optString("end"));
                    assertEquals(0, info.optInt("wifi", -1));
                }
                if (index == failedAt) throw new IOException("Synthetic transport failure");
                return response(200);
            });
            assertThrows(IOException.class, () -> api.reportListen(61, 71, 35000, false));
            assertEquals(failedAt, calls.get());
        }
    }
}
