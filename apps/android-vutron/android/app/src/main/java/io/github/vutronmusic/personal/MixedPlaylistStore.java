package io.github.vutronmusic.personal;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Device-owned references, never remote playlist mutations or copies of audio. */
final class MixedPlaylistStore {
    static final Object LOCK = new Object();
    private static final int MAX_PLAYLISTS = 250, MAX_TRACKS = 20000, MAX_BYTES = 32 * 1024 * 1024;
    private static final String[] TRACK_FIELDS = {"id", "name", "artists", "album", "duration", "picUrl", "picLocalUri",
            "source", "neteaseId", "onlineOnly", "localUri", "localPath", "localFolderId", "localPlaylistId", "localEntryKey",
            "localFileName", "trackVolumeKey", "cueTrackNo", "cueOffsetMs", "cueDurationMs", "cueTitle", "cuePerformer", "cueAlbum",
            "pluginId", "pluginAccountScope", "pluginTrackId", "pluginSourceContext", "trackFingerprint",
            "mixedSourceKind", "mixedLocalFingerprint", "mixedNeedsSourceContext", "radioId", "radioProgramId"};
    private MixedPlaylistStore() { }
    static File file(Context c) { return new File(c.getFilesDir(), "mixed-playlists.json"); }
    static void retainArtwork(Context context, PlaylistArtwork artwork) throws Exception {
        JSONArray lists = load(context).getJSONArray("playlists");
        for (int i = 0; i < lists.length() && !artwork.empty(); i++) {
            JSONArray entries = lists.getJSONObject(i).getJSONArray("entries");
            for (int j = 0; j < entries.length(); j++) artwork.retainTrack(context, entries.getJSONObject(j).getJSONObject("track"));
        }
    }
    private static JSONObject load(Context c) throws Exception {
        File f = file(c);
        if (!f.isFile()) return new JSONObject().put("format", 1).put("playlists", new JSONArray());
        if (f.length() > MAX_BYTES) throw new Failure("MIXED_LIMIT");
        try (FileInputStream in = new FileInputStream(f)) {
            JSONObject result = LibraryBackup.readStore(in);
            if (result.optInt("format") != 1 || result.optJSONArray("playlists") == null) throw new Failure("MIXED_FORMAT");
            return result;
        }
    }
    private static void save(Context c, JSONObject data) throws Exception {
        JSONArray lists = data.getJSONArray("playlists"); int count = 0, coverChars = 0;
        for (int i = 0; i < lists.length(); i++) {
            count += lists.getJSONObject(i).getJSONArray("entries").length();
            coverChars += lists.getJSONObject(i).optString("customCover").length();
        }
        if (coverChars > PlaylistCoverImage.MAX_TOTAL_CHARS) throw new IOException("COVER_LIMIT");
        byte[] bytes = data.toString().getBytes(StandardCharsets.UTF_8);
        if (lists.length() > MAX_PLAYLISTS || count > MAX_TRACKS || bytes.length > MAX_BYTES) throw new Failure("MIXED_LIMIT");
        LibraryFiles.writeBytes(file(c), bytes);
    }
    private static JSONObject find(JSONObject data, String id) throws Exception {
        JSONArray lists = data.getJSONArray("playlists");
        for (int i = 0; i < lists.length(); i++) if (id.equals(lists.getJSONObject(i).optString("id"))) return lists.getJSONObject(i);
        throw new Failure("MIXED_NOT_FOUND");
    }
    static JSONObject header(JSONObject list) throws Exception {
        JSONObject result = new JSONObject().put("id", list.getString("id")).put("name", list.getString("name"))
                .put("description", list.optString("description")).put("revision", list.getLong("revision"))
                .put("createTime", list.getLong("createTime")).put("updatedAt", list.getLong("updatedAt"))
                .put("sortMode", list.optString("sortMode", "custom")).put("sortDescending", list.optBoolean("sortDescending"))
                .put("trackCount", list.getJSONArray("entries").length());
        String custom = list.optString("customCover");
        result.put("coverUrl", custom).put("customCover", !custom.isEmpty());
        if (!custom.isEmpty()) return result;
        JSONArray entries = list.getJSONArray("entries");
        for (int i = 0; i < entries.length(); i++) {
            JSONObject track = entries.getJSONObject(i).getJSONObject("track");
            String cover = track.optString("picLocalUri");
            if (!PlaylistCoverImage.hasAutomaticArtwork(cover)) cover = track.optString("picUrl");
            if (!PlaylistCoverImage.hasAutomaticArtwork(cover)) continue;
            result.put("coverUrl", cover);
            if (PluginMedia.isPlugin(track)) result.put("coverPluginId", track.optString("pluginId"))
                    .put("coverAccountScope", track.optString("pluginAccountScope"))
                    .put("coverSourceContext", track.optJSONObject("pluginSourceContext"));
            break;
        }
        return result;
    }
    static JSONArray list(Context c) throws Exception {
        synchronized (LOCK) {
            JSONArray out = new JSONArray(), lists = load(c).getJSONArray("playlists");
            for (int i = 0; i < lists.length(); i++) out.put(header(lists.getJSONObject(i)));
            return out;
        }
    }
    static JSONObject page(Context c, String id, int offset, int limit, long revision) throws Exception {
        final JSONObject list;
        synchronized (LOCK) { list = find(load(c), id); }
        if (revision > 0 && revision != list.getLong("revision")) throw new Failure("MIXED_CONFLICT");
        JSONArray entries = orderedEntries(list), tracks = new JSONArray();
        offset = Math.max(0, Math.min(offset, entries.length())); limit = Math.max(1, Math.min(limit, 200));
        Map<String, JSONObject> local = localIndexIfNeeded(c, entries);
        Map<String, String> accounts = new HashMap<>();
        int end = Math.min(entries.length(), offset + limit);
        for (int i = offset; i < end; i++) tracks.put(decorate(c, list, entries.getJSONObject(i), local, accounts));
        return new JSONObject().put("playlist", header(list)).put("tracks", tracks).put("offset", offset)
                .put("nextOffset", end).put("hasMore", end < entries.length());
    }
    private static final Set<String> SORT_MODES = Set.of("custom", "title", "artist", "album", "duration", "added", "source");

