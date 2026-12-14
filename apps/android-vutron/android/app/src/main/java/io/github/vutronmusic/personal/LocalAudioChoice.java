package io.github.vutronmusic.personal;

import android.content.Context;
import java.io.IOException;
import org.json.JSONArray;
import org.json.JSONObject;

/** Device-only bindings. Neither raw paths nor provider contexts are stored here. */
final class LocalAudioChoice {
    private static final String PREFS = "local_audio_choices";
    private static final String[] CUE_FIELDS = {"cueUri", "cueTrackNo", "cueOffsetMs", "cueDurationMs",
            "cueTitle", "cuePerformer", "cueAlbum"};
    private static final String[] AUDIO_FIELDS = {"localUri", "localPath", "duration", "dt", "neteaseId"};
    private LocalAudioChoice() {}

    static String origin(Context context, JSONObject song) throws Exception {
        if (song == null || NeteaseRadioLibrary.isProgram(song)) throw new IOException("歌曲信息无效");
        String provider = song.optString("pluginId");
        if (!provider.isEmpty()) {
            String account = song.optString("pluginAccountScope");
            String id = song.optString("pluginTrackId");
            AndroidPluginManager.requireEnabled(context, provider);
            if (account.isEmpty() || id.isEmpty() || !account.equals(AndroidPluginManager.accountScope(context, provider)))
                throw new IOException("插件账号已变化");
            return AndroidPluginManager.digest("plugin\n" + provider + "\n" + account + "\n" + id);
        }
        return nativeKey(song, song.optBoolean("guestCatalog") ? 0 : PlaylistCache.cachedOwnerId(context));
    }

    private static boolean isFile(JSONObject song) {
        return !LocalLibraryIds.uri(song).isEmpty() && !song.optBoolean("cached") && !"cache".equals(song.optString("source"))
                && !song.optBoolean("matchedLocalAudio") && !song.optBoolean("manualLocalAudio");
    }

    static String nativeKey(JSONObject song, long owner) throws Exception {
        if (song.optBoolean("manualLocalAudio") && song.optString("originalLocalKey").matches("[0-9a-f]{64}"))
            return "file:" + song.getString("originalLocalKey");
        if (isFile(song)) return "file:" + LocalLibraryIds.key(song);
        Object value = song.opt("neteaseId");
        if (value == null || "0".equals(value.toString())) value = song.opt("id");
        long id;
        try { id = new java.math.BigDecimal(String.valueOf(value)).longValueExact(); }
        catch (NumberFormatException | ArithmeticException invalid) { throw new IOException("歌曲 ID 无效"); }
        if (id <= 0 || id > 9007199254740991L) throw new IOException("歌曲 ID 无效");
        return AndroidPluginManager.digest("netease\n" + owner + "\n" + id);
    }

    static String get(Context context, String target) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(target, "");
    }

    static void set(Context context, JSONObject origin, String target, String key) throws Exception {
        if (key == null || !key.isEmpty() && !key.matches("[0-9a-f]{64}")) throw new IOException("本机歌曲信息无效");
        if (!key.isEmpty() && find(context, key) == null) throw new IOException("文件不可用，请重新扫描本机音乐");
        if (!target.equals(origin(context, origin))) throw new IOException("歌曲或账号已变化");
        android.content.SharedPreferences.Editor editor = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        if (key.isEmpty()) editor.remove(target);
        else editor.putString(target, key).putBoolean("configured", true);
        if (!editor.commit()) throw new IOException("本机歌曲选择保存失败");
    }

    static JSONObject resolve(Context context, JSONObject original) throws Exception {
        if (NeteaseRadioLibrary.isProgram(original) || original.optBoolean("missingLocal")
                || "plugin-snapshot".equals(original.optString("source"))) return null;
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("configured", false)) return null;
        String target;
        try { target = origin(context, original); }
        catch (Exception invalidSource) { return null; }
        String key = get(context, target);
        if (key.isEmpty()) return null;
        JSONObject file = find(context, key);
        if (file == null) throw new PlaybackFailure.Reported("local_missing", "指定的本机歌曲已失效，请重新选择或恢复自动匹配");
        if (!target.equals(origin(context, original)) || !key.equals(get(context, target))) throw new IOException("本机歌曲选择已变化");
        return attach(original, file);
    }

    // The current track can outlive the queue. Never treat yesterday's selected URI
    // as the source of the recording when resolving a new playback request.
    static JSONObject restore(Context context, JSONObject song) throws Exception {
        if (!song.optBoolean("manualLocalAudio")) return song;
        JSONObject before = song.optJSONObject("audioBeforeChoice");
        String fileKey = song.optString("originalLocalKey");
        if (before == null && !fileKey.isEmpty()) {
            before = find(context, fileKey);
            if (before == null) throw new PlaybackFailure.Reported("local_missing", "原本机歌曲不可用，请重新扫描音乐文件夹");
        }
        for (String[] fields : new String[][]{AUDIO_FIELDS, CUE_FIELDS}) {
            for (String field : fields) {
                if (before != null && before.has(field)) song.put(field, before.get(field));
                else if (before != null || !"neteaseId".equals(field)) song.remove(field);
            }
        }
        song.remove("manualLocalAudio");
        song.remove("originalLocalKey");
        song.remove("audioBeforeChoice");
        return song;
    }

    static JSONObject attach(JSONObject original, JSONObject file) throws Exception {
        JSONObject song = new JSONObject(original.toString());
        JSONObject before = new JSONObject(original, AUDIO_FIELDS);
        for (String field : CUE_FIELDS) {
            if (original.has(field)) before.put(field, original.get(field));
            song.remove(field);
            if (file.has(field)) song.put(field, file.get(field));
        }
        long duration = file.optLong("cueDurationMs", file.optLong("duration", file.optLong("dt")));
        if (duration > 0) song.put("duration", duration).put("dt", duration);
        song.put("audioBeforeChoice", before);
        if (!PluginMedia.isPlugin(song)) {
            if (isFile(original)) song.put("originalLocalKey", LocalLibraryIds.key(original));
            else if (original.optLong("neteaseId") <= 0) song.put("neteaseId", original.optLong("id"));
        }
        song.remove("localPath");
        return song.put("localUri", LocalLibraryIds.uri(file)).put("manualLocalAudio", true)
                .put("playbackSource", "本地文件").put("playbackBitrate", 0).put("playbackFormat", "")
                .put("playbackLossless", false).put("playbackCached", false);
    }

    private static JSONObject find(Context context, String key) {
        for (int index = 0; index < 2; index++) {
            JSONArray rows = index == 0 ? LocalTrackStore.loadFolderIndex(context) : LocalTrackStore.load(context);
            for (int i = 0; i < rows.length(); i++) {
                JSONObject item = rows.optJSONObject(i);
                if (item == null || !key.equals(LocalLibraryIds.key(item))) continue;
                String uri = LocalLibraryIds.uri(item);
                if (LocalPlaybackResolver.readable(context, uri)) return item;
            }
        }
        return null;
    }
}
