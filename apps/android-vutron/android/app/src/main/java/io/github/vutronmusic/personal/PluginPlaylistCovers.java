package io.github.vutronmusic.personal;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.Iterator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Local overrides for every provider, including read-only favourites. Never a remote write. */
final class PluginPlaylistCovers {
    static final Object LOCK = new Object();
    private PluginPlaylistCovers() { }
    static File file(Context c) { return new File(c.getFilesDir(), "plugin-playlist-covers.json"); }
    private static JSONObject load(Context c) throws Exception { return load(file(c)); }
    private static JSONObject load(File file) throws Exception {
        if (!file.isFile()) return new JSONObject();
        if (file.length() > 4 * 1024 * 1024) throw new IOException("COVER_LIMIT");
        try (FileInputStream input = new FileInputStream(file)) { return LibraryBackup.readStore(input); }
    }
    static String key(String plugin, String scope, String playlist) throws Exception {
        AndroidPluginManager.identity(plugin);
        if (!scope.matches("[a-f0-9]{64}") || playlist.isBlank() || playlist.length() > 2048)
            throw new IOException("COVER_INVALID_TARGET");
        return LibraryBackup.digest(plugin + "\0" + scope + "\0" + playlist);
    }
    static JSONObject snapshot(Context c) throws Exception { synchronized (LOCK) { return validate(load(c)); } }
    static JSONObject validate(JSONObject source) throws Exception {
        JSONObject result = new JSONObject(); int size = 0;
        if (source.length() > 250) throw new IOException("COVER_LIMIT");
        for (Iterator<String> it = source.keys(); it.hasNext();) {
            String id = it.next(); JSONObject row = source.getJSONObject(id);
            String plugin = row.getString("pluginId"), scope = row.getString("accountScope"), playlist = row.getString("playlistId");
            String cover = PlaylistCoverImage.validate(row.getString("cover"));
            if (!key(plugin, scope, playlist).equals(id) || cover.isEmpty()) throw new IOException("COVER_INVALID_TARGET");
            size += cover.length(); if (size > PlaylistCoverImage.MAX_TOTAL_CHARS) throw new IOException("COVER_LIMIT");
            result.put(id, new JSONObject().put("pluginId", plugin).put("accountScope", scope).put("playlistId", playlist).put("cover", cover));
        }
        return result;
    }
    static boolean set(Context c, String plugin, String scope, String playlist, String cover) throws Exception {
        return set(file(c), plugin, scope, playlist, cover);
    }
    static boolean set(File file, String plugin, String scope, String playlist, String cover) throws Exception {
        String id = key(plugin, scope, playlist), clean = PlaylistCoverImage.validate(cover);
        synchronized (LOCK) {
            JSONObject data = load(file), old = data.optJSONObject(id);
            if (clean.equals(old == null ? "" : old.optString("cover"))) return false;
            if (clean.isEmpty()) data.remove(id);
            else data.put(id, new JSONObject().put("pluginId", plugin).put("accountScope", scope).put("playlistId", playlist).put("cover", clean));
            LibraryFiles.writeJson(file, validate(data)); return true;
        }
    }
    static JSONArray restore(Context c, JSONObject incoming, BackupRestoreTransaction transaction) throws Exception {
        return restore(file(c), incoming, transaction);
    }
    static JSONArray restore(File file, JSONObject incoming, BackupRestoreTransaction transaction) throws Exception {
        JSONObject current = load(file); JSONArray changes = new JSONArray();
        for (Iterator<String> it = incoming.keys(); it.hasNext();) {
            String key = it.next();
            if (!current.has(key)) { current.put(key, incoming.get(key)); changes.put(incoming.getJSONObject(key)); }
        }
        if (changes.length() > 0) { JSONObject safe = validate(current); transaction.beforeFile(file); LibraryFiles.writeJson(file, safe); }
        return changes;
    }
    static void decorate(JSONObject covers, String plugin, String scope, JSONObject item, boolean detail) throws Exception {
        if (item == null || !item.has("id")) return;
        String automatic = item.optString("picUrl"); JSONObject artworkContext = item.optJSONObject("sourceContext");
        if (!PlaylistCoverImage.hasAutomaticArtwork(automatic)) automatic = "";
        if (automatic.isEmpty() && detail) {
            JSONArray tracks = item.optJSONArray("tracks"); if (tracks == null) tracks = item.optJSONArray("songs");
            for (int i = 0; tracks != null && i < tracks.length(); i++) {
                JSONObject track = tracks.optJSONObject(i);
                if (track != null && PlaylistCoverImage.hasAutomaticArtwork(track.optString("picUrl"))) {
                    automatic = track.getString("picUrl"); artworkContext = track.optJSONObject("sourceContext"); break;
                }
            }
        }
        JSONObject row = covers.optJSONObject(key(plugin, scope, String.valueOf(item.get("id"))));
        item.put("automaticPicUrl", automatic).put("customCover", row != null).put("coverAccountScope", scope)
                .put("picUrl", row == null ? automatic : row.getString("cover"))
                .put("coverSourceContext", artworkContext == null ? new JSONObject() : artworkContext);
    }
    static void decorateResult(Context c, String plugin, String scope, String method, JSONObject params, JSONObject result) throws Exception {
        if (!playlistResult(method, params)) return;
        decorateResult(snapshot(c), plugin, scope, method, params, result);
    }
    private static boolean playlistResult(String method, JSONObject params) {
        return java.util.Set.of("getPlaylistDetail", "userPlaylist", "getRecommendPlaylist", "getCategoryPlaylist", "rankList").contains(method)
                || "search".equals(method) && "playlists".equals(params.optString("tab"));
    }
    static void decorateResult(JSONObject covers, String plugin, String scope, String method, JSONObject params, JSONObject result) throws Exception {
        if (result.optInt("code") != 200) return;
        if (!playlistResult(method, params)) return;
        boolean detail = "getPlaylistDetail".equals(method);
        if (detail) decorate(covers, plugin, scope, result.optJSONObject("data"), true);
        else {
            JSONArray rows = result.optJSONArray("playlists"); if (rows == null) rows = result.optJSONArray("data");
            for (int i = 0; rows != null && i < rows.length(); i++) decorate(covers, plugin, scope, rows.optJSONObject(i), false);
            decorate(covers, plugin, scope, result.optJSONObject("liked"), false);
        }
    }
    static void decorateCached(JSONObject covers, List<JSONObject> headers) throws Exception {
        Map<String, String> images = new HashMap<>();
        for (Iterator<String> it = covers.keys(); it.hasNext();) {
            JSONObject row = covers.getJSONObject(it.next());
            images.put(PluginPlaylistCache.key(row.getString("pluginId"), row.getString("accountScope"), row.getString("playlistId")), row.getString("cover"));
        }
        for (JSONObject header : headers) {
            String cover = images.get(header.optString("pluginCacheKey"));
            if (cover != null) header.put("coverLocalUri", cover);
        }
    }
}
