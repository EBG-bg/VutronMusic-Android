package io.github.vutronmusic.personal;

import com.getcapacitor.JSObject;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.UUID;
import java.util.function.Function;

/** One WebView's current track. Keep the existing preference string, not a parsed queue.
 * Older callers without a revision always get the full track. */
final class PlaybackTrackSnapshot {
    private long trackId, artworkVersion;
    private String raw, revision, cover, resolved;
    private boolean offline;

    synchronized void clear() {
        raw = revision = cover = resolved = null;
        trackId = 0;
    }

    synchronized void attach(JSObject state, long id, String source, String knownRevision,
                             long images, boolean localOnly, Function<String, String> resolve) {
        if (id <= 0 || source == null || source.isEmpty()) { clear(); return; }
        boolean same = id == trackId && source.equals(raw);
        String location = resolved;
        if (same && !cover.isEmpty() && (images != artworkVersion || offline != localOnly))
            location = resolve.apply(cover);
        if (same && revision.equals(knownRevision) && resolved.equals(location)) {
            artworkVersion = images;
            offline = localOnly;
            state.put("trackRevision", revision);
            return;
        }

        JSONObject row;
        try { row = new JSONObject(source); }
        catch (JSONException malformed) { clear(); return; }
        if (row.optLong("id") != id) { clear(); return; }
        JSObject track = VutronMusicPlugin.track(row);
        if (!same) {
            String url = PluginMedia.isPlugin(row) ? "" : track.optString("picUrl");
            location = url.isEmpty() ? "" : resolve.apply(url);
            cover = url;
        }
        if (!location.isEmpty()) track.put("picLocalUri", location);
        if (!same || !location.equals(resolved)) revision = UUID.randomUUID().toString();
        trackId = id;
        raw = source;
        resolved = location;
        artworkVersion = images;
        offline = localOnly;
        state.put("trackRevision", revision).put("track", track);
    }
}
