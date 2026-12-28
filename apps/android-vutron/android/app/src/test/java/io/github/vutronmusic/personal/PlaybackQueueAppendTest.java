package io.github.vutronmusic.personal;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class PlaybackQueueAppendTest {
    @Test public void queueOwnsIncomingMetadataAndReusesUnchangedRowsAcrossEdits() throws Exception {
        java.util.concurrent.atomic.AtomicInteger encoded = new java.util.concurrent.atomic.AtomicInteger();
        JSONArray supplied = new JSONArray();
        for (int id = 1; id <= 1000; id++) {
            JSONObject row = new JSONObject() {
                @Override public String toString() { encoded.incrementAndGet(); return super.toString(); }
            };
            supplied.put(row.put("id", id).put("name", "歌曲 " + id)
                    .put("artists", new JSONArray().put("歌手"))
                    .put("pluginSourceContext", new JSONObject().put("track", new JSONObject()
                            .put("index", id).put("more", new JSONArray().put(JSONObject.NULL).put(1.25)))));
        }
        PlaybackQueue.Snapshot original = PlaybackQueue.create(supplied, 500);
        assertEquals("Preparing a queue should not encode each incoming row", 0, encoded.get());
        JSONObject external = supplied.getJSONObject(500);
        external.getJSONArray("artists").put("外部修改");
        external.getJSONObject("pluginSourceContext").getJSONObject("track").put("index", 42);
        assertEquals(1, original.current().getJSONArray("artists").length());
        JSONObject data = original.current().getJSONObject("pluginSourceContext").getJSONObject("track");
        assertEquals(501, data.getInt("index"));
        assertTrue(data.getJSONArray("more").isNull(0));
        assertEquals(1.25, data.getJSONArray("more").getDouble(1), 0.0);
        PlaybackQueue.Snapshot added = original.appendTail(track(1001)).appendNext(track(1002))
                .appendMany(new JSONArray().put(track(1003)), false);
        assertEquals(1000, original.count());
        assertEquals(0, original.upNext.length());
        assertSame(original.current(), added.current());
        JSONObject peek = added.peekNext(0, true, 0);
        peek.put("name", "preview change");
        PlaybackQueue.Snapshot consumed = added.consumeNext(0);
        assertEquals("歌曲 1002", consumed.current().getString("name"));
        assertEquals(1, added.upNext.length());
        assertSame(original.current(), consumed.songs.getJSONObject(500));
        PlaybackQueue.Snapshot removed = consumed.remove(1, false);
        assertSame(original.current(), removed.songs.getJSONObject(499));
        assertEquals(1002, removed.current().getInt("id"));
        PlaybackQueue.Snapshot restored = PlaybackQueue.decode(removed.encode(), removed.token, removed.index);
        assertEquals(1002, restored.count());
        assertEquals(removed.current().getLong("id"), restored.current().getLong("id"));
    }

    private JSONObject track(long id) throws Exception { return new JSONObject().put("id", id).put("name", "歌曲 " + id).put("playlistVolumeKey", "netease:42"); }

    @Test public void appendingKeepsCurrentCursorAndPendingFifo() throws Exception {
        PlaybackQueue.Snapshot queue = PlaybackQueue.create(new JSONArray().put(track(1)).put(track(2)), 1)
                .appendNext(track(8)).appendNext(track(9));
        PlaybackQueue.Snapshot updated = queue.appendTail(track(3));
        assertEquals(queue.token, updated.token);
        assertEquals(1, updated.index); assertEquals(2, updated.current().getLong("id"));
        assertEquals(3, updated.songs.getJSONObject(2).getLong("id"));
        assertEquals(8, updated.upNext.getJSONObject(0).getLong("id"));
        assertEquals(9, updated.upNext.getJSONObject(1).getLong("id"));
        assertEquals(8, updated.next(0, false, 0).current().getLong("id"));
        assertEquals(9, updated.next(0, false, 0).next(0, false, 0).current().getLong("id"));
        assertEquals(3, updated.next(0, false, 0).next(0, false, 0).next(0, false, 0).current().getLong("id"));
    }

    @Test public void appendedRecordingIdentityIsCopiedAndRestored() throws Exception {
        JSONObject supplied = track(3).put("playlistVolumeKey", "folder:local").put("trackVolumeKey", "track:local:recording").put("localUri", "content://music/recording");
        PlaybackQueue.Snapshot updated = PlaybackQueue.create(new JSONArray().put(track(1)), 0).appendTail(supplied);
        supplied.put("name", "caller changed");
        PlaybackQueue.Snapshot restored = PlaybackQueue.decode(updated.encode(), updated.token, updated.index);
        JSONObject appended = restored.songs.getJSONObject(1);
        assertEquals("歌曲 3", appended.getString("name"));
        assertEquals("folder:local", appended.getString("playlistVolumeKey"));
        assertEquals("track:local:recording", appended.getString("trackVolumeKey"));
        assertEquals("content://music/recording", appended.getString("localUri"));
        assertEquals(1, restored.current().getLong("id"));
    }

    @Test public void emptyQueueCanStoreTracksWithoutPlayingOrConsumingPendingRows() throws Exception {
        PlaybackQueue.Snapshot empty = new PlaybackQueue.Snapshot("empty", new JSONArray(), -1);
        PlaybackQueue.Snapshot result = empty.appendNext(track(8)).appendTail(track(1)).appendTail(track(2));
        assertEquals(2, result.count()); assertEquals(0, result.index);
        assertEquals(8, result.upNext.getJSONObject(0).getLong("id"));
        assertEquals(1, result.songs.getJSONObject(0).getLong("id"));
        assertEquals(2, result.songs.getJSONObject(1).getLong("id"));
    }
}
