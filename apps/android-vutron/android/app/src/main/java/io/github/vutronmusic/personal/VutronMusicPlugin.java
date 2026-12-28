package io.github.vutronmusic.personal;

import android.content.Context;
import android.content.Intent;
import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.provider.Settings;
import android.util.Base64;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.io.ByteArrayOutputStream;

    /** Native adapter shared by the Capacitor shell. */
@CapacitorPlugin(name = "VutronMusic")
public final class VutronMusicPlugin extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    /** Independent read lanes keep a slow catalog request from delaying playback and local mutations. */
    private final ExecutorService readWorker = Executors.newFixedThreadPool(3, runnable -> {
        Thread thread = new Thread(runnable, "VutronCatalogRead");
        thread.setDaemon(true);
        return thread;
    });
    private final ExecutorService suggestionWorker = Executors.newSingleThreadExecutor();
    private final ExecutorService playbackWorker = Executors.newSingleThreadExecutor();
    private final ExecutorService pluginWorker = Executors.newFixedThreadPool(3);
    private final LibraryReadRequests libraryReads = new LibraryReadRequests();
    private final HomeReadRequests homeReads = new HomeReadRequests();
    private final java.util.LinkedHashMap<String, Long> recentPlaylistReads = new java.util.LinkedHashMap<>(16, .75f, true);
    private final Object playbackCommandLock = new Object();
    private final PlaybackTrackSnapshot playbackTrack = new PlaybackTrackSnapshot();
    private long playbackCommandEpoch;
    private final Object onlineCacheLock = new Object();
    private volatile long onlineCacheEpoch;
    private void requireBatchOwner(SessionStore.Version login, long epoch) throws java.io.IOException {
        LibraryTaskRunner.checkCancelled();
        LocalOnlyMode.requireOnline(getContext());
        if (epoch != onlineCacheEpoch || !login.current())
            throw new java.io.IOException("账号或歌单已变化，批量缓存已停止");
    }
    private final java.util.concurrent.atomic.AtomicBoolean onlineMutationRunning = new java.util.concurrent.atomic.AtomicBoolean();
    private final LibraryTaskRunner libraryTasks = new LibraryTaskRunner(state -> notifyListeners("libraryTaskChanged", state));
    /** Keep the NetEase cookie jar between QR polling calls. */
    private final Map<String, NeteaseApi> qrSessions = new HashMap<>();
    private long qrEpoch;
    private void invalidateQrSessions() { synchronized(qrSessions) { qrEpoch++;qrSessions.clear(); } }
    private AppUpdateManager appUpdates;
    private PlaylistImportController playlistImports;
    private MusicConnectivity connectivity;
    private volatile String lastNetworkSnapshot = "";
    @PluginMethod
    public void setSystemAppearance(PluginCall call) {
        Boolean dark = call.getBoolean("dark");
        if (dark == null) { call.reject("缺少界面主题"); return; }
        getActivity().runOnUiThread(() -> {
            ((MainActivity) getActivity()).setSystemAppearance(dark);
            call.resolve();
        });
    }
    @Override public void load() {
        try { connectivity = new MusicConnectivity(getContext(), this::networkChanged); networkChanged(); }
        catch (RuntimeException failure) { android.util.Log.w("VutronNetwork", "Connectivity observer unavailable", failure); }
    }
    @Override protected void handleOnResume() {
        if (connectivity != null) connectivity.setForeground(true);
        networkChanged();
    }
    @Override protected void handleOnPause() {
        if (connectivity != null) connectivity.setForeground(false);
    }
    private JSObject networkState() {
        String reason = MusicConnectivity.reason(getContext());
        return new JSObject().put("enabled", LocalOnlyMode.enabled(getContext()))
                .put("manual", LocalOnlyMode.manual(getContext())).put("connected", MusicConnectivity.available(getContext()))
                .put("reason", reason.isEmpty() ? JSONObject.NULL : reason);
    }
    private void networkChanged() {
        try {
            if (connectivity != null) connectivity.scheduleRecovery();
            LocalOnlyMode.updateConnectivity(getContext(), MusicConnectivity.available(getContext()));
            synchronized (this) { if (appUpdates != null) appUpdates.onNetworkModeChanged(); }
            JSObject state = networkState();
            String snapshot = state.toString();
            if (!snapshot.equals(lastNetworkSnapshot)) {
                lastNetworkSnapshot = snapshot;
                if (state.optBoolean("enabled")) homeReads.cancel();
                notifyListeners("musicNetworkChanged", state, true);
            }
        } catch (Exception failure) { android.util.Log.w("VutronNetwork", "Unable to update offline policy", failure); }
    }
    private synchronized PlaylistImportController playlistImports() throws Exception {
        if (playlistImports == null) playlistImports = new PlaylistImportController(getContext(), libraryTasks);
        return playlistImports;
    }

    private synchronized AppUpdateManager appUpdates() throws Exception {
        if (appUpdates == null) appUpdates = new AppUpdateManager(getContext(), state -> notifyListeners("appUpdateChanged", state));
        return appUpdates;
    }

    @PluginMethod public void getMixedPlaylists(PluginCall call) {
        worker.execute(() -> {
            try { call.resolve(new JSObject().put("playlists", MixedPlaylistStore.list(getContext()))); }
            catch (Exception failure) { call.reject(message(failure, "MIXED_READ_FAILED"), "MIXED_READ_FAILED"); }
        });
    }

    @PluginMethod public void getProcessExitDiagnostics(PluginCall call) {
        worker.execute(() -> {
            try { call.resolve(JSObject.fromJSONObject(ProcessExitDiagnostics.read(getContext(), (int) longArg(call, "limit", 5)))); }
            catch (Exception failure) { call.reject("Cannot read local process exit records", "PROCESS_EXIT_UNAVAILABLE"); }
        });
    }

    @PluginMethod public void getMixedPlaylistTracks(PluginCall call) {
        worker.execute(() -> {
            try { call.resolve(JSObject.fromJSONObject(MixedPlaylistStore.page(getContext(), call.getString("playlistId", ""),
                    (int) longArg(call, "offset", 0L), (int) longArg(call, "limit", 80L), longArg(call, "expectedRevision", 0L)))); }
            catch (Exception failure) { call.reject(message(failure, "MIXED_READ_FAILED"), failure instanceof MixedPlaylistStore.Failure ? failure.getMessage() : "MIXED_READ_FAILED"); }
        });
    }

    @PluginMethod public void manageMixedPlaylist(PluginCall call) {
        worker.execute(() -> {
            try {
                JSONArray input = call.getArray("items"), rows = input == null ? null : MixedPlaylistStore.inputs(getContext(), input);
                JSONObject result = MixedPlaylistStore.mutate(getContext(), call.getData(), rows);
                if (result.optBoolean("changed")) notifyListeners("mixedPlaylistsChanged", JSObject.fromJSONObject(result));
                call.resolve(JSObject.fromJSONObject(result));
            } catch (Exception failure) { call.reject(message(failure, "MIXED_WRITE_FAILED"), failure instanceof MixedPlaylistStore.Failure
                    || String.valueOf(failure.getMessage()).startsWith("COVER_") ? failure.getMessage() : "MIXED_WRITE_FAILED"); }
        });
    }

    @PluginMethod public void playMixedPlaylist(PluginCall call) {
        final long epoch, routeEpoch = AndroidPlaybackService.routeEpoch();
        synchronized (playbackCommandLock) { epoch = ++playbackCommandEpoch; }
        playbackWorker.execute(() -> {
            try {
                JSONArray songs = MixedPlaylistStore.playback(getContext(), call.getString("playlistId", ""), longArg(call, "expectedRevision", -1L));
                String entry = call.getString("entryId", ""); int index = -1;
                for (int i = 0; i < songs.length(); i++) if (entry.equals(songs.getJSONObject(i).optString("mixedEntryId"))) { index = i; break; }
                if (index < 0) throw new MixedPlaylistStore.Failure("MIXED_NOT_FOUND");
                MixedPlaylistStore.requirePlayable(getContext(), songs.getJSONObject(index));
                synchronized (playbackCommandLock) {
                    if (epoch != playbackCommandEpoch) throw new MixedPlaylistStore.Failure("MIXED_PLAY_CANCELLED");
                    PlaybackQueue.Snapshot queue = PlaybackQueue.replace(getContext(), songs, index);
                    ContextCompat.startForegroundService(getContext(), new Intent(getContext(), AndroidPlaybackService.class)
                            .setAction(AndroidPlaybackService.ACTION_QUEUE).putExtra("queueToken", queue.token)
                            .putExtra("resumePosition", (int) Math.min(Integer.MAX_VALUE, Math.max(-1L, longArg(call, "position", -1L))))
                            .putExtra(AndroidPlaybackService.ROUTE_EPOCH, routeEpoch));
                }
                call.resolve();
            } catch (Exception failure) { call.reject(message(failure, "MIXED_PLAY_FAILED"), failure instanceof MixedPlaylistStore.Failure ? failure.getMessage() : "MIXED_PLAY_FAILED"); }
        });
    }

    @PluginMethod
    public void getAppUpdateState(PluginCall call) {
        try { call.resolve(appUpdates().getState()); }
        catch (Exception failure) { call.reject("读取应用更新状态失败（" + failure.getClass().getSimpleName() + "）"); }
    }

    @PluginMethod
    public void setAutoCheckUpdates(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) { call.reject("缺少自动检查更新设置"); return; }
        try { call.resolve(appUpdates().setAutoCheck(enabled)); }
        catch (Exception failure) { call.reject("保存应用更新设置失败（" + failure.getClass().getSimpleName() + "）"); }
    }

    @PluginMethod public void setAppUpdateChannel(PluginCall call) {
        try { call.resolve(appUpdates().setChannel(call.getString("channel", ""))); }
        catch (Exception failure) { call.reject(message(failure, "UPDATE_SETTINGS_FAILED")); }
    }

    @PluginMethod public void acknowledgeAppUpdate(PluginCall call) {
        try { call.resolve(appUpdates().acknowledge(call.getString("token", ""))); }
        catch (Exception failure) { call.reject(message(failure, "UPDATE_CONFIRMATION_FAILED")); }
    }

    @PluginMethod public void saveDesktopExporter(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/zip").putExtra(Intent.EXTRA_TITLE, "VutronMusic-Desktop-Exporter.zip");
        try { startActivityForResult(call, intent, "desktopExporterSaved"); }
        catch (RuntimeException unavailable) { call.reject("EXPORT_TOOL_UNAVAILABLE"); }
    }

    @ActivityCallback private void desktopExporterSaved(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != android.app.Activity.RESULT_OK || uri == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        Context context = getContext().getApplicationContext();
        worker.execute(() -> {
            try {
                try (java.io.InputStream input = context.getAssets().open("VutronMusic-Desktop-Exporter.zip");
                     java.io.OutputStream output = context.getContentResolver().openOutputStream(uri, "wt")) {
                    if (output == null) throw new java.io.IOException("EXPORT_TOOL_WRITE_FAILED");
                    byte[] buffer = new byte[16384];
                    int count;
                    while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
                }
                call.resolve(new JSObject().put("saved", true));
            } catch (Exception failure) { call.reject("EXPORT_TOOL_WRITE_FAILED"); }
        });
    }

    @PluginMethod public void exportAppUpdateInstaller(PluginCall call) {
        try {
            JSObject state = appUpdates().getState();
            if (!state.optBoolean("canExportInstaller") || state.optBoolean("acknowledgementRequired")) throw new java.io.IOException("UPDATE_EXPORT_NOT_READY");
            call.getData().put("exportTargetToken", state.getString("acknowledgementToken"));
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/vnd.android.package-archive")
                    .putExtra(Intent.EXTRA_TITLE, "Vutron-Music-Mobile-" + state.getString("latestVersion") + "-arm64.apk");
            startActivityForResult(call, intent, "updateInstallerExported");
        } catch (Exception failure) { call.reject(message(failure, "UPDATE_EXPORT_FAILED")); }
    }

    @ActivityCallback private void updateInstallerExported(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != android.app.Activity.RESULT_OK || uri == null) { call.resolve(new JSObject().put("cancelled", true).put("exported", false)); return; }
        try { appUpdates().exportInstaller(uri, call.getString("exportTargetToken", ""), call::resolve); }
        catch (Exception failure) { call.reject(message(failure, "UPDATE_EXPORT_FAILED")); }
    }

    @PluginMethod
    public void checkAppUpdate(PluginCall call) {
        try { appUpdates().check(call.getBoolean("manual", false), call::resolve); }
        catch (Exception failure) { call.reject("启动应用更新检查失败（" + failure.getClass().getSimpleName() + "）"); }
    }

    @PluginMethod
    public void downloadAppUpdate(PluginCall call) {
        try { appUpdates().download(call::resolve); }
        catch (Exception failure) { call.reject("启动更新下载失败（" + failure.getClass().getSimpleName() + "）"); }
    }

    @PluginMethod
    public void installAppUpdate(PluginCall call) {
        try { appUpdates().install(getActivity(), call::resolve); }
        catch (Exception failure) { call.reject("启动更新安装失败（" + failure.getClass().getSimpleName() + "）"); }
    }

    @PluginMethod
    public void getLocalOnly(PluginCall call) {
        networkChanged();
        call.resolve(networkState());
    }

    @PluginMethod
    public void retryConnectivity(PluginCall call) {
        MusicConnectivity.retryConnectivity(getContext()).whenComplete((connected, failure) -> {
            if (failure != null) { call.reject("网络连通性检查失败", "CONNECTIVITY_CHECK_FAILED"); return; }
            networkChanged();
            call.resolve(networkState());
        });
    }

    @PluginMethod
    public void setLocalOnly(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) { call.reject("缺少本地模式设置"); return; }
        try {
            if(enabled) invalidateQrSessions();
            LocalOnlyMode.setEnabled(getContext(), enabled, call.getBoolean("manual", enabled));
            networkChanged();
            synchronized (this) { if (appUpdates != null) appUpdates.onNetworkModeChanged(); }
            call.resolve(networkState());
        } catch (Exception failure) { call.reject(message(failure, "保存本地模式失败")); }
    }

    @PluginMethod
    public void getSession(PluginCall call) {
        Context context = getContext();
        SessionStore.Version login = SessionStore.version(context);
        worker.execute(() -> {
            try {
                String cookie = login.loadIfCurrent(context);
                if (cookie.isEmpty()) { call.resolve(new JSObject().put("loggedIn", false)); return; }
                JSONObject account = null;
                String cached = context.getSharedPreferences("vutron_user", Context.MODE_PRIVATE).getString("profile", "");
                try { if (!cached.isEmpty()) account = new JSONObject(cached); }
                catch (org.json.JSONException invalid) { android.util.Log.w("VutronSession", "Saved profile is unreadable", invalid); }
                if (account != null && account.optLong("userId") > 0 && !call.getBoolean("refresh", false)) {
                    if (!login.current()) { call.resolve(new JSObject().put("loggedIn", false)); return; }
                    call.resolve(new JSObject().put("loggedIn", true).put("profile", profile(account))); return;
                }
                try {
                    LocalOnlyMode.requireOnline(context);
                    account = MusicConnectivity.netease(context, cookie,
                            () -> !LocalOnlyMode.enabled(context) && login.current()).profile();
                    synchronized (qrSessions) {
                        if (!login.current()) { call.resolve(new JSObject().put("loggedIn", false)); return; }
                        cacheProfile(context, account);
                    }
                } catch (Exception networkUnavailable) {
                    if (!login.current()) { call.resolve(new JSObject().put("loggedIn", false)); return; }
                    if (account == null || account.optLong("userId") <= 0) {
                        call.resolve(new JSObject().put("loggedIn", false).put("sessionSaved", true).put("restorePending", true)); return;
                    }
                }
                JSObject result = new JSObject().put("loggedIn", true).put("profile", profile(account));
                call.resolve(result);
            } catch (Exception error) {
                android.util.Log.w("VutronSession", "Session restoration failed", error);
                call.resolve(new JSObject().put("loggedIn", false));
            }
        });
    }

    @PluginMethod
    public void loginWithCookie(PluginCall call) {
        String cookie = call.getString("cookie", "");
        if (cookie.trim().isEmpty()) { call.reject("请输入网易云 Cookie"); return; }
        final long epoch;
        synchronized(qrSessions) { qrSessions.clear();epoch=++qrEpoch; }
        worker.execute(() -> {
            try {
                Context context = getContext();
                NeteaseApi api = MusicConnectivity.unobservedApi(cookie, () -> true);
                JSONObject account = api.profile();
                synchronized(qrSessions) {
                    if(epoch!=qrEpoch) throw new java.io.IOException("登录操作已取消");
                    saveLogin(context, api.getCookie(), account);
                }
                call.resolve(new JSObject().put("profile", profile(account)));
            } catch (Exception error) {
                call.reject(error.getMessage() == null ? "网易云登录失败" : error.getMessage());
            }
        });
    }

    /** Create a NetEase QR login session and return a ready-to-display PNG. */
    @PluginMethod
    public void createQrLogin(PluginCall call) {
        final long epoch;
        synchronized(qrSessions) { qrSessions.clear();epoch=++qrEpoch; }
        worker.execute(() -> {
            try {
                NeteaseApi api = MusicConnectivity.unobservedApi("", () -> true);
                String key = api.qrKey();
                String url = "https://music.163.com/login?codekey=" + key;
                String imageData = qrPngData(url);
                synchronized (qrSessions) {
                    if(epoch!=qrEpoch) { call.reject("二维码登录已取消");return; }
                    qrSessions.put(key, api);
                }
                call.resolve(new JSObject().put("key", key).put("url", url).put("imageData", imageData));
            } catch (Exception error) {
                call.reject(message(error, "二维码获取失败"));
            }
        });
    }

    /** Poll a QR login session. Codes 801/802 mean waiting/scanned, 803 is success. */
    @PluginMethod
    public void checkQrLogin(PluginCall call) {
        String key = call.getString("key", "").trim();
        if (key.isEmpty()) { call.reject("二维码登录标识无效"); return; }
        worker.execute(() -> {
            NeteaseApi api;
            synchronized (qrSessions) { api = qrSessions.get(key); }
            if (api == null) { call.reject("二维码登录已失效，请重新生成"); return; }
            try {
                JSONObject response = api.qrCheck(key);
                int code = response.optInt("code");
                JSObject result = new JSObject().put("code", code)
                        .put("message", response.optString("message", response.optString("msg", "")))
                        .put("loggedIn", false);
                if (code == 803) {
                    // Some NetEase deployments return the authenticated cookie
                    // in the JSON body instead of a Set-Cookie header.  Feed it
                    // into the same jar before validating the profile so QR
                    // login works across both response variants.
                    String responseCookie = response.optString("cookie", "")
                            .replace(" HTTPOnly", "");
                    if (!responseCookie.trim().isEmpty()) api.setCookie(responseCookie);
                    JSONObject account = api.profile();
                    Context context = getContext();
                    String cookie = api.getCookie();
                    if (cookie.trim().isEmpty()) throw new java.io.IOException("二维码登录未返回有效会话");
                    if(!QrLoginCommit.commit(qrSessions,key,api,() -> {
                        saveLogin(context, cookie, account);
                    })) { call.resolve(new JSObject().put("code",800).put("loggedIn",false).put("message","二维码登录已取消"));return; }
                    result.put("loggedIn", true).put("profile", profile(account));
                } else if (code == 800) {
                    synchronized (qrSessions) { qrSessions.remove(key); }
                }
                call.resolve(result);
            } catch (Exception error) {
                call.reject(message(error, "二维码登录检查失败"));
            }
        });
    }

    @PluginMethod
    public void cancelQrLogin(PluginCall call) {
        String key = call.getString("key", "").trim();
        synchronized(qrSessions) {
            if(key.isEmpty()) { qrEpoch++;qrSessions.clear(); }
            else if(qrSessions.remove(key)!=null) qrEpoch++;
        }
        call.resolve();
    }

    @PluginMethod
    public void logout(PluginCall call) {
        synchronized(playbackCommandLock) {
            playbackCommandEpoch++;
            playbackTrack.clear();
            Context context = getContext();
            cachedUserId(context);
            synchronized(qrSessions) {
                qrEpoch++;qrSessions.clear();
                homeReads.cancel();
                synchronized (SessionStore.class) {
                    NeteaseListenSync.forgetLogin(context);
                    SessionStore.clear(context);
                    context.getSharedPreferences("vutron_user", Context.MODE_PRIVATE).edit().clear().apply();
                }
            }
            if (AndroidPlaybackService.isActive()) {
                ContextCompat.startForegroundService(context,
                        new Intent(context, AndroidPlaybackService.class).setAction(AndroidPlaybackService.ACTION_STOP));
            } else {
                context.getSharedPreferences("vutron_playback", Context.MODE_PRIVATE).edit().clear().apply();
            }
            call.resolve();
        }
    }

    @PluginMethod
    public void getPlaylists(PluginCall call) {
        SessionStore.Version login = SessionStore.version(getContext());
        worker.execute(() -> {
            try {
                NeteaseApi api = MusicConnectivity.authenticated(getContext(), login);
                long userId = longArg(call, "userId", 0L);
                Context context = getContext();
                List<JSONObject> fetched = api.playlists(userId);
                if (!login.current()) throw new java.io.InterruptedIOException();
                try { PlaylistCache.savePlaylists(context, userId, fetched); } catch (java.io.IOException ignored) { }
                JSONArray values = new JSONArray();
                for (JSONObject item : fetched) values.put(playlist(item, context));
                if (!login.current()) throw new java.io.InterruptedIOException();
                call.resolve(new JSObject().put("playlists", values));
            } catch (Exception error) {
                if (!login.current()) { call.reject("登录状态已变化，请刷新后重试"); return; }
                long userId = longArg(call, "userId", 0L);
                List<JSONObject> cached = PlaylistCache.readPlaylists(getContext(), userId);
                if (cached.isEmpty()) { call.reject(message(error, "读取歌单失败")); return; }
                JSONArray values = new JSONArray();
                for (JSONObject item : cached) values.put(playlist(item, getContext()));
                if (!login.current()) { call.reject("登录状态已变化，请刷新后重试"); return; }
                call.resolve(new JSObject().put("playlists", values).put("cached", true));
            }
        });
    }

    @PluginMethod public void getLikedTrackIds(PluginCall call) {
        SessionStore.Version login = SessionStore.version(getContext());
        worker.execute(() -> {
            try { call.resolve(JSObject.fromJSONObject(OnlineLibraryManager.liked(getContext(), login))); }
            catch (Exception error) { call.reject(message(error, "读取喜欢列表失败")); }
        });
    }

    private final java.util.concurrent.atomic.AtomicBoolean commentMutationRunning = new java.util.concurrent.atomic.AtomicBoolean();
    @PluginMethod public void getComments(PluginCall call) { commentRequest(call, "list"); }
    @PluginMethod public void getCommentReplies(PluginCall call) { commentRequest(call, "floor"); }
    @PluginMethod public void manageComment(PluginCall call) { commentRequest(call, "write"); }

    @PluginMethod public void getNeteaseListenSync(PluginCall call) { listenSyncSetting(call, null); }

    @PluginMethod public void setNeteaseListenSync(PluginCall call) {
        if (!(call.getData().opt("enabled") instanceof Boolean enabled)) { call.reject("同步选项无效"); return; }
        listenSyncSetting(call, enabled);
    }

    private void listenSyncSetting(PluginCall call, Boolean enabled) {
        // Local setting on the Capacitor plugin thread. Revocation must not wait behind network jobs.
        try {
            boolean value = NeteaseListenSync.setting(getContext(), longArg(call, "userId", 0), enabled);
            call.resolve(new JSObject().put("enabled", value));
        } catch (Exception failure) { call.reject(message(failure, "读写听歌记录设置失败")); }
    }

    @PluginMethod public void getPlaybackTuning(PluginCall call) {
        try { call.resolve(new JSObject(PlaybackTuning.read(getContext()).toString())); }
        catch (Exception error) { call.reject(message(error,"读取播放设置失败")); }
    }
    @PluginMethod public void updatePlaybackTuning(PluginCall call) {
        try {
            PlaybackTuning.update(getContext(),call.getData());
            AndroidPlaybackService.onPlaybackTuningChanged(getContext(), () -> {
                try { call.resolve(new JSObject(PlaybackTuning.read(getContext()).toString())); }
                catch (Exception error) { call.reject(message(error,"读取播放设置失败")); }
            });
        } catch (Exception error) { call.reject(message(error,"保存播放设置失败")); }
    }

    private void commentRequest(PluginCall call, String operation) {
        boolean write = "write".equals(operation);
        if (write && !commentMutationRunning.compareAndSet(false, true)) { call.reject("评论操作进行中，请稍候"); return; }
        SessionStore.Version login = SessionStore.version(getContext());
        worker.execute(() -> {
            try {
                NeteaseApi api = MusicConnectivity.authenticated(getContext(), login);
                String type = call.getString("targetType", "track"), id = call.getString("targetId", "");
                JSONObject result;
                if ("list".equals(operation)) result = api.comments(type, id, call.getInt("sort", 99), call.getInt("page", 1), call.getString("cursor", "0"));
                else if ("floor".equals(operation)) result = api.commentFloor(type, id, call.getString("parentId", ""), call.getString("cursor", "0"));
                else {
                    String action = call.getString("action", "");
                    if ("like".equals(action)) {
                        if (!(call.getData().opt("liked") instanceof Boolean)) throw new java.io.IOException("点赞参数无效");
                        api.likeComment(type,id,call.getString("commentId",""),call.getBoolean("liked",false));
                    } else api.submitComment(type,id,action,call.getString("content",""),call.getString("commentId",""));
                    result = new JSONObject().put("committed",true);
                }
                LocalOnlyMode.requireOnline(getContext());
                if (!login.current()) throw new java.io.IOException("登录状态已变化，请重新打开评论");
                call.resolve(JSObject.fromJSONObject(result));
            } catch (NeteaseApi.CommentFailure failure) { call.reject(failure.getMessage(),String.valueOf(failure.code)); }
            catch (Exception failure) { call.reject(message(failure,"评论操作失败")); }
            finally { if (write) commentMutationRunning.set(false); }
        });
    }

    private final java.util.concurrent.atomic.AtomicBoolean radioMutationRunning = new java.util.concurrent.atomic.AtomicBoolean();
    @PluginMethod public void getNeteaseRadios(PluginCall call) { radioRequest(call, "list"); }
    @PluginMethod public void getNeteaseRadioDetail(PluginCall call) { radioRequest(call, "detail"); }
    @PluginMethod public void getNeteaseRadioPrograms(PluginCall call) { radioRequest(call, "programs"); }
    @PluginMethod public void getNeteaseRadioProgram(PluginCall call) { radioRequest(call, "program"); }
    @PluginMethod public void setNeteaseRadioSubscription(PluginCall call) { radioRequest(call, "subscribe"); }
    private void radioRequest(PluginCall call, String operation) {
        boolean mutation = "subscribe".equals(operation);
        if (mutation && !radioMutationRunning.compareAndSet(false, true)) { call.reject("RADIO_BUSY", "RADIO_BUSY"); return; }
        SessionStore.Version login = SessionStore.version(getContext());
        if (!mutation) {
            libraryReads.submit(call, readWorker, "radio:" + login.groupKey() + ":" + operation + ":" + readArguments(call),
                    group -> readRadio(call, operation, login));
            return;
        }
        worker.execute(() -> {
            try { call.resolve(readRadio(call, operation, login)); }
            catch (Exception failure) {
                String code = failure.getMessage() != null && failure.getMessage().startsWith("RADIO_") ? failure.getMessage() : "RADIO_REQUEST_FAILED";
                call.reject(message(failure, code), code);
            }
            finally { radioMutationRunning.set(false); }
        });
    }

    private JSObject readRadio(PluginCall call, String operation, SessionStore.Version login) throws Exception {
        NeteaseRadioLibrary.Session session = new NeteaseRadioLibrary.Session(getContext(), login, longArg(call, "userId", 0));
        JSONObject result;
        long radioId = longArg(call, "radioId", 0);
        if ("list".equals(operation)) result = NeteaseRadioLibrary.list(session, call.getString("kind", "subscribed"), call.getString("keywords", ""), call.getInt("offset", 0), call.getInt("limit", 30));
        else if ("programs".equals(operation)) result = NeteaseRadioLibrary.programs(session, radioId, call.getInt("offset", 0), call.getInt("limit", 30), call.getBoolean("ascending", false));
        else if ("program".equals(operation)) result = new JSONObject().put("userId", session.userId)
                .put("program", NeteaseRadioLibrary.program(getContext(), session.api.radioProgram(longArg(call, "programId", 0))));
        else if ("subscribe".equals(operation)) {
            if (!(call.getData().opt("subscribed") instanceof Boolean)) throw new java.io.IOException("RADIO_INVALID_SUBSCRIPTION");
            session.api.subscribeRadio(radioId, call.getBoolean("subscribed", false));
            result = new JSONObject().put("userId", session.userId).put("radioId", radioId).put("committed", true);
            try { result.put("radio", NeteaseRadioLibrary.summary(getContext(), session.api.radioDetail(radioId))); }
            catch (Exception refreshFailure) { result.put("refreshFailed", true); }
        } else result = new JSONObject().put("userId", session.userId).put("radio", NeteaseRadioLibrary.summary(getContext(), session.api.radioDetail(radioId)));
        if ("subscribe".equals(operation)) session.checkOwner(); else session.check();
        return JSObject.fromJSONObject(result);
    }

    private static String readArguments(PluginCall call) {
        java.util.TreeMap<String, Object> args = new java.util.TreeMap<>();
        java.util.Iterator<String> keys = call.getData().keys();
        while (keys.hasNext()) { String key = keys.next(); if (!"requestToken".equals(key)) args.put(key, call.getData().opt(key)); }
        return new JSONObject(args).toString();
    }

    @PluginMethod public void cancelLibraryRead(PluginCall call) {
        call.resolve(new JSObject().put("cancelled", libraryReads.cancel(call.getString("requestToken", ""))));
    }

    @PluginMethod public void getOnlineLibrary(PluginCall call) {
        SessionStore.Version login = SessionStore.version(getContext());
        worker.execute(() -> {
            try { call.resolve(onlineLibrarySnapshot(OnlineLibraryManager.read(getContext(), login, longArg(call, "playlistId", 0)))); }
            catch (Exception error) { call.reject(message(error, "同步歌单资料失败")); }
        });
    }

    @PluginMethod public void manageNeteaseLibrary(PluginCall call) {
        synchronized(onlineCacheLock) { onlineCacheEpoch++; }
        if (!onlineMutationRunning.compareAndSet(false, true)) { call.reject("歌单操作进行中，请稍候"); return; }
        SessionStore.Version login = SessionStore.version(getContext());
        worker.execute(() -> {
            try { call.resolve(onlineLibrarySnapshot(OnlineLibraryManager.mutate(getContext(), login, call.getData()))); }
            catch (Exception error) { call.reject(message(error, "歌单操作失败")); }
            finally { onlineMutationRunning.set(false); }
        });
    }

    private JSObject onlineLibrarySnapshot(JSONObject result) throws Exception {
        JSObject output = JSObject.fromJSONObject(result);
        JSONArray raw = result.optJSONArray("playlists");
        if (raw != null) { JSONArray rows = new JSONArray(); for (int i = 0; i < raw.length(); i++) rows.put(playlist(raw.getJSONObject(i), getContext())); output.put("playlists", rows); }
        if (result.optJSONObject("playlist") != null) output.put("playlist", playlist(result.getJSONObject("playlist"), getContext()));
        if (result.optJSONArray("tracks") != null) output.put("tracks", localLibraryTracks(result.getJSONArray("tracks")));
        return output;
    }

    @PluginMethod
    public void getPlaylistTracks(PluginCall call) {
        SessionStore.Version login = SessionStore.version(getContext());
        long epoch = onlineCacheEpoch;
        if (Boolean.TRUE.equals(call.getBoolean("cacheOnly", false))) {
            worker.execute(() -> cachePlaylistOnly(call, login, epoch));
            return;
        }
        String key = "playlist:" + login.groupKey() + ":" + epoch + ":" + longArg(call, "playlistId", 0)
                + ":" + longArg(call, "userId", cachedUserId(getContext()));
        libraryReads.submit(call, readWorker, key + ":" + call.getBoolean("forceRefresh", false),
                group -> {
                    JSObject result = readPlaylistTracks(call, login, epoch, key, group);
                    if (!login.current()) throw new java.io.InterruptedIOException();
                    return result;
                });
    }

    private boolean recentlyReadPlaylist(String key) {
        synchronized (recentPlaylistReads) {
            Long time = recentPlaylistReads.get(key);
            return time != null && android.os.SystemClock.elapsedRealtime() - time < 30_000;
        }
    }

    private JSObject readPlaylistTracks(PluginCall call, SessionStore.Version login, long epoch, String key, LibraryReadRequests.Group group) throws Exception {
            Context context = getContext();
            long playlistId = longArg(call, "playlistId", 0L), owner = cachedUserId(context);

            JSONArray values = new JSONArray();
            if (longArg(call, "userId", owner) != owner || !login.current())
                throw new java.io.IOException("账号已变化，请重新打开歌单");
            try {
                NeteaseApi api = MusicConnectivity.authenticated(context, login);
                if (epoch == onlineCacheEpoch && !call.getBoolean("forceRefresh", false) && recentlyReadPlaylist(key)
                        && PlaylistCache.hasTrackSnapshot(context, owner, playlistId)) {
                    JSONArray reused = new JSONArray();
                    for (JSONObject item : PlaylistCache.readTracks(context, owner, playlistId)) {
                        NetworkReadScope.check();
                        reused.put(track(item, context));
                    }
                    for (JSONObject item : PlaylistCache.readPlaylists(context, owner)) if (item.optLong("id") == playlistId)
                        return new JSObject().put("tracks", reused).put("playlist", playlist(item, context)).put("reused", true);
                }
                JSONObject metadata = api.playlistDetail(playlistId);
                JSObject summary = playlist(metadata, context);
                List<JSONObject> fetched = api.tracks(metadata, (appended, total) -> {
                    NetworkReadScope.check();
                    if (!login.current() || owner != cachedUserId(context) || LocalOnlyMode.enabled(context)) throw new java.io.IOException("账号或网络模式已变化，请重新打开歌单");
                    JSONArray batch = new JSONArray(); int offset = values.length();
                    for (JSONObject item : appended) {
                        NetworkReadScope.check();
                        JSObject standardized = track(item, context); values.put(standardized); batch.put(standardized);
                        if (batch.length() == 80) {
                            playlistProgress(group, login, owner, playlistId, offset, total, batch, summary);
                            offset = values.length(); batch = new JSONArray();
                        }
                    }
                    if (batch.length() > 0) playlistProgress(group, login, owner, playlistId, offset, total, batch, summary);
                });
                if (!login.current() || owner != cachedUserId(context) || LocalOnlyMode.enabled(context)) throw new java.io.IOException("账号或网络模式已变化，请重新打开歌单");
                JSObject result = new JSObject().put("tracks", values).put("playlist", summary);
                try {
                    NetworkReadScope.check();
                    if (epoch == onlineCacheEpoch && PlaylistCache.saveTracks(context, owner, playlistId, fetched, metadata)) {
                        result.put("cacheSaved", true);
                        synchronized (recentPlaylistReads) {
                            recentPlaylistReads.put(key, android.os.SystemClock.elapsedRealtime());
                            while (recentPlaylistReads.size() > 32) recentPlaylistReads.remove(recentPlaylistReads.keySet().iterator().next());
                        }
                    }
                } catch (java.io.IOException cacheFailure) { NetworkReadScope.check(); android.util.Log.w("VutronPlaylistCache", "Unable to persist the opened playlist", cacheFailure); }
                return result;
            } catch (Exception error) {
                NetworkReadScope.check();
                if (!login.current() || owner != cachedUserId(context)) throw error;
                JSONArray cached = new JSONArray();
                for (JSONObject item : PlaylistCache.readTracks(context, owner, playlistId)) {
                    NetworkReadScope.check();
                    cached.put(track(item, context));
                }
                if (cached.length() == 0 && !PlaylistCache.hasTrackSnapshot(context, owner, playlistId)) {
                    if (values.length() > 0) return new JSObject().put("tracks", values).put("incomplete", true).put("message", message(error, "歌曲未全部加载，请重试"));
                    throw error;
                }
                JSObject summary = call.getObject("playlist", new JSObject().put("id", playlistId));
                for (JSONObject item : PlaylistCache.readPlaylists(context, owner)) {
                    if (item.optLong("id") == playlistId) { summary = playlist(item, context); break; }
                }
                String reason = MusicConnectivity.reason(context);
                summary.put("offlineSnapshot", true).put("cacheOwnerId", owner).put("tracksIncomplete", false)
                        .put("tracksLoadError", "").put("offlineReason", reason.isEmpty() ? "request" : reason);
                return new JSObject().put("tracks", cached).put("cached", true).put("playlist", summary);
            }
    }

    private void playlistProgress(LibraryReadRequests.Group group, SessionStore.Version login, long owner,
                                  long playlistId, int offset, int total, JSONArray batch, JSObject summary) throws java.io.IOException {
        if (!login.current()) throw new java.io.InterruptedIOException();
        JSObject progress = new JSObject().put("userId", owner).put("playlistId", playlistId)
                .put("offset", offset).put("total", total).put("tracks", batch).put("playlist", summary);
        group.progress(progress, (token, event) -> notifyListeners("playlistTracksProgress", event.put("requestToken", token)));
    }

    private void cachePlaylistOnly(PluginCall call, SessionStore.Version login, long epoch) {
        Context context = getContext();
        boolean saved = false;
        try {
            long playlistId = longArg(call, "playlistId", 0L), owner = cachedUserId(context);
            if (playlistId > 0 && owner > 0 && longArg(call, "userId", owner) == owner && login.hasData()) {
                // The API consults this gate before every page request and while reading its response.
                java.util.function.BooleanSupplier admitted = () -> epoch == onlineCacheEpoch && !LocalOnlyMode.enabled(context)
                        && login.current() && ArtworkCache.canAutomaticallyCache(context);
                if (admitted.getAsBoolean() && !PlaylistCache.excludesAutomaticSnapshot(context, owner, playlistId)) {
                    String cookie = login.loadIfCurrent(context);
                    if (cookie.isEmpty()) throw new java.io.IOException("请先登录网易云");
                    NeteaseApi api = MusicConnectivity.unobservedApi(cookie, admitted);
                    JSONObject metadata = api.playlistDetail(playlistId);
                    if (admitted.getAsBoolean()) {
                        List<JSONObject> tracks = api.tracks(metadata);
                        synchronized (onlineCacheLock) {
                            if (admitted.getAsBoolean() && owner == cachedUserId(context)) {
                                saved = PlaylistCache.saveTracks(context, owner, playlistId, tracks, metadata);
                                if (saved) ArtworkCache.enqueue(context, metadata.optString("coverImgUrl", metadata.optString("picUrl", "")));
                            }
                        }
                    }
                }
            }
        } catch (Exception failure) {
            android.util.Log.d("VutronPlaylistCache", "Background playlist not saved: " + failure.getClass().getSimpleName());
        }
        call.resolve(new JSObject().put("tracks", new JSONArray()).put("cacheSaved", saved).put("cacheSkipped", !saved));
    }

    @PluginMethod
    public void getHomeData(PluginCall call) {
        Context context = getContext();
        SessionStore.Version session = SessionStore.version(context);
        long owner = cachedUserId(context);
        java.util.function.BooleanSupplier allowed = () -> session.hasData() && !LocalOnlyMode.enabled(context) && session.current();
        // The transport checks every chunk. Cache ownership is checked around the read and before publishing.
        HomeReadRequests.Read read = homeReads.new Read(() -> allowed.getAsBoolean() && owner == cachedUserId(context));
        worker.execute(() -> {
            try {
                read.check();
                String cookie = session.loadIfCurrent(context);
                if (cookie.isEmpty()) throw new java.io.InterruptedIOException();
                JSObject result = readHomeData(context, read, cookie, owner, allowed);
                synchronized (qrSessions) {
                    read.check();
                    call.resolve(result);
                }
            } catch (java.io.InterruptedIOException cancelled) {
                call.reject("REQUEST_CANCELLED", "REQUEST_CANCELLED");
            } catch (Exception error) { call.reject(message(error, "首页数据加载失败")); }
        });
    }

    private JSObject readHomeData(Context context, HomeReadRequests.Read read, String cookie, long owner,
                                  java.util.function.BooleanSupplier allowed) throws Exception {
        try {
            LocalOnlyMode.requireOnline(context);
            JSONObject data = read.fetch(MusicConnectivity.netease(context, cookie, allowed), true);
            JSONArray rows = data.optJSONArray("playlists");
            List<JSONObject> snapshots = new ArrayList<>();
            if (rows != null) for (int i = 0; i < rows.length(); i++) {
                JSONObject item = rows.optJSONObject(i);
                if (item != null) snapshots.add(item);
            }
            if (!snapshots.isEmpty()) synchronized (qrSessions) {
                read.check();
                try { PlaylistCache.saveRecommendedPlaylists(context, owner, snapshots); } catch (java.io.IOException ignored) { }
            }
            JSONArray daily = data.optJSONArray("dailyTracks");
            if (daily != null) {
                JSONArray standardized = new JSONArray();
                for (int i = 0; i < daily.length(); i++) {
                    JSONObject item = daily.optJSONObject(i);
                    if (item != null) standardized.put(track(item)); // Covers are resolved once below.
                }
                data.put("dailyTracks", standardized);
            }
            read.check();
            decorateHomeArtwork(context, data);
            return JSObject.fromJSONObject(data);
        } catch (java.io.InterruptedIOException cancelled) {
            throw cancelled;
        } catch (Exception error) {
            read.check();
            List<JSONObject> cached = PlaylistCache.readRecommendedPlaylists(context, owner);
            if (cached.isEmpty()) cached = PlaylistCache.readPlaylists(context, owner);
            if (cached.isEmpty()) throw error;
            JSONArray lists = new JSONArray();
            for (JSONObject item : cached) lists.put(playlist(item, context));
            return new JSObject().put("banners", new JSONArray()).put("playlists", lists)
                    .put("artists", new JSONArray()).put("albums", new JSONArray())
                    .put("charts", new JSONArray()).put("dailyTracks", new JSONArray()).put("cached", true);
        }
    }

    @PluginMethod
    public void searchSuggestions(PluginCall call) {
        String keywords = SearchSuggestions.keywords(call.getString("keywords", ""));
        if (keywords.isEmpty()) { call.resolve(new JSObject().put("suggestions", new JSONArray())); return; }
        Context context = getContext();
        SessionStore.Version session = SessionStore.version(context);
        String key = "suggest:" + session.groupKey() + ":" + keywords;
        libraryReads.submit(call, suggestionWorker, key, group -> {
            boolean guest = !session.hasData() || session.loadIfCurrent(context).isEmpty();
            java.util.function.BooleanSupplier allowed = () -> session.current()
                    && !LocalOnlyMode.manual(context) && MusicConnectivity.available(context)
                    && (guest || !LocalOnlyMode.enabled(context));
            return new JSObject().put("suggestions", new JSONArray(SearchSuggestions.fetch(keywords, allowed)));
        });
    }

    @PluginMethod
    public void search(PluginCall call) {
        String category = call.getString("category", "tracks");
        String keywords = call.getString("keywords", "").trim();
        int page = Math.max(1, call.getInt("page", 1));
        if (keywords.isEmpty()) { call.reject("请输入搜索内容"); return; }
        Context context = getContext();
        SessionStore.Version login = SessionStore.version(context);
        libraryReads.submit(call, readWorker, "search:" + login.groupKey() + ":" + readArguments(call), group -> {
            String cookie = login.loadIfCurrent(context);
            boolean guest = cookie.isEmpty();
            JSONObject result = catalogApi(category, login, cookie).search(category, keywords, page);
            NetworkReadScope.check();
            if (!login.current()) throw new java.io.InterruptedIOException();
            JSONArray items = result.optJSONArray("items");
            JSONArray resolved = new JSONArray();
            if (items != null) for (int i = 0; i < items.length(); i++) {
                NetworkReadScope.check();
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                if ("tracks".equals(category)) resolved.put(catalogTrack(item, context, guest));
                else if ("playlists".equals(category)) resolved.put(playlist(item, context));
                else {
                    String cover = item.optString("picUrl", "");
                    ArtworkCache.enqueue(context, cover);
                    if (!cover.isEmpty()) item.put("picLocalUri", ArtworkCache.resolve(context, cover));
                    resolved.put(item);
                }
            }
            result.put("items", resolved);
            if (!catalogAllowed(context, category, login, guest)) throw new java.io.InterruptedIOException();
            return JSObject.fromJSONObject(result);
        });
    }

    @PluginMethod
    public void getEntityTracks(PluginCall call) {
        String category = call.getString("category", "artists");
        long id = longArg(call, "id", 0L);
        if (!("artists".equals(category) || "albums".equals(category)) || id <= 0) {
            call.reject("歌手或专辑 ID 无效"); return;
        }
        Context context = getContext();
        SessionStore.Version session = SessionStore.version(context);
        String key = "entity:" + session.groupKey() + ":" + category + ":" + id;
        libraryReads.submit(call, readWorker, key, group -> {
            String cookie = session.loadIfCurrent(context);
            boolean guest = cookie.isEmpty();
            JSONArray rows = new JSONArray();
            NeteaseApi.EntityDetail detail = catalogApi(category, session, cookie).entityDetail(category, id);
            for (JSONObject item : detail.tracks()) {
                NetworkReadScope.check();
                rows.put(catalogTrack(item, context, guest));
            }
            NetworkReadScope.check();
            if (!catalogAllowed(context, category, session, guest)) throw new java.io.InterruptedIOException();
            JSObject result = new JSObject().put("tracks", rows);
            if (!detail.picUrl().isEmpty()) result.put("picUrl", detail.picUrl());
            return result;
        });
    }

    @PluginMethod
    public void openMv(PluginCall call) {
        long id = longArg(call, "id", 0L);
        if (id <= 0) { call.reject("MV ID 无效"); return; }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://music.163.com/#/mv?id=" + id));
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception unavailable) { call.reject(message(unavailable, "无法打开 MV 页面")); }
    }

    @PluginMethod
    public void getCachedPlaylists(PluginCall call) {
        worker.execute(() -> {
            Context context = getContext();
            long owner = cachedUserId(context);
            JSONArray rows = new JSONArray();
            // Cached rows already carry resolved artwork. A refresh after deletion must not prefetch the entire library.
            for (JSONObject item : PlaylistCache.readPlaylists(context, owner)) rows.put(playlist(item).put("cacheOwnerId", owner).put("offlineSnapshot", true));
            for (JSONObject item : PluginPlaylistCache.list(context)) rows.put(item);
            call.resolve(new JSObject().put("playlists", rows));
        });
    }

    @PluginMethod
    public void getCachedPlaylistTracks(PluginCall call) {
        worker.execute(() -> {
            try {
                Context context = getContext();
                String key = call.getString("pluginCacheKey", "");
                List<JSONObject> songs = key.isEmpty() ? PlaylistCache.readTracks(context, cachedUserId(context), longArg(call, "playlistId", 0L))
                        : PluginPlaylistCache.tracks(context, key);
                JSONArray rows = new JSONArray();
                for (JSONObject item : songs) rows.put(track(item, context));
                call.resolve(new JSObject().put("tracks", rows));
            } catch (Exception unavailable) { call.reject(message(unavailable, "读取缓存歌单失败")); }
        });
    }

    @PluginMethod
    public void deleteCachedPlaylist(PluginCall call) {
        long id = longArg(call, "playlistId", 0L);
        if (id <= 0) { call.reject("缓存歌单标识无效"); return; }
        worker.execute(() -> {
            try {
                Context context = getContext();
                String key = call.getString("pluginCacheKey", "");
                synchronized (onlineCacheLock) {
                    if (!key.isEmpty()) {
                        PluginPlaylistCache.remove(context, key);
                        libraryTasks.playlistRemoved(key);
                    } else {
                        long owner = cachedUserId(context), supplied = longArg(call, "userId", owner);
                        if (supplied > 0 && supplied != owner) throw new java.io.IOException("缓存账号已变化，请刷新后重试");
                        PlaylistCache.removeCachedPlaylist(context, owner, id);
                        libraryTasks.playlistRemoved(owner + ":" + id);
                    }
                }
                call.resolve(new JSObject().put("removed", true));
            } catch (Exception error) { call.reject(message(error, "删除缓存歌单失败")); }
        });
    }

    @PluginMethod
    public void cachePlaylist(PluginCall call) {
        long playlistId = longArg(call, "playlistId", 0L);
        if (playlistId <= 0) { call.reject("歌单 ID 无效"); return; }
        Context context = getContext();
        SessionStore.Version login = SessionStore.version(context);
        long userId = cachedUserId(context);
        if (!login.hasData() || userId <= 0) { call.reject("请先登录网易云"); return; }
        final long epoch;
        synchronized (onlineCacheLock) { epoch = onlineCacheEpoch; }
        libraryTasks.execute("cachePlaylists", call, () -> {
            synchronized (onlineCacheLock) { requireBatchOwner(login, epoch); }
            String key = userId + ":" + playlistId;
            LibraryTaskRunner.requirePlaylist(key);
            NeteaseApi api = playlistCacheApi(context, login, epoch);
            JSONObject metadata = api.playlistDetail(playlistId);
            List<JSONObject> values = api.tracks(metadata, (items, total) -> {
                synchronized (onlineCacheLock) { requireBatchOwner(login, epoch); }
                LibraryTaskRunner.requirePlaylist(key);
            });
            synchronized (onlineCacheLock) {
                requireBatchOwner(login, epoch);
                LibraryTaskRunner.requirePlaylist(key);
                PlaylistCache.saveTracks(context, userId, playlistId, values, metadata, true);
                ArtworkCache.enqueueManual(context, metadata.optString("coverImgUrl", metadata.optString("picUrl", "")));
                for (JSONObject song : values) {
                    if (!ArtworkCache.hasRoomForManual(context)) break;
                    ArtworkCache.enqueueManual(context, ArtworkSource.coverUrl(song));
                }
            }
            call.resolve(new JSObject().put("count", values.size()));
        });
    }

    @PluginMethod
    public void cachePluginPlaylist(PluginCall call) {
        String id = call.getString("pluginId", ""), scope = call.getString("accountScope", "");
        JSONObject playlist = call.getObject("playlist");
        if (playlist == null || !scope.matches("[a-f0-9]{64}")) { call.reject("插件歌单或账号无效"); return; }
        final long epoch;
        synchronized (onlineCacheLock) { epoch = onlineCacheEpoch; }
        libraryTasks.execute("cachePlaylists", call, () -> {
            Context context = getContext();
            requirePluginCacheOwner(context, id, scope);
            String key = PluginPlaylistCache.key(id, scope, String.valueOf(playlist.get("id")));
            PluginPlaylistReader.Loaded loaded = PluginPlaylistReader.read(playlist, (method, params) -> {
                requirePluginCacheOwner(context, id, scope);
                LibraryTaskRunner.requirePlaylist(key);
                return AndroidPluginManager.callScoped(context, id, method, params, scope);
            }, LibraryTaskRunner::progress);
            HashMap<String, String> scopes = new HashMap<>(); scopes.put(id, scope);
            HashMap<String, Long> coverRevisions = new HashMap<>();
            List<JSONObject> tracks = new ArrayList<>(loaded.tracks().size());
            for (JSONObject row : loaded.tracks()) {
                LibraryTaskRunner.checkCancelled();
                String source = row.optString("pluginId").isEmpty() ? id : row.optString("pluginId");
                String trackScope = scopes.get(source);
                if (trackScope == null) {
                    AndroidPluginManager.requireEnabled(context, source);
                    trackScope = AndroidPluginManager.accountScope(context, source);
                    scopes.put(source, trackScope);
                }
                JSONObject adapted = PluginTrackAdapter.displayTrack(source, row, trackScope);
                String image = row.optString("picUrl");
                if (!image.isEmpty()) {
                    long revision = coverRevisions.computeIfAbsent(source, ownerId -> AndroidPluginManager.artworkRevision(context, ownerId));
                    adapted.put("coverFingerprint", ArtworkCache.ownedFingerprint(PluginArtwork.cacheKey(source, image, revision)));
                }
                tracks.add(adapted);
            }
            synchronized (onlineCacheLock) {
                if (epoch != onlineCacheEpoch) throw new java.io.IOException("缓存已变化，请重新保存歌单");
                LibraryTaskRunner.requirePlaylist(key);
                LibraryTaskRunner.requirePlaylist(PluginPlaylistCache.key(id, scope, String.valueOf(loaded.detail().get("id"))));
                for (Map.Entry<String, String> entry : scopes.entrySet()) requirePluginCacheOwner(context, entry.getKey(), entry.getValue());
                LibraryTaskRunner.beginCommit();
                JSONObject detail = loaded.detail().put("trackCount", tracks.size());
                String cover = detail.optString("picUrl");
                long revision = AndroidPluginManager.artworkRevision(context, id);
                if (!cover.isEmpty()) detail.put("coverFingerprint", ArtworkCache.ownedFingerprint(PluginArtwork.cacheKey(id, cover, revision)));
                PluginPlaylistCache.save(context, id, scope, detail, tracks);
                PluginArtwork.enqueuePlaylistCover(context, id, scope, cover, detail.optJSONObject("sourceContext"), revision);
            }
            call.resolve(new JSObject().put("count", tracks.size()));
        });
    }

    private static void requirePluginCacheOwner(Context context, String id, String scope) throws Exception {
        LibraryTaskRunner.checkCancelled();
        if (!AndroidPluginManager.networkAllowed(context)) throw new java.io.IOException("请联网后保存插件歌单");
        AndroidPluginManager.requireEnabled(context, id);
        if (!scope.equals(AndroidPluginManager.accountScope(context, id))) throw new java.io.IOException("插件账号已变化，请重新打开音乐库");
    }

    private NeteaseApi playlistCacheApi(Context context, SessionStore.Version login, long epoch) throws java.io.IOException {
        String cookie = login.loadIfCurrent(context);
        if (cookie.isEmpty()) throw new java.io.IOException("请先登录网易云");
        return MusicConnectivity.netease(context, cookie, () -> epoch == onlineCacheEpoch
                && !LibraryTaskRunner.isCancelled() && !LocalOnlyMode.enabled(context) && login.current());
    }

    @PluginMethod
    public void cacheAllPlaylists(PluginCall call) {
        Context context = getContext();
        SessionStore.Version login = SessionStore.version(context);
        long epoch = onlineCacheEpoch;
        libraryTasks.execute("cachePlaylists",call,() -> {
            synchronized (onlineCacheLock) { requireBatchOwner(login, epoch); }
            NeteaseApi api = playlistCacheApi(context, login, epoch);
            long userId=cachedUserId(context);List<JSONObject> lists=api.playlists(userId);
            synchronized(onlineCacheLock) { requireBatchOwner(login,epoch);PlaylistCache.savePlaylists(context,userId,lists); }
            int done=0,cachedPlaylists=0,cachedTracks=0,failedPlaylists=0;
            LibraryTaskRunner.progress(0,lists.size());
            for(JSONObject playlist:lists) {
                synchronized(onlineCacheLock) { requireBatchOwner(login,epoch); }
                long id=playlist.optLong("id");
                try {
                    if(id<=0) throw new java.io.IOException("歌单标识无效");
                    String key = userId + ":" + id;
                    LibraryTaskRunner.requirePlaylist(key);
                    List<JSONObject> songs=api.tracks(id);
                    synchronized(onlineCacheLock) {
                        requireBatchOwner(login,epoch);
                        LibraryTaskRunner.requirePlaylist(key);
                        PlaylistCache.saveTracks(context,userId,id,songs,playlist,true);
                        ArtworkCache.enqueueManual(context, playlist.optString("coverImgUrl", playlist.optString("picUrl", "")));
                        for(JSONObject song:songs) { LibraryTaskRunner.checkCancelled();if (!ArtworkCache.hasRoomForManual(context)) break;ArtworkCache.enqueueManual(context,ArtworkSource.coverUrl(song)); }
                    }
                    cachedPlaylists++;cachedTracks+=songs.size();
                } catch(Exception failure) {
                    synchronized(onlineCacheLock) { requireBatchOwner(login,epoch); }
                    failedPlaylists++;
                }
                LibraryTaskRunner.progress(++done,lists.size());
            }
            LibraryTaskRunner.checkCancelled();int pendingCovers=ArtworkCache.awaitPending(30000L);
            synchronized(onlineCacheLock) { requireBatchOwner(login,epoch); }
            call.resolve(new JSObject().put("cachedPlaylists",cachedPlaylists).put("cachedTracks",cachedTracks)
                    .put("failedPlaylists",failedPlaylists).put("pendingCovers",pendingCovers));
        });
    }

    private JSObject sleepTimerSnapshot() {
        try{return new JSObject(AndroidPlaybackService.sleepTimerSnapshot(getContext()).toString());}
        catch(JSONException invalid){throw new IllegalStateException(invalid);}
    }

    @PluginMethod
    public void getSleepTimer(PluginCall call) {
        getActivity().runOnUiThread(()->call.resolve(sleepTimerSnapshot()));
    }

    @PluginMethod
    public void setSleepTimer(PluginCall call) {
        getActivity().runOnUiThread(()->{
            try {
                AndroidPlaybackService.setSleepTimer(getContext(),call.getString("mode","duration"),longArg(call,"durationMs",0L),call.getInt("trackCount",1),call.getInt("fadeSeconds",0),call.getString("afterDeadline","pause"));
                call.resolve(sleepTimerSnapshot());
            }catch(Exception error){call.reject(message(error,"睡眠定时设置失败"));}
        });
    }

    @PluginMethod
    public void clearSleepTimer(PluginCall call) {
        getActivity().runOnUiThread(()->{
            AndroidPlaybackService.clearSleepTimer(getContext());
            call.resolve(sleepTimerSnapshot());
        });
    }

    @PluginMethod public void getAbLoop(PluginCall call){
        getActivity().runOnUiThread(()->{
            try{call.resolve(new JSObject(AndroidPlaybackService.abLoopSnapshot().toString()));}
            catch(Exception error){call.reject(message(error,"读取 A/B 循环失败"));}
        });
    }

    @PluginMethod public void setAbLoop(PluginCall call){
        getActivity().runOnUiThread(()->{
            try{
                if(call.getData().has("enabled")&&!(call.getData().opt("enabled") instanceof Boolean))throw new IllegalArgumentException("A/B 循环开关无效");
                JSONObject state=AndroidPlaybackService.setAbLoop(call.getString("expectedTrackKey",""),call.getString("action","set"),abPoint(call,"startMs"),abPoint(call,"endMs"),call.getData().has("enabled")?call.getBoolean("enabled",false):null);
                call.resolve(new JSObject(state.toString()));
            }catch(Exception error){call.reject(message(error,"设置 A/B 循环失败"));}
        });
    }

    private static Long abPoint(PluginCall call,String key){
        if(!call.getData().has(key))return null;
        Object value=call.getData().opt(key);
        if(!(value instanceof Number))throw new IllegalArgumentException("A/B 标记位置无效");
        double number=((Number)value).doubleValue();
        if(!Double.isFinite(number)||number!=Math.rint(number)||number< -1||number>Integer.MAX_VALUE)throw new IllegalArgumentException("A/B 标记位置无效");
        return (long)number;
    }

    @PluginMethod
    public void getSourceSettings(PluginCall call) {
        call.resolve(new JSObject().put("autoMatch", SourceSettings.autoMatch(getContext())));
    }

    @PluginMethod
    public void updateSourceSettings(PluginCall call) {
        SourceSettings.autoMatch(getContext(), call.getBoolean("autoMatch", true));
        AndroidPlaybackService.invalidatePrefetchForPolicyChange();
        getSourceSettings(call);
    }

    @PluginMethod public void localAudioChoice(PluginCall call) {
        pluginWorker.execute(() -> {
            try {
                JSONObject origin = call.getObject("track");
                String target = LocalAudioChoice.origin(getContext(), origin);
                if (call.getData().has("localKey")) {
                    String localKey = call.getString("localKey");
                    if (!target.equals(call.getString("target", ""))) throw new java.io.IOException("歌曲或账号已变化");
                    LocalAudioChoice.set(getContext(), origin, target, localKey);
                    AndroidPlaybackService.invalidatePrefetchForPolicyChange();
                }
                call.resolve(new JSObject().put("target", target).put("localKey", LocalAudioChoice.get(getContext(), target)));
            } catch (Exception failure) { call.reject(message(failure, "本机歌曲不可用")); }
        });
    }

    @PluginMethod public void getTrackSourceMatches(PluginCall call) {
        pluginWorker.execute(() -> {
            try {
                long trackId = sourceTrackId(call);
                JSONObject result = PlaybackSourceResolver.matchCandidates(getContext(), trackId)
                        .put("override", TrackSourceOverrides.get(getContext(), trackId));
                call.resolve(new JSObject(result.toString()));
            } catch (Exception failure) { call.reject(message(failure, "读取单曲音源候选失败")); }
        });
    }

    @PluginMethod public void setTrackSourceOverride(PluginCall call) {
        try {
            long trackId = sourceTrackId(call);
            String source = call.getString("source", "");
            call.resolve(new JSObject(TrackSourceOverrides.set(getContext(), trackId, source).toString()));
        } catch (Exception failure) { call.reject(message(failure, "保存单曲音源选择失败")); }
    }

    @PluginMethod
    public void getVolumeSettings(PluginCall call) {
        JSONObject song = call.getObject("track");
        if (song == null) song = currentTrack(getContext());
        String playlistKey = call.getString("playlistKey", "");
        int playlistPercent = playlistKey.isEmpty() ? PlaybackVolume.playlistPercent(getContext(), song)
                : PlaybackVolume.playlistPercent(getContext(), playlistKey);
        call.resolve(new JSObject().put("trackPercent", PlaybackVolume.trackPercent(getContext(), song))
                .put("playlistPercent", playlistPercent));
    }

    @PluginMethod
    public void setTrackVolume(PluginCall call) {
        JSONObject song = call.getObject("track");
        if (song == null) song = currentTrack(getContext());
        int percent = (int) longArg(call, "percent", -1L);
        try {
            PlaybackVolume.setTrackPercent(getContext(), song, percent);
            getVolumeSettings(call);
        } catch (Exception invalid) { call.reject(message(invalid, "单曲音量设置失败")); }
    }

    @PluginMethod
    public void setPlaylistVolume(PluginCall call) {
        String key = call.getString("playlistKey", "");
        int percent = (int) longArg(call, "percent", -1L);
        try {
            PlaybackVolume.setPlaylistPercent(getContext(), key, percent);
            getVolumeSettings(call);
        } catch (Exception invalid) { call.reject(message(invalid, "歌单音量设置失败")); }
    }

    @PluginMethod
    public void play(PluginCall call) {
        JSObject track = call.getObject("track");
        if (track == null || track.optLong("id") <= 0) { call.reject("歌曲信息无效"); return; }
        final long epoch;
        final long routeEpoch = AndroidPlaybackService.routeEpoch();
        final SessionStore.Version login = SessionStore.version(getContext());
        synchronized(playbackCommandLock) { epoch=++playbackCommandEpoch; }
        playbackWorker.execute(() -> {
            try {
                JSONArray songs = call.getArray("queue");
                if (songs == null || songs.length() == 0) songs = new JSONArray().put(track);
                int index = (int) longArg(call, "index", 0L);
                index = Math.max(0, Math.min(index, songs.length() - 1));
                if (songs.optJSONObject(index) == null || songs.optJSONObject(index).optLong("id") != track.optLong("id")) {
                    throw new IllegalArgumentException("播放队列与所选歌曲不一致");
                }
                synchronized(playbackCommandLock) {
                    if (epoch != playbackCommandEpoch || !login.current()) throw new java.io.IOException("播放请求已被取消或账号已变化");
                    PlaybackQueue.Snapshot queue = PlaybackQueue.replace(getContext(), songs, index);
                    ContextCompat.startForegroundService(getContext(), new Intent(getContext(), AndroidPlaybackService.class)
                            .setAction(AndroidPlaybackService.ACTION_QUEUE).putExtra("queueToken", queue.token)
                            .putExtra("resumePosition", (int) Math.min(Integer.MAX_VALUE, Math.max(-1L, longArg(call, "position", -1L))))
                            .putExtra(AndroidPlaybackService.ROUTE_EPOCH, routeEpoch));
                }
                call.resolve();
            } catch (Exception error) { call.reject(message(error, "启动播放失败")); }
        });
    }

    @PluginMethod
    public void getPlaybackQueue(PluginCall call) {
        playbackWorker.execute(() -> {
            try { call.resolve(playbackQueue(PlaybackQueue.load(getContext()), !Boolean.FALSE.equals(call.getBoolean("resolveArtwork", true)))); }
            catch (Exception error) { call.reject(message(error, "读取播放队列失败")); }
        });
    }

    @PluginMethod public void listMusicPlugins(PluginCall call) {
        pluginWorker.execute(() -> {
            try { call.resolve(JSObject.fromJSONObject(AndroidPluginManager.list(getContext()))); }
            catch (Exception failure) { call.reject(message(failure, "读取插件失败")); }
        });
    }

    @PluginMethod public void manageMusicPlugin(PluginCall call) {
        pluginWorker.execute(() -> {
            try {
                JSONObject result = PluginSourceActions.manage(getContext(), call.getData());
                if (result==null) result = AndroidPluginManager.manage(getContext(), call.getData());
                String action=call.getString("action", "");
                if ("disable".equals(action) || "remove".equals(action) || "reset".equals(action) || "configure".equals(action))
                    AndroidPlaybackService.invalidatePluginSource(call.getString("pluginId", call.getString("id", "")));
                call.resolve(JSObject.fromJSONObject(result));
            }
            catch (Exception failure) { call.reject(message(failure, "修改插件失败")); }
        });
    }

    private static final java.util.Set<String> LIBRARY_PLUGIN_READS = java.util.Set.of(
            "systemPing", "getAccount", "userPlaylist", "getPlaylistDetail", "getPlaylistTracks", "getTrackDetail",
            "search", "albumDetail", "artistDetail", "mvDetail", "getRecommendPlaylist", "getRecommendTracks",
            "getAllTracks", "likelist", "userLikedArtists", "userLikedMVs", "cloudDisk", "userRecord",
            "rankList", "topSong", "topArtists", "topAlbums", "newAlbums", "getBanner", "artistsList", "personalFM", "intelligencePlaylist",
            "catlist", "getTrackCatlist", "getAlbumCatlist", "getArtistCatlist", "getCategoryPlaylist", "artistAlbums", "artistMVs", "simiArtists", "rankTop");

    @PluginMethod public void callMusicPlugin(PluginCall call) {
        String method = call.getString("method", ""), id = call.getString("pluginId", "");
        if (LIBRARY_PLUGIN_READS.contains(method)) {
            try {
                String scope = AndroidPluginManager.accountScope(getContext(), id);
                libraryReads.submit(call, pluginWorker, "plugin:" + id + ":" + scope + ":" + readArguments(call),
                        group -> readPluginCall(call, scope));
            } catch (Exception failure) { call.reject(message(failure, "插件调用失败"), "PLUGIN_ERROR"); }
            return;
        }
        pluginWorker.execute(() -> {
            try { call.resolve(readPluginCall(call, null)); }
            catch (Exception failure) { call.reject(message(failure, "插件调用失败"), failure instanceof AndroidPluginManager.PluginFailure
                    ? ((AndroidPluginManager.PluginFailure) failure).code : "PLUGIN_ERROR"); }
        });
    }

    private JSObject readPluginCall(PluginCall call, String expectedOwner) throws Exception {
        String id = call.getString("pluginId", "");
        JSONObject selected = AndroidPluginManager.requireEnabled(getContext(), id);
        String accountBefore = AndroidPluginManager.accountScope(getContext(), id);
        if (expectedOwner != null && !expectedOwner.equals(accountBefore))
            throw new AndroidPluginManager.PluginFailure("PLUGIN_ACCOUNT_CHANGED", "Plugin account changed");
        if ("local".equals(selected.optString("type"))) AndroidPluginManager.syncLocalLibrary(getContext(), PluginLocalLibrary.tracks(getContext(), id));
        String method = call.getString("method", "");
        String scope = call.getString("accountScope", accountBefore);
        JSObject paramsForCall = call.getObject("params", new JSObject());
        PlaybackQueue.Snapshot browsingQueue = "bilibili".equals(id) && "getPlaylistTracks".equals(method)
                ? PlaybackQueue.load(getContext()) : null;
        BilibiliQueuePage page = browsingQueue == null ? null : browsingQueue.continuation;
        Object result = page != null && scope.equals(accountBefore) && page.matches(scope, paramsForCall)
                ? page.read(() -> AndroidPluginManager.callScoped(getContext(), id, method, page.params(), scope))
                : AndroidPluginManager.invoke(getContext(), id, method, paramsForCall, scope);
        if (!accountBefore.equals(AndroidPluginManager.accountScope(getContext(), id))) AndroidPlaybackService.invalidatePluginSource(id);
        JSONObject response = result instanceof JSONObject ? (JSONObject) result : new JSONObject().put("result", result);
        if (page != null && page.matches(accountBefore, paramsForCall) && response.optInt("code") == 200)
            AndroidPlaybackService.acceptFavoritePage(browsingQueue.token, page, new JSONObject(response.toString()));
        PluginPlaylistCovers.decorateResult(getContext(), id, accountBefore, call.getString("method", ""), call.getObject("params", new JSObject()), response);
        if (response.optInt("code") == 200 && "deletePlaylist".equals(call.getString("method"))) {
            JSONObject params = call.getObject("params", new JSObject());
            String playlistId = params.optString("id");
            if (!playlistId.isEmpty()) try { PluginPlaylistCovers.set(getContext(), id, accountBefore, playlistId, ""); }
            catch (Exception failure) {
                // The remote delete has committed; do not invite the caller to replay it.
                response.put("coverCleanupFailed", true);
                android.util.Log.w("VutronPlaylistCovers", "Remote playlist deleted; local cover cleanup failed");
            }
        }
        return JSObject.fromJSONObject(response);
    }

    @PluginMethod public void pickPlaylistCover(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "playlistCoverPicked");
    }

    @ActivityCallback private void playlistCoverPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject().put("cancelled", true)); return;
        }
        Uri uri = result.getData().getData();
        worker.execute(() -> {
            try { call.resolve(new JSObject().put("dataUri", PlaylistCoverImage.pick(getContext(), uri))); }
            catch (Exception failure) {
                String code = String.valueOf(failure.getMessage());
                if (!code.startsWith("COVER_")) code = "COVER_INVALID_IMAGE";
                call.reject(code, code);
            }
        });
    }

    @PluginMethod public void setMusicPluginPlaylistCover(PluginCall call) {
        pluginWorker.execute(() -> {
            try {
                String id = call.getString("pluginId", ""), scope = call.getString("accountScope", ""), playlist = call.getString("playlistId", "");
                AndroidPluginManager.requireEnabled(getContext(), id);
                if (!scope.equals(AndroidPluginManager.accountScope(getContext(), id)))
                    throw new AndroidPluginManager.PluginFailure("PLUGIN_ACCOUNT_CHANGED", "Plugin account changed");
                String cover = PlaylistCoverImage.validate(call.getString("cover", ""));
                boolean changed = PluginPlaylistCovers.set(getContext(), id, scope, playlist, cover);
                JSObject result = new JSObject().put("changed", changed).put("pluginId", id).put("accountScope", scope)
                        .put("playlistId", playlist).put("cover", cover).put("customCover", !cover.isEmpty());
                if (changed) notifyListeners("playlistCoversChanged", result);
                call.resolve(result);
            } catch (Exception failure) {
                String code = failure instanceof AndroidPluginManager.PluginFailure ? ((AndroidPluginManager.PluginFailure) failure).code
                        : String.valueOf(failure.getMessage()).startsWith("COVER_") ? failure.getMessage() : "COVER_WRITE_FAILED";
                call.reject(code, code);
            }
        });
    }

    @PluginMethod public void renderMusicPluginQr(PluginCall call) {
        pluginWorker.execute(() -> {
            try {
                String url = call.getString("url", "");
                if (url.isEmpty() || url.length()>8192) throw new java.io.IOException("二维码地址无效");
                call.resolve(new JSObject().put("imageData", qrPngData(url)));
            } catch (Exception failure) { call.reject(message(failure, "生成二维码失败")); }
        });
    }

    @PluginMethod public void resolveMusicPluginArtwork(PluginCall call) {
        String id = call.getString("pluginId", ""), scope = call.getString("accountScope", "");
        try {
            if (!scope.isEmpty() && !scope.equals(AndroidPluginManager.accountScope(getContext(), id)))
                throw new java.io.IOException("PLUGIN_ACCOUNT_CHANGED");
            PluginArtwork.request(getContext(), id, call.getString("uri", ""), call.getObject("sourceContext",new JSObject()),call.getInt("size",512),new ArtworkCache.Result() {
                @Override public void success(String uri) {
                    try {
                        if (!scope.isEmpty() && !scope.equals(AndroidPluginManager.accountScope(getContext(), id))) throw new java.io.IOException("PLUGIN_ACCOUNT_CHANGED");
                        call.resolve(new JSObject().put("uri", uri));
                    } catch (Exception failure) { call.reject("PLUGIN_ACCOUNT_CHANGED", "PLUGIN_ACCOUNT_CHANGED"); }
                }
                @Override public void failure(Exception error) { call.reject(message(error, "读取插件封面失败")); }
            });
        } catch (Exception failure) { call.reject("PLUGIN_ACCOUNT_CHANGED", "PLUGIN_ACCOUNT_CHANGED"); }
    }

    @PluginMethod public void resolveMusicPluginMedia(PluginCall call) {
        pluginWorker.execute(() -> {
            try { call.resolve(new JSObject().put("uri", PluginMedia.location(getContext(), call.getString("pluginId", ""), call.getString("uri", ""), false).getString("url"))); }
            catch (Exception failure) { call.reject(message(failure, "读取插件视频失败")); }
        });
    }

    @PluginMethod public void importMusicPlugin(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
        startActivityForResult(call, intent, "musicPluginPicked");
    }

    @ActivityCallback private void musicPluginPicked(PluginCall call, ActivityResult result) {
        if (result == null || result.getResultCode()!=Activity.RESULT_OK || result.getData()==null || result.getData().getData()==null) {
            call.resolve(new JSObject().put("cancelled", true)); return;
        }
        Uri uri = result.getData().getData();
        pluginWorker.execute(() -> {
            try (java.io.InputStream input = getContext().getContentResolver().openInputStream(uri); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                if (input == null) throw new java.io.IOException("无法读取插件文件");
                String name = "plugin.js";
                try (android.database.Cursor cursor = getContext().getContentResolver().query(uri, new String[]{android.provider.OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                    if (cursor != null && cursor.moveToFirst()) name = cursor.getString(0);
                }
                if (name == null || !name.toLowerCase(Locale.ROOT).endsWith(".js")) throw new java.io.IOException("请选择原版格式的 .js 插件");
                byte[] buffer = new byte[8192]; int count;
                while ((count=input.read(buffer))!=-1) { if (output.size()+count>1024*1024) throw new java.io.IOException("插件文件不能超过 1 MiB"); output.write(buffer,0,count); }
                JSONObject request = new JSONObject().put("action","import").put("name",name).put("source",output.toString(java.nio.charset.StandardCharsets.UTF_8.name()));
                call.resolve(JSObject.fromJSONObject(AndroidPluginManager.manage(getContext(), request)));
            } catch (Exception failure) { call.reject(message(failure, "导入插件失败")); }
        });
    }

    @PluginMethod public void playMusicPlugin(PluginCall call) {
        final long epoch;
        final long route = AndroidPlaybackService.routeEpoch();
        synchronized (playbackCommandLock) { epoch = ++playbackCommandEpoch; }
        playbackWorker.execute(() -> {
            try {
                String id = call.getString("pluginId", "");
                JSONObject raw = call.getObject("track");
                if (raw == null) throw new java.io.IOException("缺少插件歌曲");
                JSONArray supplied = call.getArray("queue"), queue = new JSONArray();
                if (supplied == null || supplied.length()==0) supplied = new JSONArray().put(raw);
                int index = -1;
                Map<String,String> accountScopes = new HashMap<>();
                String playlistAccountScope = AndroidPluginManager.accountScope(getContext(), id);
                if (!call.getString("accountScope",playlistAccountScope).equals(playlistAccountScope)) throw new java.io.IOException("插件账号已变化，请重新打开音乐库");
                accountScopes.put(id, playlistAccountScope);
                String selectedSource = raw.optString("pluginId", id).isEmpty() ? id : raw.optString("pluginId", id);
                for (int i=0;i<supplied.length();i++) {
                    JSONObject candidate = supplied.getJSONObject(i);
                    String source = candidate.optString("pluginId", id); if (source.isEmpty()) source=id;
                    String accountScope = accountScopes.get(source);
                    if (accountScope==null) { accountScope=AndroidPluginManager.accountScope(getContext(),source); accountScopes.put(source,accountScope); }
                    JSONObject normalized = PluginTrackAdapter.track(source, candidate, accountScope);
                    String playlistKey = call.getString("playlistKey", "");
                    if (!playlistKey.isEmpty()) normalized.put("playlistVolumeKey",PluginTrackAdapter.playlistKey(id,playlistAccountScope,playlistKey))
                            .put("playlistVolumeName",call.getString("playlistName",id)).put("playlistOrderKey",playlistKey)
                            .put("playlistOrderScope",PluginTrackAdapter.playlistScope(id,playlistAccountScope));
                    if (call.getObject("playlistSourceContext")!=null) normalized.put("pluginPlaylistContext",call.getObject("playlistSourceContext")).put("pluginPlaylistOwner",id);
                    if ("personalFM".equals(call.getString("sourceMethod",""))) normalized.put("pluginSourceMethod","personalFM");
                    queue.put(normalized);
                    if (index<0 && source.equals(selectedSource) && String.valueOf(candidate.get("id")).equals(String.valueOf(raw.get("id")))) index=i;
                }
                if (index<0) throw new java.io.IOException("插件歌曲不在播放队列中");
                for (Map.Entry<String,String> account : accountScopes.entrySet())
                    if (!account.getValue().equals(AndroidPluginManager.accountScope(getContext(),account.getKey()))) throw new java.io.IOException("插件账号变化，旧播放请求已取消");
                PlaybackQueue.Snapshot saved;
                synchronized (playbackCommandLock) {
                    if (epoch != playbackCommandEpoch) throw new java.io.IOException("播放请求已被后续操作取消");
                    BilibiliQueuePage page = "bilibili".equals(id) ? BilibiliQueuePage.start(playlistAccountScope,
                            call.getString("playlistKey", ""), call.getString("playlistName", id), call.getObject("favoriteCursor")) : null;
                    saved = PlaybackQueue.create(queue, index).withContinuation(page);
                    PlaybackQueue.persist(getContext(), saved);
                    ContextCompat.startForegroundService(getContext(), new Intent(getContext(), AndroidPlaybackService.class)
                            .setAction(AndroidPlaybackService.ACTION_QUEUE).putExtra("queueToken", saved.token)
                            .putExtra("resumePosition", (int)Math.min(Integer.MAX_VALUE, Math.max(-1L, longArg(call,"position",-1))))
                            .putExtra(AndroidPlaybackService.ROUTE_EPOCH, route));
                }
                call.resolve(new JSObject().put("track", track(queue.getJSONObject(index), getContext())));
            } catch (Exception failure) { call.reject(message(failure, "插件播放失败")); }
        });
    }

    @PluginMethod public void queueMusicPlugin(PluginCall call) {
        try {
            String id=call.getString("pluginId", "");
            String ownerScope=AndroidPluginManager.accountScope(getContext(),id);
            if (!call.getString("accountScope",ownerScope).equals(ownerScope)) throw new java.io.IOException("插件账号已变化，请重新打开音乐库");
            JSONObject raw = call.getObject("track"); JSONArray many = call.getArray("tracks");
            if (raw == null && (many == null || many.length() == 0)) throw new java.io.IOException("缺少插件歌曲");
            JSONArray values = many == null ? new JSONArray().put(raw) : many, converted = new JSONArray();
            for (int i = 0; i < values.length(); i++) {
                JSONObject row = values.getJSONObject(i); String source = row.optString("pluginId", id); if (source.isEmpty()) source = id;
                converted.put(PluginTrackAdapter.track(source, row, AndroidPluginManager.accountScope(getContext(), source)));
            }
            String action = call.getString("action", "");
            if (!("next".equals(action) || "append".equals(action))) throw new java.io.IOException("队列操作无效");
            editPlaybackQueue(call, "next".equals(action) ? "addMany" : "appendMany", new JSONObject().put("tracks", converted));
        } catch (Exception failure) { call.reject(message(failure, "插件歌曲加入队列失败")); }
    }

    @PluginMethod
    public void getMusicPluginPlaylistProgress(PluginCall call) {
        pluginWorker.execute(() -> {
            try {
                String id=call.getString("pluginId",""),account=AndroidPluginManager.accountScope(getContext(),id);
                if (!call.getString("accountScope",account).equals(account)) throw new java.io.IOException("插件账号已变化");
                JSONObject saved=PlaylistProgress.read(getContext(),PluginTrackAdapter.playlistScope(id,account),
                        PluginTrackAdapter.playlistKey(id,account,call.getString("playlistKey","")));
                boolean available=!saved.optString("pluginTrackId").isEmpty();
                call.resolve(new JSObject().put("available",available).put("trackId",saved.optString("pluginTrackId"))
                        .put("sourcePluginId",saved.optString("pluginId")).put("position",saved.optLong("position")));
            } catch (Exception failure) { call.reject(message(failure,"读取插件歌单进度失败")); }
        });
    }

    @PluginMethod
    public void getPlaylistProgress(PluginCall call) {
        playbackWorker.execute(() -> {
            try { call.resolve(JSObject.fromJSONObject(PlaylistProgress.read(getContext(), call.getString("scope", ""), call.getString("playlistKey", "")))); }
            catch (Exception failure) { call.reject(message(failure, "读取歌单进度失败")); }
        });
    }

    @PluginMethod
    public void addToPlayNext(PluginCall call) {
        JSArray many = call.getArray("tracks");
        if (many != null) { if (many.length() == 0) { call.reject("歌曲列表为空"); return; } editPlaybackQueue(call, "addMany", new JSObject().put("tracks", many)); return; }
        JSObject value = call.getObject("track");
        if (value == null || value.optLong("id") <= 0) { call.reject("歌曲信息无效"); return; }
        editPlaybackQueue(call, "add", value);
    }

    @PluginMethod
    public void appendToPlaybackQueue(PluginCall call) {
        JSArray many = call.getArray("tracks");
        if (many != null) { if (many.length() == 0) { call.reject("歌曲列表为空"); return; } editPlaybackQueue(call, "appendMany", new JSObject().put("tracks", many)); return; }
        JSObject value = call.getObject("track");
        if (value == null || value.optLong("id") <= 0) { call.reject("歌曲信息无效"); return; }
        editPlaybackQueue(call, "append", value);
    }

    @PluginMethod
    public void playQueueIndex(PluginCall call) { editPlaybackQueue(call, "select", null); }

    @PluginMethod
    public void removeQueueTrack(PluginCall call) { editPlaybackQueue(call, "remove", null); }

    @PluginMethod
    public void clearPlayNext(PluginCall call) { editPlaybackQueue(call, "clearNext", null); }

    @PluginMethod public void undoPlaybackQueue(PluginCall call) { editPlaybackQueue(call, "undo", new JSObject().put("undoToken", call.getString("undoToken", ""))); }

    @PluginMethod
    public void reorderLocalPlaybackQueue(PluginCall call) {
        String collectionId = call.getString("collectionId", "");
        if (!(collectionId.startsWith("bundle:") || collectionId.startsWith("folder:") || collectionId.startsWith("restored:") || collectionId.equals("local:folder"))) {
            call.reject("仅支持本地歌单排序"); return;
        }
        AndroidPlaybackService.reorderLocalQueue(getContext(), collectionId, call.getArray("keys", new JSArray()), new AndroidPlaybackService.QueueResult() {
            @Override public void success(PlaybackQueue.Snapshot updated) { worker.execute(() -> call.resolve(playbackQueue(updated))); }
            @Override public void failure(Exception error) { call.reject(message(error, "播放队列排序失败")); }
        });
    }

    private void editPlaybackQueue(PluginCall call, String operation, JSONObject value) {
        int index = (int) longArg(call, "index", -1L);
        AndroidPlaybackService.editQueue(getContext(), operation, index, call.getBoolean("upNext", false), value,
                new AndroidPlaybackService.QueueResult() {
                    @Override public void success(PlaybackQueue.Snapshot updated) { worker.execute(() -> call.resolve(playbackQueue(updated))); }
                    @Override public void failure(Exception error) { call.reject(message(error, "修改播放队列失败")); }
                });
    }

    private JSObject playbackQueue(PlaybackQueue.Snapshot value) {
        return playbackQueue(value, true);
    }

    private JSObject playbackQueue(PlaybackQueue.Snapshot value, boolean resolveArtwork) {
        Context artwork = resolveArtwork ? getContext() : null;
        return new JSObject().put("tracks", value == null ? new JSONArray() : libraryTracks(value.songs, artwork))
                .put("queueToken", value == null ? "" : value.token)
                .put("index", value == null ? -1 : value.index)
                .put("upNext", value == null ? new JSONArray() : libraryTracks(value.upNext, artwork))
                .put("mode", AndroidPlaybackService.getMode(getContext())).put("undoToken", PlaybackQueueUndo.token(value));
    }

    @PluginMethod
    public void next(PluginCall call) {
        ContextCompat.startForegroundService(getContext(), new Intent(getContext(), AndroidPlaybackService.class)
                .setAction(AndroidPlaybackService.ACTION_NEXT));
        call.resolve();
    }

    @PluginMethod
    public void previous(PluginCall call) {
        ContextCompat.startForegroundService(getContext(), new Intent(getContext(), AndroidPlaybackService.class)
                .setAction(AndroidPlaybackService.ACTION_PREVIOUS));
        call.resolve();
    }

    @PluginMethod
    public void seek(PluginCall call) {
        int position = Math.max(0, call.getInt("position", 0));
        AndroidPlaybackService.seek(getContext(), position);
        call.resolve();
    }

    @PluginMethod
    public void getLyrics(PluginCall call) {
        long trackId = longArg(call, "trackId", 0L);
        worker.execute(() -> {
            try {
                if (trackId <= 0) throw new Exception("歌曲 ID 无效");
                Context context = getContext();
                JSONObject current = currentTrack(context);
                JSONObject song = current != null && current.optLong("id") == trackId ? current : new JSONObject().put("id", trackId);
                long remoteId = LyricOverlaySettings.remoteLyricId(song);
                LyricRepository.Lyrics lyrics = LyricRepository.loadForTrack(context, song);
                if (!lyrics.local && remoteId > 0 && LyricRepository.hasValidationWifi(context)) {
                    try {
                        LyricRepository.Lyrics refreshed = LyricRepository.revalidateOnWifi(context, remoteId);
                        if (refreshed != null) lyrics = refreshed;
                    } catch (java.io.IOException deferred) {
                        android.util.Log.w("VutronLyrics", "Wi-Fi lyric refresh deferred; keeping cached lyrics");
                    }
                }
                call.resolve(lyricsPayload(lyrics));
            } catch (Exception error) { call.reject(message(error, "读取歌词失败")); }
        });
    }

    @PluginMethod
    public void pickMusicFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                        | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        startActivityForResult(call, intent, "folderPicked");
    }

    @ActivityCallback
    private void folderPicked(PluginCall call, ActivityResult result) {
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null
                || result.getData().getData() == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        Uri uri = result.getData().getData();
        if (!LocalFolderStore.saveTree(getContext(), uri, result.getData().getFlags())) {
            call.reject("文件夹授权失败");
            return;
        }
        JSONObject folder = LocalFolderStore.descriptor(getContext(), uri.toString());
        call.resolve(new JSObject().put("id", folder.optString("id"))
                .put("uri", uri.toString()).put("name", folder.optString("name"))
                .put("trackCount", folder.optInt("trackCount")));
    }

    @PluginMethod
    public void getLocalLibrary(PluginCall call) {
        worker.execute(() -> {
            Context context = getContext();
            JSONArray playlists = LocalPlaylistStore.summaries(localBundleRoot(context));
            try { JSONArray restored = LibraryBackup.list(context); for (int i = 0; i < restored.length(); i++) playlists.put(restored.getJSONObject(i)); }
            catch (Exception error) { call.reject(message(error, "读取恢复的歌单失败")); return; }
            call.resolve(new JSObject().put("folders", LocalFolderStore.list(context)).put("playlists", playlists)
                    .put("excludedTrackCount", LocalTrackStore.exclusions(context).size()));
        });
    }

    // Only ciphertext survives the trip to the system file picker. An activity recreated
    // without this state must ask the user to start a fresh private export.
    private record PendingPrivateExport(String callId, JSONObject envelope) { }
    private volatile PendingPrivateExport pendingPrivateExport;
    private record PendingBackupImport(String id, Uri uri, JSONObject document, boolean archive,
            int cacheItems, int audioItems, String manifestHash, long createdAt) { }
    private final Map<String, PendingBackupImport> pendingBackupImports = new HashMap<>();

    @PluginMethod
    public void exportUserBackup(PluginCall call) {
        if (!Boolean.TRUE.equals(call.getBoolean("includePrivacy", false))) {
            pickBackupDestination(call);
            return;
        }
        libraryTasks.execute("backupExport", call, () -> {
            JSONObject accounts;
            synchronized (qrSessions) { accounts = PortableAccounts.snapshot(getContext()); }
            JSONObject envelope = null;
            if (PortableAccounts.hasAccounts(accounts)) {
                char[] password = BackupPasswordPrompt.request(getActivity(), true, call.getString("language", ""));
                try {
                    LibraryTaskRunner.phase("backupEncrypt");
                    envelope = BackupAccountCipher.seal(accounts, password);
                    LibraryTaskRunner.phase("backupExport");
                }
                finally { java.util.Arrays.fill(password, '\0'); }
            }
            LibraryTaskRunner.checkCancelled();
            pendingPrivateExport = new PendingPrivateExport(call.getCallbackId(), envelope);
            getActivity().runOnUiThread(() -> {
                try { pickBackupDestination(call); }
                catch (RuntimeException unavailable) {
                    pendingPrivateExport = null;
                    call.reject("无法打开备份保存位置");
                }
            });
        });
    }

    private void pickBackupDestination(PluginCall call) {
        boolean archive = Boolean.TRUE.equals(call.getBoolean("includeCache", false));
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).setType(archive ? "application/zip" : "application/json").addCategory(Intent.CATEGORY_OPENABLE)
                .putExtra(Intent.EXTRA_TITLE, "VutronMusic-backup-" + new java.text.SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new java.util.Date()) + (archive ? ".zip" : ".json"));
        startActivityForResult(call, intent, "backupExportPicked");
    }

    @ActivityCallback
    private void backupExportPicked(PluginCall call, ActivityResult result) {
        PendingPrivateExport pending = pendingPrivateExport;
        pendingPrivateExport = null;
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject().put("cancelled", true)); return;
        }
        Uri uri = result.getData().getData();
        libraryTasks.execute("backupExport", call, () -> {
            boolean complete = false;
            try {
                Context context = getContext();
                boolean archive = Boolean.TRUE.equals(call.getBoolean("includeCache", false));
                boolean privacy = Boolean.TRUE.equals(call.getBoolean("includePrivacy", false));
                if (privacy && (pending == null || !pending.callId().equals(call.getCallbackId())))
                    throw new java.io.IOException("备份操作已中断，请重新导出");
                JSONObject backup = LibraryBackup.snapshot(context, call.getObject("frontend", new JSObject()), call.getObject("orders", new JSObject()), privacy);
                if (privacy && pending.envelope() != null) backup.put(LibraryBackup.ACCOUNT_ENVELOPE, pending.envelope());
                JSObject response = new JSObject().put("collectionCount", backup.getJSONArray("collections").length())
                        .put("mixedCollectionCount", backup.getJSONArray("mixedPlaylists").length());
                byte[] json = archive ? null : LibraryBackup.exportBytes(backup);
                try (java.io.OutputStream output = context.getContentResolver().openOutputStream(uri, "wt")) {
                    if (output == null) throw new java.io.IOException("无法写入备份位置");
                    if (archive) response.put("cacheItems", BackupCacheArchive.write(context, backup, output));
                    else { output.write(json); output.flush(); }
                }
                complete = true;
                call.resolve(response);
            } finally {
                if (!complete) try { android.provider.DocumentsContract.deleteDocument(getContext().getContentResolver(), uri); }
                catch (Exception ignored) { android.util.Log.w("VutronBackup", "Unable to remove the incomplete newly created backup"); }
            }
        });
    }

    @PluginMethod
    public void inspectUserBackup(PluginCall call) {
        clearPendingBackupImports(getContext());
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
                .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "application/zip", "application/x-zip-compressed", "text/plain", "application/octet-stream"});
        startActivityForResult(call, intent, "backupImportInspected");
    }

    @ActivityCallback
    private void backupImportInspected(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject().put("cancelled", true)); return;
        }
        Uri uri = result.getData().getData();
        libraryTasks.execute("backupInspect", call, () -> {
            Context context = getContext();
            java.io.InputStream document = context.getContentResolver().openInputStream(uri);
            if (document == null) throw new java.io.IOException("无法打开备份文件");
            JSONObject backup; boolean archive;
            try (java.io.BufferedInputStream input = new java.io.BufferedInputStream(document)) {
                archive = BackupCacheArchive.isZip(input);
                backup = archive ? BackupCacheArchive.inspectManifest(input) : LibraryBackup.read(input);
            }
            LibraryBackup.validate(backup);
            int caches = archive ? backup.optInt("cacheItemCount", -1) : 0;
            if (caches < 0) throw new java.io.IOException("缓存备份条目数量无效");
            JSONArray audioEntries = archive ? backup.optJSONArray("audioEntries") : null;
            if (archive && audioEntries == null) throw new java.io.IOException("缓存备份清单无效");
            int audio = audioEntries == null ? 0 : audioEntries.length();
            BackupCacheArchive.SpaceRequirement cacheSpace = archive
                    ? BackupCacheArchive.spaceRequirement(backup, context.getFilesDir().getUsableSpace()) : null;
            String id = java.util.UUID.randomUUID().toString();
            String hash = digestBackupManifest(backup);
            if (archive) {
                int flags = result.getData().getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION;
                try { if (flags != 0) context.getContentResolver().takePersistableUriPermission(uri, flags); }
                catch (SecurityException ignored) { }
            }
            synchronized (pendingBackupImports) {
                pendingBackupImports.put(id, new PendingBackupImport(id, archive ? uri : null, backup, archive,
                        caches, audio, hash, System.currentTimeMillis()));
            }
            JSObject summary = new JSObject().put("requestId", id).put("archive", archive)
                    .put("collectionCount", backup.getJSONArray("collections").length())
                    .put("mixedCollectionCount", backup.optJSONArray("mixedPlaylists") == null ? 0 : backup.getJSONArray("mixedPlaylists").length())
                    .put("trackCount", countBackupTracks(backup)).put("cacheItems", caches)
                    .put("audioItems", audio).put("hasAccounts", backup.optJSONObject(LibraryBackup.ACCOUNT_ENVELOPE) != null);
            if (cacheSpace != null) summary.put("cacheRequiredBytes", cacheSpace.requiredBytes()).put("cacheAvailableBytes", cacheSpace.availableBytes());
            call.resolve(summary);
        });
    }

    @PluginMethod
    public void cancelUserBackupImport(PluginCall call) {
        String id = call.getString("requestId", "");
        synchronized (pendingBackupImports) { releasePendingBackupImport(getContext(), pendingBackupImports.remove(id)); }
        call.resolve();
    }

    @PluginMethod
    public void completeUserBackupImport(PluginCall call) {
        String id = call.getString("requestId", "");
        PendingBackupImport pending;
        synchronized (pendingBackupImports) { expirePendingBackupImports(getContext()); pending = pendingBackupImports.get(id); }
        if (pending == null) { call.reject("備份檔案已失效，請重新選擇"); return; }
        boolean includeCache = Boolean.TRUE.equals(call.getBoolean("includeCache", false));
        libraryTasks.execute("backupImport", call, () -> {
            JSONObject manifest = new JSONObject(pending.document().toString());
            if (pending.archive() && includeCache) BackupCacheArchive.requireSpace(getContext().getFilesDir(), manifest);
            PortableAccounts.RestorePlan accounts = prepareBackupAccounts(call, manifest);
            LibraryTaskRunner.checkCancelled();
            JSONObject restored;
            if (pending.archive() && includeCache) {
                try (java.io.InputStream stream = getContext().getContentResolver().openInputStream(pending.uri());
                     java.io.BufferedInputStream input = stream == null ? null : new java.io.BufferedInputStream(stream)) {
                    if (input == null) throw new java.io.IOException("无法重新读取备份文件");
                    try (BackupCacheArchive.Staged staged = BackupCacheArchive.stage(getContext(), input)) {
                        if (!pending.manifestHash().equals(digestBackupManifest(staged.backup))) throw new java.io.IOException("备份文件已改变，请重新选择");
                        LibraryBackup.takeAccountEnvelope(staged.backup, Boolean.TRUE.equals(call.getBoolean("includePrivacy", false)));
                        restored = restoreBackupDocument(call, staged.backup, accounts);
                        try {
                            BackupCacheArchive.Count counts = staged.restore(getContext());
                            restored.put("cacheItems", counts.restored()).put("cacheSkipped", counts.skipped());
                        } catch (Exception cacheFailure) { restored.put("cacheIncomplete", true); }
                    }
                }
            } else restored = restoreBackupDocument(call, manifest, accounts);
            synchronized (pendingBackupImports) { releasePendingBackupImport(getContext(), pendingBackupImports.remove(id)); }
            call.resolve(new JSObject(restored.toString()));
        });
    }

    private PortableAccounts.RestorePlan prepareBackupAccounts(PluginCall call, JSONObject document) throws Exception {
        boolean privacy = Boolean.TRUE.equals(call.getBoolean("includePrivacy", false));
        JSONObject envelope = LibraryBackup.takeAccountEnvelope(document, privacy);
        if (envelope == null) return null;
        char[] password = BackupPasswordPrompt.request(getActivity(), false, call.getString("language", ""));
        try {
            LibraryTaskRunner.phase("backupDecrypt");
            JSONObject decrypted = BackupAccountCipher.open(envelope, password);
            LibraryTaskRunner.phase("backupImport");
            return PortableAccounts.prepare(getContext(), decrypted);
        }
        finally { java.util.Arrays.fill(password, '\0'); }
    }

    private JSONObject restoreBackupDocument(PluginCall call, JSONObject document, PortableAccounts.RestorePlan accounts) throws Exception {
        LibraryTaskRunner.beginCommit();
        JSONObject receipt;
        if (accounts == null) receipt = LibraryBackup.restore(getContext(), document, null);
        else synchronized (qrSessions) {
            receipt = LibraryBackup.restore(getContext(), document, accounts);
            if (receipt.optBoolean("neteaseRestored")) {
                homeReads.cancel();
                invalidateQrSessions();
            }
        }
        if (accounts != null && receipt.optBoolean("neteaseRestored")) {
            synchronized (onlineCacheLock) { onlineCacheEpoch++; }
            networkChanged();
        }
        return receipt;
    }

    private static int countBackupTracks(JSONObject backup) throws Exception {
        int count = 0; JSONArray collections = backup.getJSONArray("collections");
        for (int i = 0; i < collections.length(); i++) count += collections.getJSONObject(i).getJSONArray("tracks").length();
        JSONArray mixed = backup.optJSONArray("mixedPlaylists");
        for (int i = 0; mixed != null && i < mixed.length(); i++) count += mixed.getJSONObject(i).getJSONArray("entries").length();
        return count;
    }

    private static String digestBackupManifest(JSONObject backup) throws Exception {
        byte[] bytes = backup.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        byte[] hash = java.security.MessageDigest.getInstance("SHA-256").digest(bytes);
        StringBuilder result = new StringBuilder(64);
        for (byte value : hash) result.append(String.format(Locale.ROOT, "%02x", value & 255));
        return result.toString();
    }

    private void clearPendingBackupImports(Context context) {
        synchronized (pendingBackupImports) {
            for (PendingBackupImport item : pendingBackupImports.values()) releasePendingBackupImport(context, item);
            pendingBackupImports.clear();
        }
    }

    private void expirePendingBackupImports(Context context) {
        long now = System.currentTimeMillis();
        java.util.Iterator<Map.Entry<String, PendingBackupImport>> iterator = pendingBackupImports.entrySet().iterator();
        while (iterator.hasNext()) {
            PendingBackupImport item = iterator.next().getValue();
            if (now - item.createdAt() > 10 * 60 * 1000L) { releasePendingBackupImport(context, item); iterator.remove(); }
        }
    }

    private static void releasePendingBackupImport(Context context, PendingBackupImport item) {
        if (item == null || item.uri() == null) return;
        try { context.getContentResolver().releasePersistableUriPermission(item.uri(), Intent.FLAG_GRANT_READ_URI_PERMISSION); }
        catch (SecurityException ignored) { }
    }

    @PluginMethod
    public void importLocalPlaylist(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("application/zip")
                .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/zip", "application/x-zip-compressed", "application/octet-stream"})
                .addCategory(Intent.CATEGORY_OPENABLE).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "localPlaylistPicked");
    }

    @ActivityCallback
    private void localPlaylistPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null
                || result.getData().getData() == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        Uri uri = result.getData().getData();
        try { playlistImports().stage(call, uri); }
        catch (Exception error) { call.reject(message(error, "导入桌面版歌单包失败")); }
    }

    @PluginMethod public void completeLocalPlaylistImport(PluginCall call) {
        try { playlistImports().complete(call, call.getString("importToken", ""), call.getBoolean("matchOnline", false)); }
        catch (Exception error) { call.reject(message(error, "本地音频导入失败")); }
    }
    @PluginMethod public void discardLocalPlaylistImport(PluginCall call) {
        try { playlistImports().discard(call.getString("importToken", "")); call.resolve(); }
        catch (Exception error) { call.reject(message(error, "临时导入清理失败")); }
    }

    @PluginMethod
    public void getLocalPlaylistTracks(PluginCall call) {
        String playlistId = call.getString("playlistId", "");
        worker.execute(() -> {
            if (playlistId.startsWith("restored:")) {
                try { call.resolve(new JSObject().put("tracks", localLibraryTracks(LibraryBackup.tracks(getContext(), playlistId)))); }
                catch (Exception error) { call.reject(message(error, "读取恢复的曲目失败")); }
                return;
            }
            JSONArray tracks = LocalPlaylistStore.tracks(localBundleRoot(getContext()), playlistId);
            if (tracks == null) call.reject("本地歌单不存在或文件已不可用");
            else call.resolve(new JSObject().put("tracks", localLibraryTracks(tracks)));
        });
    }

    @PluginMethod
    public void getLocalFolderTracks(PluginCall call) {
        String folderId = call.getString("folderId", "");
        worker.execute(() -> {
            JSONArray rows = LocalTrackStore.loadFolderIndex(getContext());
            JSONArray selected = new JSONArray();
            JSONArray folders = LocalFolderStore.loadTreeUris(getContext());
            boolean legacyFolder = folders.length() == 1
                    && folderId.equals(LocalFolderStore.folderId(folders.optString(0)));
            for (int index = 0; index < rows.length(); index++) {
                JSONObject row = rows.optJSONObject(index);
                if (row != null && (folderId.equals(row.optString("localFolderId"))
                        || legacyFolder && row.optString("localFolderId").isEmpty())) selected.put(row);
            }
            call.resolve(new JSObject().put("tracks", localLibraryTracks(selected)));
        });
    }

    private JSONArray localLibraryTracks(JSONArray rows) {
        return libraryTracks(rows, getContext());
    }

    private static JSONArray libraryTracks(JSONArray rows, Context artwork) {
        JSONArray result = new JSONArray();
        for (int index = 0; rows != null && index < rows.length(); index++) {
            JSONObject row = rows.optJSONObject(index);
            if (row != null) result.put(track(row, artwork));
        }
        return result;
    }

    private static java.io.File localBundleRoot(Context context) {
        return new java.io.File(context.getFilesDir(), "local-bundles");
    }

    @PluginMethod
    public void getLocalMusicIndex(PluginCall call) {
        worker.execute(() -> {
            Context context = getContext();
            JSONArray rows = LocalTrackStore.combinedIndex(LocalTrackStore.loadFolderIndex(context), LocalTrackStore.load(context));
            call.resolve(new JSObject().put("tracks", localLibraryTracks(rows))
                    .put("indexed", LocalTrackStore.hasFolderIndex(context))
                    .put("incomplete",context.getSharedPreferences("local_tracks",Context.MODE_PRIVATE).getBoolean("folder_scan_incomplete",false))
                    .put("retryAfter",context.getSharedPreferences("local_tracks",Context.MODE_PRIVATE).getLong("folder_scan_retry_after",0))
                    .put("updatedAt", LocalTrackStore.folderIndexUpdatedAt(context)));
        });
    }

    @PluginMethod
    public void scanLocalMusic(PluginCall call) {
        libraryTasks.execute("scan", call, () -> {
            FolderScanResult result=LocalFolderStore.scanSelection(getContext(), call.getString("folderId", ""));
            LibraryTaskRunner.checkCancelled();
            call.resolve(new JSObject().put("tracks", localLibraryTracks(LocalTrackStore.loadFolderIndex(getContext())))
                    .put("complete",result.complete()).put("warnings",result.warnings));
        });
    }

    @PluginMethod public void cancelLibraryTask(PluginCall call) { libraryTasks.cancel(); call.resolve(libraryTasks.state()); }
    @PluginMethod public void getLibraryTaskState(PluginCall call) { call.resolve(libraryTasks.state()); }

    @PluginMethod public void manageLocalLibrary(PluginCall call) {
        worker.execute(() -> {
            try {
                String action = call.getString("action", "");
                if ("removeTracks".equals(action)) call.resolve(LocalRemovalStore.remove(getContext(), libraryTasks, call.getArray("tracks", new JSArray()), call.getBoolean("stopCurrent", false)));
                else if ("restoreTrack".equals(action) || "restoreRemoval".equals(action)) call.resolve(new JSObject().put("changed", LocalRemovalStore.restore(getContext(), call.getString("recordId", ""), "restoreRemoval".equals(action))));
                else call.resolve(LocalLibraryManager.manage(getContext(), libraryTasks, action,
                    call.getObject("track"), call.getString("collectionId", ""), call.getBoolean("stopCurrent", false)));
            }
            catch (Exception error) { call.reject(message(error, "本地资料修改失败")); }
        });
    }

    @PluginMethod public void getRemovedLocalTracks(PluginCall call) {
        worker.execute(() -> { try {
            int offset = Math.max(0, call.getInt("offset", 0)), limit = Math.min(100, Math.max(1, call.getInt("limit", 80)));
            call.resolve(LocalRemovalStore.list(getContext(), offset, limit));
        }
            catch (Exception error) { call.reject(message(error, "读取移除记录失败")); } });
    }

    @PluginMethod
    public void deleteCachedTrack(PluginCall call) {
        long id = longArg(call, "trackId", 0);
        if (id <= 0) { call.reject("缓存歌曲 ID 无效"); return; }
        worker.execute(() -> {
            try {
                boolean removed = AudioCache.remove(getContext(), id);
                call.resolve(new JSObject().put("removed", removed).put("inUse", !removed));
            } catch (Exception error) { call.reject(message(error, "缓存删除失败")); }
        });
    }

    @PluginMethod public void deleteCachedTracks(PluginCall call) {
        worker.execute(() -> {
            JSONArray ids = call.getArray("trackIds", new JSArray()); java.util.Set<Long> seen = new java.util.HashSet<>(); int removed = 0, skipped = 0, failed = 0;
            for (int i = 0; i < ids.length(); i++) {
                long id = ids.optLong(i); if (id <= 0 || !seen.add(id)) continue;
                try { if (AudioCache.remove(getContext(), id)) removed++; else skipped++; } catch (Exception error) { failed++; android.util.Log.w("VutronCache", "Could not remove cached track " + id, error); }
            }
            call.resolve(new JSObject().put("removed", removed).put("skipped", skipped).put("failed", failed));
        });
    }

    @PluginMethod
    public void getCacheStatus(PluginCall call) {
        if (call.getBoolean("policyOnly", false)) {
            call.resolve(cachePolicy(true));
            return;
        }
        call.resolve(cacheStatus(AudioCache.stats(getContext())));
    }

    @PluginMethod
    public void setCacheEnabled(PluginCall call) {
        AudioCache.setEnabled(getContext(), call.getBoolean("enabled", true));
        call.resolve(cacheStatus(AudioCache.stats(getContext())));
    }

    @PluginMethod
    public void setLibraryAutoCache(PluginCall call) {
        ArtworkCache.setAutomatic(getContext(), call.getBoolean("enabled", true));
        call.resolve(cacheStatus(AudioCache.stats(getContext())));
    }

    @PluginMethod
    public void setPlaybackMode(PluginCall call) {
        int mode = (int) longArg(call, "mode", -1);
        if (mode < 0 || mode > 2) { call.reject("播放模式无效"); return; }
        AndroidPlaybackService.setMode(getContext(), mode);
        call.resolve(new JSObject().put("mode", mode));
    }

    @PluginMethod
    public void getArtwork(PluginCall call) {
        String url = call.getString("url", ""), localUri = call.getString("localUri", "");
        int size = call.getInt("size", 512);
        ArtworkCache.Result result = new ArtworkCache.Result() {
            @Override public void success(String uri) {
                call.resolve(new JSObject().put("uri", uri));
            }

            @Override public void failure(Exception error) {
                call.reject(message(error, "封面下载失败"), "ARTWORK_UNAVAILABLE", error);
            }
        };
        if (!localUri.isEmpty() && ArtworkThumbnail.isOwned(getContext(), localUri)) {
            ArtworkThumbnail.request(getContext(), localUri, size, ArtworkCache.thumbnailKey(url, size), result);
        } else if (!localUri.isEmpty() && !ArtworkThumbnail.isOwnedPath(getContext(), localUri)) {
            result.success(localUri);
        } else if (!url.isEmpty()) {
            ArtworkCache.fetch(getContext(), url, size, result);
        } else if (!localUri.isEmpty()) {
            // Imported/SAF covers keep their existing URI; the thumbnail worker
            // reads only files owned by the bounded artwork cache.
            result.success(localUri);
        } else result.failure(new java.io.IOException("封面地址为空"));
    }

    @PluginMethod
    public void setCacheCapacity(PluginCall call) {
        worker.execute(() -> {
            try {
                long capacity = longArg(call, "capacityMb", AudioCache.DEFAULT_CAPACITY_MIB);
                AudioCache.setCapacityMiB(getContext(), capacity);
                call.resolve(cacheStatus(AudioCache.stats(getContext())));
            } catch (Exception error) { call.reject(message(error, "缓存容量设置失败")); }
        });
    }

    @PluginMethod
    public void setArtworkCacheCapacity(PluginCall call) {
        worker.execute(() -> {
            try {
                ArtworkCache.setCapacityMiB(getContext(), longArg(call, "capacityMb", 128L));
                call.resolve(cacheStatus(AudioCache.stats(getContext())));
            } catch (Exception error) { call.reject(message(error, "封面缓存容量设置失败")); }
        });
    }

    @PluginMethod
    public void cacheTrack(PluginCall call) {
        JSObject track = call.getObject("track");
        if (track == null || track.optLong("id") <= 0) { call.reject("歌曲信息无效"); return; }
        if (!track.optString("localUri", "").trim().isEmpty()
                || !track.optString("localPath", "").trim().isEmpty()) {
            call.resolve(new JSObject().put("cached", true).put("local", true));
            return;
        }
        worker.execute(() -> {
            try {
                long id = track.optLong("id");
                MixedPlaylistStore.requirePlayable(getContext(), track);
                JSONObject location = NeteaseRadioLibrary.isProgram(track) ? NeteaseRadioLibrary.resolve(getContext(), track, false)
                        : PluginMedia.isPlugin(track) ? PluginMedia.resolve(getContext(), track) : PlaybackSourceResolver.resolve(getContext(), id);
                boolean queued = AudioCache.enqueueManual(getContext(), new JSONObject(track.toString()), location);
                call.resolve(new JSObject().put("cached", queued || !AudioCache.statusFor(getContext(), id).isEmpty()));
            } catch (Exception error) { call.reject(message(error, "歌曲缓存失败")); }
        });
    }

    @PluginMethod
    public void getCachedTracks(PluginCall call) {
        worker.execute(() -> {
            try {
                JSONArray values = new JSONArray();
                for (JSONObject song : AudioCache.list(getContext())) {
                    if (song.optString("trackVolumeKey", "").isEmpty()) song.put("trackVolumeKey", PlaybackVolume.trackKey(song));
                    song.put("source", "cache");
                    values.put(track(song, getContext()));
                }
                call.resolve(new JSObject().put("tracks", values));
            } catch (Exception error) { call.reject(message(error, "读取缓存歌曲失败")); }
        });
    }

    @PluginMethod
    public void clearCache(PluginCall call) {
        worker.execute(() -> {
            try {
                synchronized (onlineCacheLock) {
                    onlineCacheEpoch++;
                    AudioCache.clear(getContext()); PlaylistCache.clear(getContext()); PluginPlaylistCache.clear(getContext());
                }
                call.resolve();
            }
            catch (Exception error) { call.reject(message(error, "缓存清理失败")); }
        });
    }

    @PluginMethod
    public void getLyricOverlaySettings(PluginCall call) { call.resolve(overlaySettings()); }

    @PluginMethod
    public void updateLyricOverlaySettings(PluginCall call) {
        JSObject values = call.getObject("settings");
        if (values != null) {
            if (values.has("motionPreference") && !LyricOverlaySettings.validMotionPreference(values.opt("motionPreference"))) {
                call.reject("Invalid overlay motion preference", "INVALID_OVERLAY_SETTINGS");
                return;
            }
            applyOverlaySettings(values);
            if (values.has("enabled")) {
                if (values.optBoolean("enabled")) enableLyricOverlay();
                else disableLyricOverlay();
            }
        }
        call.resolve(overlaySettings());
    }

    @PluginMethod
    public void setLyricOverlayEnabled(PluginCall call) {
        if (call.getBoolean("enabled", false)) enableLyricOverlay();
        else disableLyricOverlay();
        call.resolve(overlaySettings());
    }

    @PluginMethod
    public void showLyricOverlay(PluginCall call) {
        enableLyricOverlay();
        call.resolve(overlaySettings());
    }

    @PluginMethod
    public void hideLyricOverlay(PluginCall call) {
        disableLyricOverlay();
        call.resolve(overlaySettings());
    }

    @PluginMethod
    public void temporaryHideLyricOverlay(PluginCall call) {
        AndroidLyricOverlayService.temporaryHide(getContext(), longArg(call, "durationMs", 30_000L));
        call.resolve(overlaySettings());
    }

    @PluginMethod
    public void restoreLyricOverlay(PluginCall call) {
        AndroidLyricOverlayService.restoreFromSettings(getContext());
        call.resolve(overlaySettings());
    }

    private boolean enableLyricOverlay() {
        Context context = getContext();
        if (!Settings.canDrawOverlays(context)) {
            context.getSharedPreferences("lyric_overlay", Context.MODE_PRIVATE).edit()
                    .putBoolean("pending_enable", true).apply();
            Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + context.getPackageName()));
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return false;
        }
        context.getSharedPreferences("lyric_overlay", Context.MODE_PRIVATE).edit()
                .putBoolean("pending_enable", false).apply();
        LyricOverlaySettings.enabled(context, true);
        return AndroidLyricOverlayService.requestShow(context);
    }

    private void disableLyricOverlay() {
        AndroidLyricOverlayService.disable(getContext());
    }

    @PluginMethod
    public void setLyricOffset(PluginCall call) {
        long trackId = longArg(call, "trackId", 0L);
        long offset = longArg(call, "offsetMs", 0L);
        try {
            JSONObject song = lyricOffsetTrack(trackId, call.getObject("track"), currentTrack(getContext()));
            LyricOverlaySettings.lyricOffsetMs(getContext(), song, offset);
            AndroidLyricOverlayService.refreshSettings();
            AndroidPlaybackService.refreshLiveLyrics();
            call.resolve();
        }
        catch (Exception error) { call.reject(message(error, "歌词延迟保存失败")); }
    }

    /** A delayed drag write belongs to the captured recording, even after playback changes. */
    static JSONObject lyricOffsetTrack(long trackId, JSONObject supplied, JSONObject current) throws org.json.JSONException {
        if (trackId <= 0 || supplied != null && supplied.optLong("id") != trackId)
            throw new IllegalArgumentException("歌曲信息无效");
        JSONObject selected = supplied != null ? supplied : current;
        if (selected == null || selected.optLong("id") != trackId) return new JSONObject().put("id", trackId);
        return new JSONObject(selected.toString());
    }

    private JSObject cachePolicy(boolean policyOnly) {
        return new JSObject().put("policyOnly", policyOnly)
                .put("libraryAutoCache", ArtworkCache.automatic(getContext()))
                .put("artworkFull", !ArtworkCache.hasRoom(getContext()));
    }

    private JSObject cacheStatus(AudioCache.Stats stats) {
        long artworkBytes = ArtworkCache.bytes(getContext());
        return cachePolicy(false).put("capacityMb", stats.maxBytes / (1024L * 1024L))
                .put("enabled", stats.enabled)
                .put("usedBytes", stats.bytes).put("trackCount", stats.count)
                .put("libraryBytes", PlaylistCache.bytes(getContext()) + PluginPlaylistCache.bytes(getContext()) + artworkBytes)
                .put("artworkCapacityMb", ArtworkCache.capacityMiB(getContext()))
                .put("artworkBytes", artworkBytes)
                .put("queued", stats.queued).put("downloading", stats.downloading)
                .put("downloadedBytes", stats.downloadedBytes).put("downloadTotalBytes", stats.downloadTotalBytes)
                .put("error", stats.error == null ? "" : stats.error);
    }

    private static JSONObject currentTrack(Context context) {
        String value = context.getSharedPreferences("vutron_playback", Context.MODE_PRIVATE)
                .getString("current_track", "");
        if (value == null || value.isEmpty()) return null;
        try { return new JSONObject(value); }
        catch (org.json.JSONException malformed) { return null; }
    }

    private static long cachedUserId(Context context) {
        return PlaylistCache.cachedOwnerId(context);
    }

    /**
     * Capacitor's PluginCall.getLong only accepts an actual java.lang.Long.
     * JSON numbers sent by JavaScript are commonly decoded as Integer or
     * Double, which otherwise silently falls back to zero (for example the
     * logged-in user's id becomes "用户 ID 无效").
     */
    static long sourceTrackId(PluginCall call) {
        long id = longArg(call, "trackId", 0L);
        if (id <= 0 || id > 9007199254740991L) throw new IllegalArgumentException("歌曲 ID 无效");
        return id;
    }

    static long longArg(PluginCall call, String name, long fallback) {
        Object value = call.getData().opt(name);
        if (value instanceof Number) {
            try { return new java.math.BigDecimal(value.toString()).longValueExact(); }
            catch (NumberFormatException | ArithmeticException invalid) { return fallback; }
        }
        if (value instanceof String) {
            try { return Long.parseLong((String) value); }
            catch (NumberFormatException ignored) { }
        }
        return fallback;
    }

    private static void decorateHomeArtwork(Context context, JSONObject data) {
        Map<String, String> covers = new HashMap<>();
        for (String key : new String[]{"banners", "playlists", "artists", "albums", "charts", "dailyTracks"}) {
            JSONArray rows = data.optJSONArray(key);
            if (rows == null) continue;
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.optJSONObject(i);
                if (row == null) continue;
                String cover = row.optString("picUrl", row.optString("imageUrl", ""));
                if (cover.isEmpty() && key.equals("dailyTracks")) {
                    JSONObject album = row.optJSONObject("al");
                    if (album != null) cover = album.optString("picUrl", "");
                }
                if (!cover.isEmpty()) {
                    try {
                        String uri = covers.computeIfAbsent(cover, url -> {
                            ArtworkCache.enqueue(context, url);
                            return ArtworkCache.resolve(context, url);
                        });
                        row.put("picLocalUri", uri);
                        if (key.equals("playlists") || key.equals("charts")) row.put("coverLocalUri", uri);
                    } catch (org.json.JSONException ignored) { }
                }
            }
        }
    }

    private JSObject lyricsPayload(LyricRepository.Lyrics lyrics) throws org.json.JSONException {
        return new JSObject(LyricPayload.encode(lyrics).toString());
    }

    private JSObject overlaySettings() {
        Context context = getContext();
        JSONObject current = currentTrack(context);
        return new JSObject().put("enabled", LyricOverlaySettings.enabled(context))
                .put("locked", LyricOverlaySettings.locked(context))
                .put("translation", LyricOverlaySettings.translation(context))
                .put("nextLine", LyricOverlaySettings.nextLine(context))
                .put("estimatedWordTiming", LyricOverlaySettings.estimatedWordTiming(context))
                .put("reducedMotion", LyricOverlaySettings.reducedMotion(context))
                .put("motionPreference", LyricOverlaySettings.motionPreference(context))
                .put("wifiValidation", LyricOverlaySettings.wifiValidation(context))
                .put("fontSize", LyricOverlaySettings.fontSize(context))
                .put("playedColor", LyricOverlaySettings.playedColor(context))
                .put("unplayedColor", LyricOverlaySettings.unplayedColor(context))
                .put("backgroundColor", LyricOverlaySettings.backgroundColor(context))
                .put("shadowColor", LyricOverlaySettings.shadowColor(context))
                .put("shadowEnabled", LyricOverlaySettings.shadowEnabled(context))
                .put("shadowRadius", LyricOverlaySettings.shadowRadius(context))
                .put("touchPassthroughPriority", LyricOverlaySettings.touchPassthroughPriority(context))
                .put("liveLyrics", LyricOverlaySettings.liveLyrics(context))
                .put("liveLyricsSupported", LiveLyricNotification.supported())
                .put("temporaryHidden", AndroidLyricOverlayService.temporaryHiddenRemainingMs(context) > 0)
                .put("temporaryHiddenRemainingMs", AndroidLyricOverlayService.temporaryHiddenRemainingMs(context))
                .put("currentLyricOffsetMs", LyricOverlaySettings.lyricOffsetMs(context, current))
                .put("permissionGranted", Settings.canDrawOverlays(context));
    }

    private void applyOverlaySettings(JSObject values) {
        Context context = getContext();
        if (values.has("enabled")) LyricOverlaySettings.enabled(context, values.optBoolean("enabled"));
        if (values.has("locked")) LyricOverlaySettings.locked(context, values.optBoolean("locked"));
        if (values.has("translation")) LyricOverlaySettings.translation(context, values.optBoolean("translation"));
        if (values.has("nextLine")) LyricOverlaySettings.nextLine(context, values.optBoolean("nextLine"));
        if (values.has("estimatedWordTiming")) LyricOverlaySettings.estimatedWordTiming(context, values.optBoolean("estimatedWordTiming"));
        if (values.has("motionPreference")) LyricOverlaySettings.motionPreference(context, values.optString("motionPreference"),
                values.optBoolean("reducedMotion", false));
        else if (values.has("reducedMotion")) LyricOverlaySettings.reducedMotion(context, values.optBoolean("reducedMotion"));
        if (values.has("wifiValidation")) LyricOverlaySettings.wifiValidation(context, values.optBoolean("wifiValidation"));
        if (values.has("fontSize")) LyricOverlaySettings.fontSize(context, values.optInt("fontSize"));
        if (values.has("playedColor")) LyricOverlaySettings.playedColor(context, values.optInt("playedColor"));
        if (values.has("unplayedColor")) LyricOverlaySettings.unplayedColor(context, values.optInt("unplayedColor"));
        if (values.has("backgroundColor")) LyricOverlaySettings.backgroundColor(context, values.optInt("backgroundColor"));
        if (values.has("shadowColor")) LyricOverlaySettings.shadowColor(context, values.optInt("shadowColor"));
        if (values.has("shadowEnabled")) LyricOverlaySettings.shadowEnabled(context, values.optBoolean("shadowEnabled"));
        if (values.has("shadowRadius")) LyricOverlaySettings.shadowRadius(context, values.optInt("shadowRadius"));
        if (values.has("touchPassthroughPriority")) LyricOverlaySettings.touchPassthroughPriority(context, values.optBoolean("touchPassthroughPriority"));
        if (values.has("liveLyrics") && values.optBoolean("liveLyrics") != LyricOverlaySettings.liveLyrics(context))
            AndroidLyricOverlayService.setLiveLyrics(context, values.optBoolean("liveLyrics"));
        else if (values.has("enabled")) AndroidPlaybackService.refreshLiveLyrics();
        AndroidLyricOverlayService.refreshSettings();
    }

    @PluginMethod
    public void getPlaybackState(PluginCall call) {
        android.content.SharedPreferences state = getContext().getSharedPreferences("vutron_playback", Context.MODE_PRIVATE);
        long trackId = state.getLong("trackId", 0L);
        boolean playing = state.getBoolean("playing", false);
        String title = state.getString("title", "");
        String artist = state.getString("artist", "");
        long duration = state.getLong("duration", 0L);
        int position = state.getInt("position", 0);
        if (trackId <= 0) {
            trackId = state.getLong("lastTrackId", 0L);
            playing = state.getBoolean("lastPlaying", playing);
            title = title.isEmpty() ? state.getString("lastTitle", "") : title;
            artist = artist.isEmpty() ? state.getString("lastArtist", "") : artist;
            duration = duration <= 0 ? state.getLong("lastDuration", 0L) : duration;
            position = state.getInt("lastPosition", position);
        }
        String error = state.getString("error", "");
        if (trackId > 0 && error != null && !error.isEmpty()) playing = false;
        position = (int)Math.min(Integer.MAX_VALUE, LyricFrameClock.project(position,
                state.getLong("positionElapsedRealtime", -1L), playing && AndroidPlaybackService.isActive()
                        && !state.getBoolean("buffering", false) && !state.getBoolean("loading", false),
                duration, android.os.SystemClock.elapsedRealtime(), state.getFloat("playbackRate", 1f)));
        JSObject snapshot = new JSObject().put("playing", playing).put("trackId", trackId)
                .put("loading", state.getBoolean("loading", false) && AndroidPlaybackService.isActive())
                .put("tuningApplied", state.getBoolean("tuningApplied", false) && AndroidPlaybackService.isActive())
                .put("buffering", state.getBoolean("buffering", false))
                .put("title", title).put("artist", artist).put("duration", duration)
                .put("position", position).put("error", error)
                .put("errorCode", error == null || error.isEmpty() ? "" : state.getString("errorCode", ""))
                .put("errorDetail", error == null || error.isEmpty() ? "" : state.getString("errorDetail", ""))
                .put("rate",state.getFloat("playbackRate",1f)).put("pitch",state.getFloat("playbackPitch",1f))
                .put("tuningWarning",state.getString("tuningWarning",""))
                .put("queueToken", state.getString("queueToken", ""))
                .put("queueIndex", state.getInt("queueIndex", -1)).put("queueCount", state.getInt("queueCount", 0))
                .put("upNextCount", state.getInt("upNextCount", 0))
                .put("mode", AndroidPlaybackService.getMode(getContext()))
                .put("quality", state.getString("playbackQuality", ""))
                .put("trackVolumePercent", state.getInt("trackVolumePercent", 100))
                .put("playlistVolumePercent", state.getInt("playlistVolumePercent", 100));
        playbackTrack.attach(snapshot, trackId, state.getString("current_track", ""),
                call.getString("knownTrackRevision", ""), ArtworkCache.contentVersion(), LocalOnlyMode.enabled(getContext()),
                url -> ArtworkCache.resolve(getContext(), url));
        JSONObject loop=AndroidPlaybackService.abPlaybackSnapshot();
        boolean loopEnabled=loop.optBoolean("enabled")&&loop.optLong("trackId")==trackId;
        snapshot.put("abLoopEnabled",loopEnabled);
        if(loopEnabled)snapshot.put("abLoop",loop);
        call.resolve(snapshot);
    }

    /** Restore the previous queue through the same local/cache/multi-source path. */
    @PluginMethod
    public void restorePlayback(PluginCall call) {
        playbackWorker.execute(() -> {
            try {
                Context context = getContext();
                android.content.SharedPreferences state = context.getSharedPreferences("vutron_playback", Context.MODE_PRIVATE);
                long trackId = state.getLong("lastTrackId", state.getLong("trackId", 0L));
                if (trackId <= 0) {
                    call.resolve(new JSObject().put("restored", false));
                    return;
                }
                if (AndroidPlaybackService.isActive()) {
                    call.resolve(new JSObject().put("restored", false));
                    return;
                }
                // A cold UI launch restores metadata and cursor, never unexpectedly starts sound.
                // Explicit resume/notification play still resolves the saved queue normally.
                state.edit().putBoolean("playing", false).putBoolean("lastPlaying", false)
                        .putBoolean("loading", false).apply();
                call.resolve(new JSObject().put("restored", true));
            } catch (Exception error) {
                getContext().getSharedPreferences("vutron_playback", Context.MODE_PRIVATE).edit()
                        .putString("error", message(error, "恢复播放失败")).putBoolean("playing", false).apply();
                call.reject(message(error, "恢复播放失败"));
            }
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        synchronized(playbackCommandLock) {
            playbackCommandEpoch++;
            Context context = getContext();
            if (AndroidPlaybackService.isActive()) {
                ContextCompat.startForegroundService(context,
                        new Intent(context, AndroidPlaybackService.class).setAction(AndroidPlaybackService.ACTION_PAUSE));
            } else {
                android.content.SharedPreferences state = context.getSharedPreferences("vutron_playback", Context.MODE_PRIVATE);
                state.edit().putBoolean("lastPlaying", false).putBoolean("playing", false).apply();
            }
            call.resolve();
        }
    }

    @PluginMethod
    public void resume(PluginCall call) {
        Context context = getContext();
        android.content.SharedPreferences state = context.getSharedPreferences("vutron_playback", Context.MODE_PRIVATE);
        long trackId = state.getLong("lastTrackId", state.getLong("trackId", 0L));
        if (!AndroidPlaybackService.isActive() && trackId <= 0) {
            call.resolve();
            return;
        }
        ContextCompat.startForegroundService(context,
                new Intent(context, AndroidPlaybackService.class).setAction(AndroidPlaybackService.ACTION_RESUME)
                        .putExtra(AndroidPlaybackService.ROUTE_EPOCH, AndroidPlaybackService.routeEpoch()));
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        synchronized(playbackCommandLock) {
            playbackCommandEpoch++;
            Context context = getContext();
            if (AndroidPlaybackService.isActive()) {
                ContextCompat.startForegroundService(context,
                        new Intent(context, AndroidPlaybackService.class).setAction(AndroidPlaybackService.ACTION_STOP));
            } else {
                PlaybackQueue.clear(context);
                context.getSharedPreferences("vutron_playback", Context.MODE_PRIVATE).edit()
                        .remove("lastTrackId").remove("lastPosition").remove("lastDuration")
                        .remove("lastTitle").remove("lastArtist").remove("current_track").putBoolean("lastPlaying", false)
                        .putLong("trackId", 0L).putInt("position", 0).putBoolean("playing", false).apply();
            }
            call.resolve();
        }
    }

    private static boolean catalogAllowed(Context context, String category, SessionStore.Version login, boolean guest) {
        return login.current() && (guest
                ? LocalOnlyMode.publicCatalog(LocalOnlyMode.manual(context), MusicConnectivity.available(context), false, category)
                : !LocalOnlyMode.enabled(context));
    }

    private NeteaseApi catalogApi(String category, SessionStore.Version login, String cookie) throws java.io.IOException {
        Context context = getContext();
        boolean guest = cookie.isEmpty();
        if (!guest) LocalOnlyMode.requireOnline(context);
        else if (!catalogAllowed(context, category, login, true)) throw new java.io.IOException("请先登录网易云");
        return MusicConnectivity.netease(context, cookie, () -> catalogAllowed(context, category, login, guest));
    }

    static JSObject catalogTrack(JSONObject item, Context context, boolean guest) {
        JSObject row = track(item, context);
        if (guest) row.put("guestCatalog", true);
        return row;
    }

    private static void saveLogin(Context context, String cookie, JSONObject account) throws Exception {
        // Consent reads must never pair a new login with the previous user's profile.
        synchronized (SessionStore.class) {
            SessionStore.save(context, cookie);
            NeteaseListenSync.forgetLogin(context);
            cacheProfile(context, account);
        }
        LocalOnlyMode.setEnabled(context, false);
    }

    private static void cacheProfile(Context context, JSONObject account) throws java.io.IOException {
        PlaylistCache.rememberOwner(context, account.optLong("userId", 0));
        if (!context.getSharedPreferences("vutron_user", Context.MODE_PRIVATE).edit()
                .putString("profile", account.toString()).commit()) throw new java.io.IOException("无法保存账号资料，请检查手机存储空间");
    }

    private static JSObject profile(JSONObject value) {
        return new JSObject().put("userId", value.optLong("userId"))
                .put("nickname", value.optString("nickname", value.optString("userName", "网易云用户")))
                .put("avatarUrl", value.optString("avatarUrl", ""))
                .put("isVip", value.optInt("vipType", 0) > 0);
    }

    private static JSObject playlist(JSONObject value) { return playlist(value, null); }

    private static JSObject playlist(JSONObject value, Context context) {
        String cover = value.optString("coverImgUrl", value.optString("picUrl", ""));
        if (context != null) ArtworkCache.enqueue(context, cover);
        String local = context == null ? value.optString("coverLocalUri", "") : ArtworkCache.resolve(context, cover);
        if (local.isEmpty()) local = value.optString("coverLocalUri", "");
        return new JSObject().put("id", value.optLong("id"))
                .put("name", value.optString("name", "未命名歌单"))
                .put("coverImgUrl", cover)
                .put("coverLocalUri", local)
                .put("trackCount", value.optInt("trackCount", 0))
                .put("creatorUserId", value.optLong("creatorUserId", value.optJSONObject("creator") == null ? 0 : value.optJSONObject("creator").optLong("userId")))
                .put("subscribed", value.optBoolean("subscribed", false)).put("privacy", value.optInt("privacy", 0))
                .put("description", value.optString("description", "")).put("tags", value.optJSONArray("tags") == null ? new JSONArray() : value.optJSONArray("tags"))
                .put("specialType", value.optInt("specialType", 0)).put("createTime", value.optLong("createTime", 0));
    }

    static JSObject track(JSONObject value) { return track(value, null); }

    private static JSObject track(JSONObject value, Context context) {
        JSONArray artists = value.optJSONArray("ar");
        if (artists == null) artists = value.optJSONArray("artists");
        JSArray names = new JSArray(), ids = new JSArray();
        JSONArray savedIds = value.optJSONArray("artistIds");
        if (artists != null) for (int i = 0; i < artists.length(); i++) {
            JSONObject artist = artists.optJSONObject(i);
            String name = artist == null ? artists.optString(i, "") : artist.optString("name", "");
            if (name.trim().isEmpty()) continue;
            names.put(name);
            long id = artist == null ? (savedIds == null ? 0 : savedIds.optLong(i)) : artist.optLong("id");
            ids.put(id > 0 && id <= 9007199254740991L ? id : 0);
        }
        if (names.length() == 0 && !value.optString("artist", "").trim().isEmpty()) names.put(value.optString("artist"));
        JSONObject album = value.optJSONObject("al");
        if (album == null) album = value.optJSONObject("album");
        String cover = PluginMedia.isPlugin(value) ? value.optString("picUrl") : ArtworkSource.coverUrl(value);
        String local = context == null || PluginMedia.isPlugin(value) ? value.optString("picLocalUri", "") : ArtworkCache.resolve(context, cover);
        if (local.isEmpty()) local = value.optString("picLocalUri", "");
        JSObject result = new JSObject().put("id", value.optLong("id"))
                .put("name", value.optString("name", "未命名歌曲"))
                .put("duration", value.optLong("dt", value.optLong("duration", 0)))
                .put("picUrl", cover).put("picLocalUri", local)
                .put("artists", names)
                .put("album", album == null ? value.optString("album", "") : album.optString("name", ""));
        if (!PluginMedia.isPlugin(value)) {
            if (ids.length() != 0) result.put("artistIds", ids);
            long albumId = album == null ? value.optLong("albumId") : album.optLong("id", value.optLong("albumId"));
            if (albumId > 0 && albumId <= 9007199254740991L) result.put("albumId", albumId);
        }
        if (!LocalLibraryIds.uri(value).isEmpty() || !value.optString("localEntryKey").isEmpty()) result.put("localKey", LocalLibraryIds.key(value));
        for (String key : new String[]{"localUri", "localPath", "source", "trackVolumeKey", "playlistVolumeKey", "playlistVolumeName", "playlistOrderScope", "playlistOrderKey",
                "metadataTitle", "localFileName", "originalLocalKey", "localFolderId", "localPlaylistId", "localEntryKey", "cacheSource", "cacheFormat",
                "cueUri", "cueTitle", "cuePerformer", "cueAlbum", "cueWarning", "mixedPlaylistId", "mixedEntryId", "mixedSourceKind", "mixedAvailability"}) {
            if (value.has(key)) result.put(key, value.optString(key, ""));
        }
        for (String key : new String[]{"cacheBitrate", "bytes", "cueTrackNo", "cueOffsetMs", "cueDurationMs", "radioId", "radioProgramId"}) if (value.has(key)) result.put(key, value.optLong(key));
        if (value.has("cacheLossless")) result.put("cacheLossless", value.optBoolean("cacheLossless"));
        if (value.has("neteaseId")) result.put("neteaseId", value.optLong("neteaseId"));
        if (value.optBoolean("guestCatalog")) result.put("guestCatalog", true);
        if (value.optBoolean("manualLocalAudio")) result.put("manualLocalAudio", true);
        if (value.optBoolean("matchedLocalAudio")) result.put("matchedLocalAudio", true);
        if (value.has("cached")) result.put("cached", value.optBoolean("cached"));
        if (value.has("offlineOnly")) result.put("offlineOnly", value.optBoolean("offlineOnly"));
        if (value.has("onlineOnly")) result.put("onlineOnly", value.optBoolean("onlineOnly"));
        if (value.has("missingLocal")) result.put("missingLocal", value.optBoolean("missingLocal"));
        for (String field : new String[]{"pluginId", "pluginTrackId", "pluginAccountScope", "pluginSourceMethod", "pluginPlaylistOwner", "trackFingerprint"}) if (value.has(field)) result.put(field,value.optString(field));
        for (String field : new String[]{"pluginSourceContext", "pluginTrack", "pluginPlaylistContext"}) if (value.optJSONObject(field)!=null) result.put(field,value.optJSONObject(field));
        return result;
    }

    private static String message(Exception error, String fallback) {
        return error.getMessage() == null || error.getMessage().isEmpty() ? fallback : error.getMessage();
    }

    private static String qrPngData(String value) throws Exception {
        BitMatrix matrix = new QRCodeWriter().encode(value, BarcodeFormat.QR_CODE, 640, 640);
        Bitmap bitmap = Bitmap.createBitmap(640, 640, Bitmap.Config.ARGB_8888);
        int[] pixels = new int[640 * 640];
        for (int y = 0; y < 640; y++) {
            for (int x = 0; x < 640; x++) pixels[y * 640 + x] = matrix.get(x, y) ? Color.BLACK : Color.WHITE;
        }
        bitmap.setPixels(pixels, 0, 640, 0, 0, 640, 640);
        try (ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)) throw new java.io.IOException("二维码图片编码失败");
            return "data:image/png;base64," + Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
        } finally {
            bitmap.recycle();
        }
    }

    @Override protected void handleOnDestroy() {
        playbackTrack.clear();
        homeReads.close();
        libraryReads.close();
        if (connectivity != null) connectivity.close();
        synchronized (pendingBackupImports) {
            for (PendingBackupImport item : pendingBackupImports.values()) releasePendingBackupImport(getContext(), item);
            pendingBackupImports.clear();
        }
        connectivity = null;
        pendingPrivateExport = null;
        libraryTasks.close();
        if (playlistImports != null) playlistImports.clearPending();
        synchronized (this) { if (appUpdates != null) appUpdates.close(); }
        invalidateQrSessions();
        suggestionWorker.shutdownNow();
        readWorker.shutdownNow();
        worker.shutdownNow();
        playbackWorker.shutdownNow();
        pluginWorker.shutdownNow();
        super.handleOnDestroy();
    }
}
