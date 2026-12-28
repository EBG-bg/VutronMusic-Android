package io.github.vutronmusic.personal;

import com.getcapacitor.JSObject;
import org.json.JSONObject;
import org.junit.Test;

import static org.junit.Assert.*;

public class PlaybackTrackSnapshotTest {
    private final PlaybackTrackSnapshot snapshot = new PlaybackTrackSnapshot();
    private int lookups;
    private String uri = "file://cached-art";
    private final String track = "{\"id\":18,\"name\":\"Album track\",\"picUrl\":\"https://fixture.invalid/18.jpg\",\"artists\":[\"A\",\"B\"]}";

    private JSObject sample(String row, String known, long generation, boolean offline) {
        JSObject result = new JSObject().put("trackId", 18);
        snapshot.attach(result, 18, row, known, generation, offline, url -> {
            assertEquals("https://fixture.invalid/18.jpg", url);
            lookups++;
            return uri;
        });
        return result;
    }

    @Test public void steadyProgressSendsTheTrackOnceAndOldClientsAlwaysReceiveIt() throws Exception {
        JSObject first = sample(track, "", 1, false);
        String revision = first.getString("trackRevision");
        assertNotNull(revision);
        assertEquals("file://cached-art", first.getJSONObject("track").getString("picLocalUri"));
        for (int i = 1; i <= 12; i++) {
            JSObject update = sample(new String(track), revision, 1, false);
            assertFalse(update.has("track"));
            assertEquals(revision, update.getString("trackRevision"));
        }
        assertEquals(1, lookups);
        assertTrue(sample(track, "", 1, false).has("track"));
        assertTrue(sample(track, null, 1, false).has("track"));
        assertTrue(sample(track, "old", 1, false).has("track"));
    }

    @Test public void cacheWritesAndOfflineTransitionsOnlyRepublishChangedArtwork() throws Exception {
        JSObject first = sample(track, null, 4, false);
        String initial = first.getString("trackRevision");
        assertFalse(sample(track, initial, 5, false).has("track"));
        assertEquals(2, lookups);
        uri = "file://new-art";
        JSObject changed = sample(track, initial, 6, false);
        assertNotEquals(initial, changed.getString("trackRevision"));
        assertEquals("file://new-art", changed.getJSONObject("track").getString("picLocalUri"));
        assertEquals("file://cached-art", first.getJSONObject("track").getString("picLocalUri"));
        uri = "";
        JSObject empty = sample(track, changed.getString("trackRevision"), 6, true);
        assertEquals("", empty.getJSONObject("track").getString("picLocalUri"));
        uri = "https://fixture.invalid/18.jpg";
        assertTrue(sample(track, empty.getString("trackRevision"), 6, false).has("track"));
        assertEquals(5, lookups);
    }

    @Test public void sameIdDoesNotShareAcrossAccountsAndPluginImagesBypassTheNativeCache() throws Exception {
        JSONObject plugin = new JSONObject(track).put("pluginId", "plugin").put("pluginTrackId", "t")
                .put("pluginAccountScope", "account-a").put("picLocalUri", "file://plugin");
        JSObject first = sample(plugin.toString(), "", 0, false);
        String revision = first.getString("trackRevision");
        assertFalse(sample(plugin.toString(), revision, 30, true).has("track"));
        plugin.put("pluginAccountScope", "account-b");
        JSObject changed = sample(plugin.toString(), revision, 31, true);
        assertNotEquals(revision, changed.getString("trackRevision"));
        assertEquals("account-b", changed.getJSONObject("track").getString("pluginAccountScope"));
        assertEquals("file://plugin", changed.getJSONObject("track").getString("picLocalUri"));
        assertEquals(0, lookups);
    }

    @Test public void stoppingInvalidRowsAndTornReadsNeverReuseStaleMetadata() throws Exception {
        for (String invalid : new String[] { null, "", "{broken", "{\"id\":19}" }) {
            String revision = sample(track, "", 0, false).getString("trackRevision");
            JSObject result = sample(invalid, revision, 0, false);
            assertFalse(result.has("track"));
            assertFalse(result.has("trackRevision"));
            assertTrue(sample(track, revision, 0, false).has("track"));
        }
        String revision = sample(track, "", 0, false).getString("trackRevision");
        snapshot.clear();
        assertNotEquals(revision, sample(track, revision, 0, false).getString("trackRevision"));
    }
}
