package io.github.vutronmusic.personal;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

/** Device-local consent for one native NetEase login. No history, persistent queue or retries. */
final class NeteaseListenSync {
    private static final String PREFS = "vutron_netease_listening";
    private static final String CONSENT = "consent";
    private static final String TAG = "VutronListen";
    private static final ThreadPoolExecutor IO = new ThreadPoolExecutor(0, 1, 30, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(8), task -> {
                Thread thread = new Thread(task, "VutronListen");
                thread.setDaemon(true);
                thread.setPriority(Thread.MIN_PRIORITY);
                return thread;
            });
    private static volatile NetworkReadScope scope = new NetworkReadScope();

    private NeteaseListenSync() { }

    static synchronized void cancel() {
        NetworkReadScope old = scope;
        scope = new NetworkReadScope();
        IO.getQueue().clear();
        old.cancel();
    }

    static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void forgetLogin(Context context) {
        forgetLogin(preferences(context), null);
    }

    static void forgetLogin(SharedPreferences prefs, BackupRestoreTransaction transaction) {
        cancel();
        if (prefs.getString(CONSENT, "").isEmpty()) return;
        if (transaction != null) transaction.beforePreferences(prefs, java.util.List.of(CONSENT));
        prefs.edit().remove(CONSENT).apply();
    }

    private static long currentUser(Context context) {
        String profile = context.getSharedPreferences("vutron_user", Context.MODE_PRIVATE).getString("profile", "");
        if (profile == null || profile.isEmpty()) return 0;
        try { return new JSONObject(profile).optLong("userId"); }
        catch (JSONException malformed) { return 0; }
    }

    static String consentKey(long owner, String sessionKey) {
        return owner > 0 && !sessionKey.isEmpty() ? owner + ":" + sessionKey : "";
    }

    static boolean setting(Context context, long owner, Boolean enabled) throws IOException {
        // Account restore already holds SessionStore before cancelling reports. Keep that order here too.
        synchronized (SessionStore.class) {
            SessionStore.Version session = SessionStore.version(context);
            if (owner <= 0 || owner != currentUser(context) || !session.hasData())
                throw new IOException("请重新打开网易云账号设置");
            if (Boolean.TRUE.equals(enabled) && SessionStore.load(context).isEmpty())
                throw new IOException("请重新登录网易云");
            return setting(preferences(context), consentKey(owner, session.groupKey()), enabled);
        }
    }

    static synchronized boolean setting(SharedPreferences prefs, String key, Boolean enabled) throws IOException {
        if (key.isEmpty()) throw new IOException("请重新登录网易云");
        boolean granted = key.equals(prefs.getString(CONSENT, ""));
        if (enabled == null || enabled == granted) return granted;
        cancel();
        SharedPreferences.Editor change = prefs.edit();
        if (enabled) change.putString(CONSENT, key);
        else change.remove(CONSENT);
        if (!change.commit()) {
            prefs.edit().remove(CONSENT).apply();
            throw new IOException("无法保存听歌记录设置");
        }
        return enabled;
    }

    // Older cache rows can still have the radio playlist keys even if the program ID was discarded.
    static boolean excludedOrigin(JSONObject song) {
        return song.optBoolean("guestCatalog") || NeteaseRadioLibrary.isProgram(song) || song.optLong("radioId") > 0
                || "netease-radio".equals(song.optString("playlistOrderScope"))
                || song.optString("playlistVolumeKey").startsWith("netease-radio:");
    }

    static boolean eligible(JSONObject song, boolean remote, boolean matched) {
        if (song == null || song.optLong("id") <= 0 || matched || PluginMedia.isPlugin(song)
                || excludedOrigin(song) || song.optBoolean("manualLocalAudio")
                || song.optBoolean("playbackCached") && song.optBoolean("cachedListenExcluded")
                || song.optBoolean("matchedLocalAudio") || !"netease".equals(song.optString("playbackSource"))) return false;
        String source = song.optString("source");
        return (remote || song.optBoolean("playbackCached")) && (source.isEmpty() || "netease".equals(source) || "cache".equals(source));
    }

    private static long neteaseKeyId(String key) {
        if (!key.startsWith("netease:")) return 0;
        try { return Math.max(0, Long.parseLong(key.substring(8))); }
        catch (NumberFormatException invalid) { return 0; }
    }

    private static long albumId(JSONObject song) {
        long id = song.optLong("albumId");
        if (id > 0) return id;
        JSONObject album = song.optJSONObject("al");
        if (album == null) album = song.optJSONObject("album");
        return album == null ? 0 : Math.max(0, album.optLong("id"));
    }

    static long sourceId(JSONObject song) {
        long playlist = neteaseKeyId(song.optString("playlistVolumeKey"));
        return playlist > 0 ? playlist : albumId(song);
    }