    /** Sort the whole collection before paging; the saved drag order remains intact. */
    private static JSONArray orderedEntries(JSONObject list) throws Exception {
        JSONArray entries = list.getJSONArray("entries");
        String mode = list.optString("sortMode", "custom");
        if ("custom".equals(mode)) return entries;
        if (!SORT_MODES.contains(mode)) throw new Failure("MIXED_INVALID_ORDER");
        List<JSONObject> ordered = new ArrayList<>();
        for (int i = 0; i < entries.length(); i++) ordered.add(entries.getJSONObject(i));
        java.text.Collator collator = java.text.Collator.getInstance(Locale.CHINA);
        collator.setStrength(java.text.Collator.SECONDARY);
        Comparator<JSONObject> compare = (a, b) -> {
            if ("added".equals(mode)) return Long.compare(a.optLong("addedAt"), b.optLong("addedAt"));
            JSONObject ta = a.optJSONObject("track"), tb = b.optJSONObject("track");
            if ("duration".equals(mode)) return Long.compare(ta.optLong("duration"), tb.optLong("duration"));
            return collator.compare(sortText(ta, mode), sortText(tb, mode));
        };
        ordered.sort(list.optBoolean("sortDescending") ? compare.reversed() : compare);
        return new JSONArray(ordered);
    }
    private static String sortText(JSONObject track, String mode) {
        return switch (mode) {
            case "title" -> track.optString("name");
            case "artist" -> String.valueOf(track.optJSONArray("artists"));
            case "album" -> track.optString("album");
            case "source" -> track.optString("pluginId", track.optString("mixedSourceKind"));
            default -> "";
        };
    }
    /** Normalize outside LOCK: plugin registry locks must never be nested below the library lock. */
    static JSONArray inputs(Context c, JSONArray input) throws Exception {
        if (input == null || input.length() > MAX_TRACKS) throw new Failure("MIXED_INVALID_TRACK");
        JSONArray rows = new JSONArray(); long size = 0;
        for (int i = 0; i < input.length(); i++) {
            JSONObject item = input.getJSONObject(i), track = item.getJSONObject("track");
            if ("plugin".equals(item.optString("kind"))) {
                String plugin = item.getString("pluginId"), scope = item.getString("accountScope");
                if (!track.optString("pluginId", plugin).isEmpty() && !plugin.equals(track.optString("pluginId", plugin))) throw new Failure("MIXED_SOURCE_MISMATCH");
                AndroidPluginManager.requireEnabled(c, plugin);
                if (!scope.equals(AndroidPluginManager.accountScope(c, plugin))) throw new Failure("MIXED_ACCOUNT_CHANGED");
                track = PluginTrackAdapter.track(plugin, track, scope);
            } else if (!"track".equals(item.optString("kind"))) throw new Failure("MIXED_INVALID_TRACK");
            JSONObject safe = cleanTrack(track);
            size += safe.toString().getBytes(StandardCharsets.UTF_8).length;
            if (size > MAX_BYTES) throw new Failure("MIXED_LIMIT");
            if (PluginMedia.isPlugin(safe)) {
                AndroidPluginManager.requireEnabled(c, safe.getString("pluginId"));
                if (!safe.optString("pluginAccountScope").equals(AndroidPluginManager.accountScope(c, safe.getString("pluginId"))))
                    throw new Failure("MIXED_ACCOUNT_CHANGED");
            }
            rows.put(safe);
        }
        return rows;
    }
    private static JSONObject cleanTrack(JSONObject value) throws Exception {
        JSONObject track = new JSONObject();
        for (String field : TRACK_FIELDS) if (value.has(field)) track.put(field, value.get(field));
        long id = track.optLong("id");
        if (!(track.opt("id") instanceof Number) || track.optDouble("id") != id || id <= 0 || id > 9007199254740991L || track.optString("name").length() > 2048
                || track.toString().length() > 65536) throw new Failure("MIXED_INVALID_TRACK");
        if (PluginMedia.isPlugin(track)) {
            if (!track.optString("pluginAccountScope").matches("[a-f0-9]{64}")) throw new Failure("MIXED_INVALID_TRACK");
            if ("plugin-snapshot".equals(track.optString("source"))) {
                if (PluginPlaylistCache.audioFingerprint(track).isEmpty()) throw new Failure("MIXED_INVALID_TRACK");
            } else {
                long expected = PluginTrackAdapter.id(track.getString("pluginId"), track.getString("pluginAccountScope") + "\0" + track.getString("pluginTrackId"));
                if (id != expected) throw new Failure("MIXED_INVALID_TRACK");
                if (track.optJSONObject("pluginSourceContext") == null) track.put("mixedNeedsSourceContext", true);
                else {
                    track.remove("mixedNeedsSourceContext");
                    JSONArray artists = track.optJSONArray("artists"), names = new JSONArray();
                    for (int i = 0; artists != null && i < artists.length(); i++) names.put(new JSONObject().put("name", artists.optString(i)));
                    track.put("pluginTrack", new JSONObject().put("id", track.getString("pluginTrackId"))
                            .put("name", track.optString("name")).put("artists", names).put("duration", track.optLong("duration"))
                            .put("album", new JSONObject().put("name", track.optString("album")))
                            .put("picUrl", track.optString("picUrl")).put("sourceContext", track.getJSONObject("pluginSourceContext")));
                }
            }
            track.put("mixedSourceKind", "plugin");
            // Plugin files/stream URLs are resolved by their source at playback time.
            track.remove("localUri"); track.remove("localPath");
        } else if (!track.optBoolean("onlineOnly") && ("local".equals(track.optString("mixedSourceKind")) || !"cache".equals(track.optString("source"))
                && (!LocalLibraryIds.uri(track).isEmpty() || track.has("localEntryKey")))) {
            track.put("mixedSourceKind", "local").put("mixedLocalFingerprint", LibraryBackup.fingerprint(track));
        } else {
            if (track.optBoolean("onlineOnly") && track.optLong("neteaseId") > 0) track.put("id", track.getLong("neteaseId"));
            track.put("mixedSourceKind", "netease");
            track.remove("localUri"); track.remove("localPath"); track.remove("source");
        }
        return track;
    }
    private static String identity(JSONObject track) throws Exception {
        if (PluginMedia.isPlugin(track)) return "plugin:" + track.getString("pluginId") + ":" + track.getString("pluginAccountScope") + ":" + track.getLong("id");
        if ("local".equals(track.optString("mixedSourceKind"))) {
            String key = LocalLibraryIds.uri(track).isEmpty() ? track.getString("mixedLocalFingerprint") : LocalLibraryIds.key(track);
            return "local:" + LibraryBackup.digest(key);
        }
        return "netease:" + track.getLong("id");
    }
    static JSONObject mutate(Context c, JSONObject args, JSONArray prepared) throws Exception {
        synchronized (LOCK) {
            JSONObject data = load(c); JSONArray lists = data.getJSONArray("playlists");
            String action = args.getString("action"), id = args.optString("playlistId");
            JSONObject target;
            if ("create".equals(action)) {
                long now = System.currentTimeMillis();
                target = new JSONObject().put("id", "mixed:" + UUID.randomUUID()).put("name", name(args.getString("name")))
                        .put("description", description(args.optString("description"))).put("revision", 1)
                        .put("createTime", now).put("updatedAt", now).put("entries", new JSONArray());
                lists.put(target);
            } else {
                target = find(data, id);
                if (args.optLong("expectedRevision", -1) != target.getLong("revision")) throw new Failure("MIXED_CONFLICT");
            }
            String before = target.toString(); int added = 0, duplicates = 0;
            JSONArray entries = target.getJSONArray("entries");
            if ("create".equals(action) || "add".equals(action)) {
                Map<String, JSONObject> known = new HashMap<>();
                for (int i = 0; i < entries.length(); i++) known.put(entries.getJSONObject(i).getString("identity"), entries.getJSONObject(i));
                for (int i = 0; prepared != null && i < prepared.length(); i++) {
                    JSONObject track = prepared.getJSONObject(i); String key = identity(track);
                    JSONObject previous = known.get(key);
                    if (previous != null) {
                        duplicates++;
                        JSONObject oldTrack = previous.getJSONObject("track");
                        if ((oldTrack.optBoolean("mixedNeedsSourceContext") || "plugin-snapshot".equals(oldTrack.optString("source")))
                                && track.optJSONObject("pluginSourceContext") != null) previous.put("track", track);
                        continue;
                    }
                    JSONObject entry = new JSONObject().put("id", UUID.randomUUID().toString()).put("identity", key)
                            .put("track", track).put("addedAt", System.currentTimeMillis());
                    entries.put(entry); known.put(key, entry); added++;
                }
            } else if ("edit".equals(action)) {
                if (args.has("name")) target.put("name", name(args.getString("name")));
                if (args.has("description")) target.put("description", description(args.getString("description")));
            } else if ("sort".equals(action)) {
                String mode = args.getString("sortMode");
                if (!SORT_MODES.contains(mode)) throw new Failure("MIXED_INVALID_ORDER");
                boolean descending = !"custom".equals(mode) && args.optBoolean("descending");
                if (!mode.equals(target.optString("sortMode", "custom")) || descending != target.optBoolean("sortDescending"))
                    target.put("sortMode", mode).put("sortDescending", descending);
            } else if ("remove".equals(action) || "reorder".equals(action)) {
                JSONArray requested = args.getJSONArray("entryIds"), ordered = new JSONArray();
                Set<String> keys = new LinkedHashSet<>(); Map<String, JSONObject> known = new LinkedHashMap<>();
                for (int i = 0; i < entries.length(); i++) known.put(entries.getJSONObject(i).getString("id"), entries.getJSONObject(i));
                for (int i = 0; i < requested.length(); i++) {
                    String key = requested.getString(i);
                    if (!known.containsKey(key) || !keys.add(key)) throw new Failure("MIXED_INVALID_ORDER");
                }
                if ("reorder".equals(action)) {
                    if (keys.size() != known.size()) throw new Failure("MIXED_INVALID_ORDER");
                    for (String key : keys) ordered.put(known.get(key));
                    if (!"custom".equals(target.optString("sortMode", "custom")) || target.optBoolean("sortDescending"))
                        target.put("sortMode", "custom").put("sortDescending", false);
                } else for (Map.Entry<String, JSONObject> row : known.entrySet()) if (!keys.contains(row.getKey())) ordered.put(row.getValue());
                target.put("entries", ordered);
            } else if ("delete".equals(action)) {
                JSONArray kept = new JSONArray();
                for (int i = 0; i < lists.length(); i++) if (!id.equals(lists.getJSONObject(i).getString("id"))) kept.put(lists.getJSONObject(i));
                data.put("playlists", kept); save(c, data);
                return new JSONObject().put("changed", true).put("deletedPlaylistId", id);
            } else throw new Failure("MIXED_INVALID_ACTION");
            if (("create".equals(action) || "edit".equals(action)) && args.has("cover")) {
                String cover = PlaylistCoverImage.validate(args.getString("cover"));
                if (cover.isEmpty()) target.remove("customCover"); else target.put("customCover", cover);
            }
            boolean changed = "create".equals(action) || !before.equals(target.toString());
            if (changed) {
                if (!"create".equals(action)) target.put("revision", target.getLong("revision") + 1);
                target.put("updatedAt", System.currentTimeMillis()); save(c, data);
            }
            return new JSONObject().put("changed", changed).put("playlist", header(target)).put("added", added).put("duplicates", duplicates);
        }
    }
    private static String name(String value) throws Failure {
        if (value.trim().isEmpty() || value.length() > 200) throw new Failure("MIXED_INVALID_NAME");
        return value.trim();
    }
    private static String description(String value) throws Failure {
        if (value.length() > 4096) throw new Failure("MIXED_INVALID_NAME");
        return value;
    }
    private static Map<String, JSONObject> localIndexIfNeeded(Context c, JSONArray entries) throws Exception {
        boolean needs = false;
        for (int i = 0; i < entries.length(); i++) {
            JSONObject t = entries.getJSONObject(i).getJSONObject("track");
            if ("local".equals(t.optString("mixedSourceKind"))) { needs = true; break; }
        }
        Map<String, JSONObject> result = new HashMap<>();
        if (needs) {
            JSONArray tracks = LibraryBackup.allTracks(c);
            for (int i = 0; i < tracks.length(); i++) {
                JSONObject track = tracks.getJSONObject(i); String key = LibraryBackup.fingerprint(track);
                if (!LocalLibraryIds.uri(track).isEmpty()) result.put("uri:" + LocalLibraryIds.uri(track) + PlaybackSegment.suffix(track), track);
                if (!result.containsKey(key)) result.put(key, track);
                else if (result.get(key) != null && !LocalLibraryIds.uri(result.get(key)).equals(LocalLibraryIds.uri(track))) result.put(key, null);
            }
        }
        return result;
    }
    private static JSONObject decorate(Context c, JSONObject list, JSONObject entry, Map<String, JSONObject> local, Map<String, String> accounts) throws Exception {
        JSONObject track = new JSONObject(entry.getJSONObject("track").toString()); String availability = "available";
        if ("local".equals(track.optString("mixedSourceKind"))) {
            String uri = LocalLibraryIds.uri(track);
            JSONObject found = local.get(uri.isEmpty() ? track.optString("mixedLocalFingerprint") : "uri:" + uri + PlaybackSegment.suffix(track));
            if (found == null) { availability = "missing_local"; track.put("missingLocal", true); track.remove("localUri"); track.remove("localPath"); }
            else {
                JSONObject refreshed = new JSONObject(found.toString()).put("mixedSourceKind", "local");
                if (track.has("trackVolumeKey")) refreshed.put("trackVolumeKey", track.get("trackVolumeKey"));
                track = refreshed;
            }
        }
        if (PluginMedia.isPlugin(track)) {
            String plugin = track.getString("pluginId");
            if (!accounts.containsKey(plugin)) {
                try { AndroidPluginManager.requireEnabled(c, plugin); accounts.put(plugin, AndroidPluginManager.accountScope(c, plugin)); }
                catch (Exception unavailable) { accounts.put(plugin, ""); }
            }
            String account = accounts.get(plugin);
            if (account.isEmpty()) availability = "source_unavailable";
            else if (!account.equals(track.optString("pluginAccountScope"))) availability = "account_changed";
            else if (track.optBoolean("mixedNeedsSourceContext")) availability = "needs_relink";
            else if ("plugin-snapshot".equals(track.optString("source"))) availability = "cached_only";
        }
        return track.put("mixedPlaylistId", list.getString("id")).put("mixedEntryId", entry.getString("id"))
                .put("mixedAvailability", availability).put("playlistVolumeKey", list.getString("id"))
                .put("playlistVolumeName", list.getString("name")).put("playlistOrderScope", "mixed:device")
                .put("playlistOrderKey", list.getString("id"));
    }
    static JSONArray playback(Context c, String id, long revision) throws Exception {
        final JSONObject list;
        synchronized (LOCK) { list = find(load(c), id); }
        if (revision != list.getLong("revision")) throw new Failure("MIXED_CONFLICT");
        JSONArray entries = orderedEntries(list), out = new JSONArray();
        Map<String, JSONObject> local = localIndexIfNeeded(c, entries); Map<String, String> accounts = new HashMap<>();
        for (int i = 0; i < entries.length(); i++) out.put(decorate(c, list, entries.getJSONObject(i), local, accounts));
        return out;
    }
    static void requirePlayable(Context c, JSONObject track) throws Exception {
        if (track.optString("mixedPlaylistId").isEmpty()) return;
        if (PluginMedia.isPlugin(track)) {
            AndroidPluginManager.requireEnabled(c, track.getString("pluginId"));
            if (!track.optString("pluginAccountScope").equals(AndroidPluginManager.accountScope(c, track.getString("pluginId")))) throw new Failure("MIXED_ACCOUNT_CHANGED");
            if (track.optBoolean("mixedNeedsSourceContext")) throw new Failure("MIXED_NEEDS_RELINK");
        } else if ("local".equals(track.optString("mixedSourceKind"))) {
            String uri = LocalLibraryIds.uri(track); boolean found = false;
            if (!uri.isEmpty()) {
                JSONArray current = LibraryBackup.allTracks(c);
                for (int i = 0; i < current.length(); i++) if (LocalLibraryIds.same(track, current.getJSONObject(i))) { found = true; break; }
            }
            if (!found) throw new Failure("MIXED_MISSING_LOCAL");
        }
    }
    /** Opaque plugin contexts can contain credentials. Export IDs only; relink them after restore. */
    static JSONArray backup(Context c) throws Exception {
        JSONArray result;
        synchronized (LOCK) { result = load(c).getJSONArray("playlists"); }
        for (int i = 0; i < result.length(); i++) portablePlaylist(result.getJSONObject(i));
        return result;
    }
    private static void portablePlaylist(JSONObject list) throws Exception {
        list.remove("backupKey");
        JSONArray entries = list.getJSONArray("entries");
        for (int j = 0; j < entries.length(); j++) {
            JSONObject entry = entries.getJSONObject(j), track = entry.getJSONObject("track");
            JSONObject portable = LibraryBackup.portableTrack(track);
            portable.put("id", track.getLong("id")).put("mixedSourceKind", track.getString("mixedSourceKind"));
            if ("local".equals(track.optString("mixedSourceKind"))) {
                portable.put("localFileName", portable.optString("fileName")).put("mixedLocalFingerprint", LibraryBackup.fingerprint(track));
            } else if (PluginMedia.isPlugin(track)) {
                for (String key : new String[]{"pluginId", "pluginAccountScope", "pluginTrackId", "source", "trackFingerprint"}) if (track.has(key)) portable.put(key, track.get(key));
                if (!"plugin-snapshot".equals(track.optString("source"))) portable.put("mixedNeedsSourceContext", true);
            }
            entry.put("track", portable); entry.remove("identity");
        }
    }
    static JSONArray validateBackup(JSONArray input) throws Exception {
        if (input == null || input.length() > MAX_PLAYLISTS) throw new Failure("MIXED_FORMAT");
        JSONArray out = new JSONArray(); int total = 0, coverChars = 0; Set<String> ids = new HashSet<>();
        for (int i = 0; i < input.length(); i++) {
            JSONObject row = input.getJSONObject(i); String id = row.getString("id");
            if (!id.matches("mixed:[a-f0-9-]{36}") || !ids.add(id)) throw new Failure("MIXED_FORMAT");
            String sortMode = row.optString("sortMode", "custom");
            if (!SORT_MODES.contains(sortMode)) throw new Failure("MIXED_FORMAT");
            JSONArray incoming = row.getJSONArray("entries"), entries = new JSONArray(); Set<String> seen = new HashSet<>();
            if ((total += incoming.length()) > MAX_TRACKS) throw new Failure("MIXED_LIMIT");
            for (int j = 0; j < incoming.length(); j++) {
                JSONObject item = incoming.getJSONObject(j); String key = item.getString("id");
                if (!key.matches("[a-f0-9-]{36}") || !seen.add(key)) throw new Failure("MIXED_FORMAT");
                JSONObject raw = item.getJSONObject("track"), portable = LibraryBackup.portableTrack(raw);
                for (String field : new String[]{"id", "mixedSourceKind", "pluginId", "pluginAccountScope", "pluginTrackId", "trackFingerprint"}) if (raw.has(field)) portable.put(field, raw.get(field));
                if ("plugin-snapshot".equals(raw.optString("source"))) portable.put("source", "plugin-snapshot");
                portable.put("localFileName", portable.optString("fileName"));
                JSONObject track = cleanTrack(portable);
                entries.put(new JSONObject().put("id", key).put("identity", identity(track)).put("track", track).put("addedAt", Math.max(0, item.optLong("addedAt"))));
            }
            String cover = PlaylistCoverImage.validate(row.optString("customCover"));
            coverChars += cover.length(); if (coverChars > PlaylistCoverImage.MAX_TOTAL_CHARS) throw new IOException("COVER_LIMIT");
            JSONObject cleaned = new JSONObject().put("id", id).put("name", name(row.getString("name"))).put("description", description(row.optString("description")))
                    .put("revision", 1).put("createTime", Math.max(0, row.optLong("createTime")))
                    .put("sortMode", sortMode).put("sortDescending", !"custom".equals(sortMode) && row.optBoolean("sortDescending"))
                    .put("updatedAt", Math.max(0, row.optLong("updatedAt"))).put("entries", entries);
            if (!cover.isEmpty()) cleaned.put("customCover", cover);
            out.put(cleaned);
        }
        return out;
    }
    static int restore(Context c, JSONArray incoming, BackupRestoreTransaction transaction) throws Exception {
        // Caller holds LOCK through the enclosing restore transaction and rollback.
        JSONObject data = load(c); JSONArray lists = data.getJSONArray("playlists");
        Map<String, JSONObject> ids = new HashMap<>(); Set<String> imported = new HashSet<>();
        for (int i = 0; i < lists.length(); i++) {
            JSONObject row = lists.getJSONObject(i); ids.put(row.getString("id"), row); imported.add(row.optString("backupKey"));
        }
        int added = 0;
        for (int i = 0; i < incoming.length(); i++) {
            JSONObject row = new JSONObject(incoming.getJSONObject(i).toString()); String key = LibraryBackup.digest(row.toString());
            if (imported.contains(key)) continue;
            JSONObject existing = ids.get(row.getString("id"));
            if (existing != null) {
                JSONObject copy = new JSONObject(existing.toString()); portablePlaylist(copy);
                JSONObject normalized = validateBackup(new JSONArray().put(copy)).getJSONObject(0);
                if (key.equals(LibraryBackup.digest(normalized.toString()))) continue;
                // Keep both revisions: never overwrite edits made since a backup was exported.
                row.put("id", "mixed:" + UUID.randomUUID());
            }
            row.put("backupKey", key); lists.put(row); ids.put(row.getString("id"), row); imported.add(key); added++;
        }
        if (added > 0) { transaction.beforeFile(file(c)); save(c, data); }
        return added;
    }
    static final class Failure extends IOException { Failure(String code) { super(code); } }
}
