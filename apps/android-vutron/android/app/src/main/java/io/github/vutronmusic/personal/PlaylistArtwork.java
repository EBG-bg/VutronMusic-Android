package io.github.vutronmusic.personal;

import android.content.Context;
import android.util.JsonReader;
import android.util.JsonToken;
import android.util.Log;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/** A single offline deletion. Only artwork identified by the removed snapshot is eligible. */
final class PlaylistArtwork {
    private final Map<String, Set<String>> urls = new HashMap<>();
    private final Set<String> pluginImages = new HashSet<>();
    private final Set<String> localReferences = new HashSet<>();

    void collect(String source) {
        String normalized = ArtworkSource.requestUrl(source);
        if (!normalized.isEmpty()) urls.computeIfAbsent(normalized, key -> new HashSet<>()).add(source.trim());
    }

    void retain(String source) {
        if (!urls.isEmpty()) urls.remove(ArtworkSource.requestUrl(source));
    }

    void pluginImage(JSONObject row, boolean collect) {
        String fingerprint = row.optString("coverFingerprint");
        if (collect) {
            if (fingerprint.matches("[a-f0-9]{64}")) pluginImages.add(fingerprint);
        } else pluginImages.remove(fingerprint);
    }

    boolean empty() { return urls.isEmpty() && pluginImages.isEmpty(); }

    Set<String> fingerprints() {
        Set<String> result = new HashSet<>(pluginImages);
        for (Map.Entry<String, Set<String>> entry : urls.entrySet()) {
            // Old versions keyed by the unmodified URL. Smaller CDN and derived files have distinct keys.
            for (String original : entry.getValue()) result.add(ArtworkCache.ownedFingerprint(original));
            String full = entry.getKey();
            result.add(ArtworkCache.ownedFingerprint(full));
            for (int size : new int[]{96, 192, 320}) {
                String thumbnail = ArtworkCache.thumbnailKey(full, size);
                if (thumbnail.isEmpty()) break;
                result.add(ArtworkCache.ownedFingerprint(ArtworkSource.requestUrl(full, size)));
                result.add(ArtworkCache.ownedFingerprint(thumbnail));
            }
        }
        result.removeAll(localReferences);
        return result;
    }

    private void retainLocal(String uri) {
        if (!uri.startsWith("file:") || !uri.endsWith(".img")) return;
        String name = uri.substring(uri.lastIndexOf('/') + 1);
        if (name.length() == 68) localReferences.add(name.substring(0, 64));
    }

    void retainTrack(Context context, JSONObject track) {
        if (track == null) return;
        retain(ArtworkSource.coverUrl(track));
        retainLocal(track.optString("picLocalUri"));
        retainLocal(track.optString("coverLocalUri"));
        if (!pluginImages.isEmpty()) {
            pluginImage(track, false);
            String plugin = track.optString("pluginId"), image = track.optString("picUrl");
            if (!plugin.isEmpty() && !image.isEmpty()) {
                String key = PluginArtwork.cacheKey(plugin, image, AndroidPluginManager.artworkRevision(context, plugin));
                pluginImages.remove(ArtworkCache.ownedFingerprint(key));
            }
        }
    }

    private void retainTracks(Context context, JSONArray rows) {
        for (int i = 0; rows != null && i < rows.length() && !empty(); i++) retainTrack(context, rows.optJSONObject(i));
    }

    /** Read real snapshots one at a time without materializing their entire tracks or provider metadata. */
    void scan(File file, boolean collect, int limit) throws IOException {
        if (file.length() <= 0 || file.length() > limit) throw new IOException("Invalid playlist snapshot size");
        try (JsonReader reader = new JsonReader(new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            if (reader.peek() != JsonToken.BEGIN_OBJECT) throw new IOException("Invalid playlist snapshot");
            scanValue(reader, collect, 0);
            if (reader.peek() != JsonToken.END_DOCUMENT) throw new IOException("Unexpected playlist data");
        } catch (IllegalStateException invalid) { throw new IOException("Unreadable playlist snapshot", invalid); }
    }

    private void scanValue(JsonReader reader, boolean collect, int depth) throws IOException {
        if (depth > 12) throw new IOException("Invalid playlist nesting");
        if (reader.peek() == JsonToken.BEGIN_ARRAY) {
            reader.beginArray();
            while (reader.hasNext()) scanValue(reader, collect, depth + 1);
            reader.endArray();
        } else if (reader.peek() == JsonToken.BEGIN_OBJECT) {
            reader.beginObject();
            while (reader.hasNext()) {
                String key = reader.nextName();
                switch (key) {
                    case "playlists", "visitedPlaylists", "tracks", "al", "album" -> scanValue(reader, collect, depth + 1);
                    case "picUrl", "coverImgUrl", "cover", "albumPicUrl" -> {
                        if (reader.peek() != JsonToken.STRING) reader.skipValue();
                        else if (collect) collect(reader.nextString());
                        else retain(reader.nextString());
                    }
                    case "picLocalUri", "coverLocalUri" -> {
                        if (!collect && reader.peek() == JsonToken.STRING) retainLocal(reader.nextString());
                        else reader.skipValue();
                    }
                    default -> {
                        // Legacy user indexes may contain an inline map of playlist IDs to tracks.
                        if (depth == 1 && !key.isEmpty() && Character.isDigit(key.charAt(0))) scanValue(reader, collect, depth + 1);
                        else reader.skipValue();
                    }
                }
            }
            reader.endObject();
        } else reader.skipValue();
    }

    /** Cached audio, the active queue, imports and device-owned mixed playlists can outlive their source. */
    void release(Context context) {
        if (empty()) return;
        try {
            for (JSONObject song : AudioCache.artworkTracks(context)) retainTrack(context, song);
            PlaybackQueue.Snapshot queue = PlaybackQueue.load(context);
            if (queue != null) { retainTracks(context, queue.songs); retainTracks(context, queue.upNext); }
            String current = context.getSharedPreferences("vutron_playback", Context.MODE_PRIVATE).getString("current_track", "");
            if (current != null && !current.isEmpty()) retainTrack(context, new JSONObject(current));
            if (!urls.isEmpty()) {
                File root = new File(context.getFilesDir(), "local-bundles");
                File[] bundles = root.listFiles(File::isDirectory);
                if (bundles == null && root.exists()) throw new IOException("Cannot inspect local playlists");
                if (bundles != null) for (File bundle : bundles) {
                    File manifest = new File(bundle, "manifest.json");
                    if (manifest.isFile()) scan(manifest, false, 4 * 1024 * 1024);
                }
            }
            if (empty()) return;
            synchronized (MixedPlaylistStore.LOCK) {
                MixedPlaylistStore.retainArtwork(context, this);
                ArtworkCache.release(context, fingerprints());
            }
        } catch (Exception unreadable) { keepUncertainImages(unreadable); }
    }

    static void keepUncertainImages(Exception failure) {
        Log.w("VutronPlaylistArtwork", "Unable to verify all artwork references, keeping cached images", failure);
    }
}