    // "All cached tracks" replaces the playlist keys used by volume and ordering.
    // Keep a verified origin separate so it cannot change the active queue's identity.
    static void applyCachedOrigin(JSONObject song, JSONObject cached) throws JSONException {
        song.remove("cachedListenPlaylist");
        if (excludedOrigin(cached) || PluginMedia.isPlugin(cached)) {
            song.put("cachedListenExcluded", true);
            return;
        }
        song.remove("cachedListenExcluded");
        if (!"netease".equals(song.optString("playbackSource")) || sourceId(song) > 0) return;
        long album = albumId(cached);
        if (album > 0) {
            song.put("albumId", album);
            return;
        }
        long playlist = neteaseKeyId(cached.optString("playlistVolumeKey"));
        long owner = neteaseKeyId(cached.optString("playlistOrderScope"));
        if (playlist > 0 && owner > 0)
            song.put("cachedListenPlaylist", new JSONObject().put("id", playlist).put("owner", owner));
    }

    static long sourceId(JSONObject song, String grant) {
        String ownerScope = song.optString("playlistOrderScope");
        if (ownerScope.startsWith("netease:") && !grant.startsWith(ownerScope.substring(8) + ":")) return 0;
        long source = sourceId(song);
        if (source > 0 || !song.optBoolean("playbackCached")) return source;
        JSONObject playlist = song.optJSONObject("cachedListenPlaylist");
        return playlist != null && grant.startsWith(playlist.optLong("owner") + ":") ? playlist.optLong("id") : 0;
    }

    static Listen begin(Context context, JSONObject song, long duration, boolean remote, boolean matched) {
        if (duration <= 0 || !eligible(song, remote, matched)) return null;
        Context app = context.getApplicationContext();
        return begin(preferences(app), song, duration, () -> LocalOnlyMode.enabled(app),
                (grant, id, source, listenedMillis) -> upload(app, grant, id, source, listenedMillis));
    }

    interface Upload { void send(String grant, long id, long sourceId, long listenedMillis) throws Exception; }

    static Listen begin(SharedPreferences prefs, JSONObject song, long duration, BooleanSupplier offline, Upload upload) {
        NetworkReadScope permit = scope;
        String grant = prefs.getString(CONSENT, "");
        if (grant == null || grant.isEmpty() || offline.getAsBoolean()) return null;
        long id = song.optLong("id"), source = sourceId(song, grant);
        if (source <= 0) return null;
        return new Listen(duration, () -> permit == scope, listenedMillis ->
                enqueue(permit, () -> {
                    if (grant.equals(prefs.getString(CONSENT, "")) && !offline.getAsBoolean())
                        upload.send(grant, id, source, listenedMillis);
                    return null;
                }));
    }

    private static void enqueue(NetworkReadScope permit, java.util.concurrent.Callable<Void> task) {
        try {
            IO.execute(() -> {
                try { permit.run(task); }
                catch (Exception failure) {
                    if (permit == scope) Log.w(TAG, "Listening sync failed: " + failure.getClass().getSimpleName());
                }
            });
        } catch (RejectedExecutionException full) {
            Log.w(TAG, "Listening queue full");
        }
    }

    private static void upload(Context context, String grant, long id, long sourceId, long listenedMillis) throws IOException {
        SessionStore.Version login;
        String ownerGrant;
        synchronized (SessionStore.class) {
            login = SessionStore.version(context);
            if (!login.hasData()) return;
            ownerGrant = consentKey(currentUser(context), login.groupKey());
        }
        if (!grant.equals(ownerGrant)) return;
        BooleanSupplier allowed = () -> login.current() && !LocalOnlyMode.enabled(context)
                && grant.equals(preferences(context).getString(CONSENT, "")) && MusicConnectivity.available(context);
        if (!allowed.getAsBoolean()) return;
        String cookie = SessionStore.load(context);
        if (cookie.isEmpty() || !allowed.getAsBoolean()) return;
        MusicConnectivity.unobservedApi(cookie, allowed).reportListen(id, sourceId, listenedMillis, MusicConnectivity.wifi(context));
    }

    interface Report { void send(long listenedMillis); }

    /** Main-thread accumulator. A seek, resume or buffer boundary always starts a fresh interval. */
    static final class Listen {
        private final long duration;
        private final BooleanSupplier allowed;
        private final Report report;
        private long anchorTime = -1, anchorPosition;
        private double listened;
        private boolean ended;

        Listen(long duration, BooleanSupplier allowed, Report report) {
            this.duration = duration;
            this.allowed = allowed;
            this.report = report;
        }

        boolean active() { return !ended && allowed.getAsBoolean(); }

        void resume(long now, long position) {
            anchorTime = now;
            anchorPosition = position;
        }

        void sample(long now, long position, float speed) {
            if (anchorTime < 0 || ended) return;
            long elapsed = now - anchorTime, progress = position - anchorPosition;
            if (elapsed > 0 && progress > 0 && speed > 0)
                listened = Math.min(duration, listened + Math.min(elapsed, progress / (double) speed));
            resume(now, position);
        }

        void pause() { anchorTime = -1; }

        void finish() {
            if (ended) return;
            ended = true;
            long millis = (long) listened;
            if (allowed.getAsBoolean() && millis >= 1000 && PluginPlaybackReporter.shouldScrobble(millis, duration))
                report.send(millis);
        }

        void finish(long now, long position, float speed) {
            sample(now, position, speed);
            finish();
        }
    }
}
