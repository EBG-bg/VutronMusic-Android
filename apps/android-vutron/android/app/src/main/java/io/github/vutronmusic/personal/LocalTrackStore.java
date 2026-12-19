package io.github.vutronmusic.personal;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Persists the audio document URIs selected through Android's Storage Access Framework. */
final class LocalTrackStore {
    private static final String PREFS = "local_tracks";
    private static final String KEY = "tracks";

    private LocalTrackStore() { }

    static synchronized JSONArray load(Context context) {
        String raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "[]");
        try {
            return new JSONArray(raw);
        } catch (JSONException ignored) {
            return new JSONArray();
        }
    }

    static synchronized void save(Context context, JSONArray tracks) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(KEY, tracks == null ? "[]" : tracks.toString()).apply();
    }

    static synchronized void clear(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).apply();
    }

    static synchronized JSONArray loadFolderIndex(Context context) {
        String raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("folder_index", "[]");
        try { return new JSONArray(raw); }
        catch (JSONException e) { return new JSONArray(); }
    }

    static synchronized JSONArray saveFolderIndex(Context context, JSONArray songs) {
        return saveFolderIndex(context,songs,new java.util.HashSet<>(context.getSharedPreferences(PREFS,Context.MODE_PRIVATE)
                .getStringSet("folder_scan_failed_ids",java.util.Collections.emptySet())));
    }
    static synchronized void saveScan(Context context,FolderScanResult scan) {
        java.util.Set<String> failed=new java.util.HashSet<>(context.getSharedPreferences(PREFS,Context.MODE_PRIVATE)
                .getStringSet("folder_scan_failed_ids",java.util.Collections.emptySet()));
        failed.removeAll(scan.completed.keySet());
        for(int i=0;i<scan.warnings.length();i++) failed.add(scan.warnings.optJSONObject(i).optString("folderId"));
        saveFolderIndex(context,scan.merge(loadFolderIndex(context)),failed);
    }
    private static JSONArray saveFolderIndex(Context context, JSONArray songs,java.util.Set<String> failed) {
        LibraryTaskRunner.checkCancelled();
        boolean complete=failed.isEmpty();
        JSONArray filtered = filterExcluded(songs, exclusions(context));
        android.content.SharedPreferences prefs=context.getSharedPreferences(PREFS,Context.MODE_PRIVATE);
        if (!prefs.edit().putString("folder_index", filtered.toString())
                .putLong("folder_index_updated_at",complete?System.currentTimeMillis():prefs.getLong("folder_index_updated_at",0))
                .putBoolean("folder_scan_incomplete",!complete).putLong("folder_scan_retry_after",complete?0:System.currentTimeMillis()+300000)
                .putStringSet("folder_scan_failed_ids",failed)
                .commit()) throw new IllegalStateException("本地索引保存失败");
        return filtered;
    }

    /** A CUE track shares its file URI with all other tracks on that disc. */
    static JSONArray combinedIndex(JSONArray folders, JSONArray selected) {
        JSONArray result = new JSONArray();
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (JSONArray source : new JSONArray[]{folders, selected}) {
            for (int i = 0; i < source.length(); i++) {
                JSONObject row = source.optJSONObject(i);
                if (row == null) continue;
                String uri = LocalLibraryIds.uri(row);
                String identity = uri.isEmpty() ? LocalLibraryIds.key(row) : uri + PlaybackSegment.suffix(row);
                if (seen.add(identity) || source == folders) result.put(row);
            }
        }
        return result;
    }

    static String exclusionKey(JSONObject track) { return track.optString("localFolderId") + "\n" + track.optString("localUri", track.optString("uri", track.optString("localPath"))) + PlaybackSegment.suffix(track); }
    static java.util.Set<String> exclusions(Context context) {
        return new java.util.HashSet<>(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getStringSet("excluded_tracks", java.util.Collections.emptySet()));
    }
    static JSONArray filterExcluded(JSONArray songs, java.util.Set<String> excluded) {
        JSONArray result = new JSONArray();
        for (int i = 0; i < songs.length(); i++) {
            JSONObject row = songs.optJSONObject(i);
            if (row != null && !excluded.contains(exclusionKey(row))) result.put(row);
        }
        return result;
    }
    static synchronized void exclude(Context context, JSONObject track) {
        excludeMany(context, java.util.Collections.singletonList(track));
    }
    static synchronized void excludeMany(Context context, java.util.List<JSONObject> tracks) {
        java.util.Set<String> excluded = exclusions(context); boolean changed = false;
        for (JSONObject track : tracks) changed |= excluded.add(exclusionKey(track));
        if (!changed) return;
        JSONArray folders = filterExcluded(loadFolderIndex(context), excluded);
        JSONArray selected = filterExcluded(load(context), excluded);
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putStringSet("excluded_tracks", excluded)
                .putString("folder_index", folders.toString()).putString(KEY, selected.toString()).commit()) throw new IllegalStateException("移除记录保存失败");
    }
    static synchronized void restoreExcluded(Context context) {
        if (exclusions(context).isEmpty()) return;
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove("excluded_tracks").commit()) throw new IllegalStateException("恢复记录保存失败");
    }
    static synchronized boolean restoreRecords(Context context, JSONArray records, boolean clearLegacy) throws Exception {
        java.util.Set<String> authorized = new java.util.HashSet<>(); JSONArray trees = LocalFolderStore.loadTreeUris(context);
        for (int i = 0; i < trees.length(); i++) authorized.add(LocalFolderStore.folderId(trees.getString(i)));
        RestoredIndex result = planRestore(loadFolderIndex(context), load(context), exclusions(context), authorized, records, clearLegacy);
        if (!result.changed) return false;
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putStringSet("excluded_tracks", result.excluded)
                .putString("folder_index", result.folders.toString()).putString(KEY, result.selected.toString()).commit()) throw new java.io.IOException("恢复曲目保存失败");
        return true;
    }
    static final class RestoredIndex {
        final JSONArray folders, selected; final java.util.Set<String> excluded; final boolean changed;
        RestoredIndex(JSONArray folders, JSONArray selected, java.util.Set<String> excluded, boolean changed) { this.folders = folders; this.selected = selected; this.excluded = excluded; this.changed = changed; }
    }
    static RestoredIndex planRestore(JSONArray currentFolders, JSONArray currentSelected, java.util.Set<String> previousExcluded,
            java.util.Set<String> authorized, JSONArray records, boolean clearLegacy) throws Exception {
        java.util.Set<String> excluded = new java.util.HashSet<>(previousExcluded); JSONArray folderRows = new JSONArray(), selectedRows = new JSONArray();
        boolean changed = clearLegacy && !excluded.isEmpty();
        for (int i = 0; i < records.length(); i++) {
            JSONObject item = records.getJSONObject(i), track = item.getJSONObject("track"), rows = item.getJSONObject("rows");
            if (!excluded.contains(exclusionKey(track))) continue;
            String folderId = track.optString("localFolderId");
            if (!folderId.isEmpty() && !authorized.contains(folderId)) throw new java.io.IOException("请先重新授权原本的本地文件夹");
            excluded.remove(exclusionKey(track)); changed = true;
            for (int j = 0; j < rows.getJSONArray("folders").length(); j++) folderRows.put(rows.getJSONArray("folders").getJSONObject(j));
            for (int j = 0; j < rows.getJSONArray("selected").length(); j++) selectedRows.put(rows.getJSONArray("selected").getJSONObject(j));
        }
        if (!changed) return new RestoredIndex(currentFolders, currentSelected, excluded, false);
        if (clearLegacy) excluded.clear();
        return new RestoredIndex(LocalRemovalRows.restore(currentFolders, folderRows, LocalTrackStore::exclusionKey),
                LocalRemovalRows.restore(currentSelected, selectedRows, LocalTrackStore::exclusionKey), excluded, true);
    }
    static synchronized void removeMatching(Context context, java.util.function.Predicate<JSONObject> removed) {
        JSONArray folders = keep(loadFolderIndex(context), removed), selected = keep(load(context), removed);
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("folder_index", folders.toString())
                .putString(KEY, selected.toString()).commit()) throw new IllegalStateException("本地曲目索引更新失败");
    }
    static JSONArray keep(JSONArray rows, java.util.function.Predicate<JSONObject> removed) {
        JSONArray kept = new JSONArray();
        for (int i = 0; i < rows.length(); i++) { JSONObject row = rows.optJSONObject(i); if (row != null && !removed.test(row)) kept.put(row); }
        return kept;
    }
    static synchronized void removeFolder(Context context, String folderId) {
        removeMatching(context, row -> folderId.equals(row.optString("localFolderId")));
        android.content.SharedPreferences prefs=context.getSharedPreferences(PREFS,Context.MODE_PRIVATE);
        java.util.Set<String> failed=new java.util.HashSet<>(prefs.getStringSet("folder_scan_failed_ids",java.util.Collections.emptySet()));
        failed.remove(folderId);
        prefs.edit().putStringSet("folder_scan_failed_ids",failed).putBoolean("folder_scan_incomplete",!failed.isEmpty())
                .putLong("folder_scan_retry_after",failed.isEmpty()?0:prefs.getLong("folder_scan_retry_after",0)).apply();
    }

    static synchronized boolean hasFolderIndex(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).contains("folder_index");
    }

    static synchronized long folderIndexUpdatedAt(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong("folder_index_updated_at", 0);
    }
}
