package io.github.vutronmusic.personal;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class BilibiliQueuePageTest {
    private JSONObject cursor(int pn) throws Exception {
        return new JSONObject().put("mediaId", "19").put("pn", pn).put("hasMore", true);
    }
    private JSONObject item(String id) throws Exception {
        return new JSONObject().put("id", id).put("name", "music").put("sourceContext", new JSONObject());
    }
    @Test public void pageBelongsToOneSessionAndSurvivesRestartAndEdits() throws Exception {
        BilibiliQueuePage page = BilibiliQueuePage.start("a", "19", "folder", cursor(2));
        assertFalse(page.matches("b", cursor(2)));
        assertFalse(page.matches("a", cursor(3)));
        JSONObject first = PluginTrackAdapter.track("bilibili", item("video:p1"), "a");
        PlaybackQueue.Snapshot initial = PlaybackQueue.create(new JSONArray().put(first), 0).withContinuation(page)
                .appendNext(new JSONObject().put("id", 221));
        PlaybackQueue.Snapshot current = PlaybackQueue.decode(initial.encode(), initial.token, 0);
        assertTrue(current.continuation.matches("a", cursor(2)));
        JSONObject result = new JSONObject().put("code",200).put("hasMore",false).put("sourceContext",cursor(3))
                .put("data",new JSONArray().put(item("video:p1")).put(item("video:p2")).put(item("video:p2"))
                        .put(item("missing").put("playable",false)));
        PlaybackQueue.Snapshot merged = current.continuation.merge(current, result);
        assertEquals(2, merged.count());
        assertEquals(current.token, merged.token);
        assertEquals(first.getLong("id"), merged.current().getLong("id"));
        assertEquals("video:p2", merged.songs.getJSONObject(1).getString("pluginTrackId"));
        assertEquals(221, merged.next(0,true,0).current().getLong("id"));
        assertNull(merged.continuation);
        assertSame(merged, page.merge(merged, result));
    }
    @Test public void oneCursorSharesItsSuccessfulReadButNotErrorsOrMutableObjects() throws Exception {
        BilibiliQueuePage page = BilibiliQueuePage.start("a", "19", "folder", cursor(2));
        assertEquals(503, page.read(() -> new JSONObject().put("code", 503)).getInt("code"));
        try {
            page.read(() -> new JSONObject().put("code", 200).put("data", new JSONArray()).put("sourceContext", cursor(2)));
            fail("old cursor");
        } catch (java.io.IOException expected) { }
        java.util.concurrent.atomic.AtomicInteger count = new java.util.concurrent.atomic.AtomicInteger();
        java.util.concurrent.Callable<JSONObject> request = () -> page.read(() -> {
            count.incrementAndGet();
            return new JSONObject().put("code", 200).put("data", new JSONArray().put(item("x"))).put("sourceContext", cursor(3));
        });
        java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            java.util.concurrent.Future<JSONObject> first = pool.submit(request);
            java.util.concurrent.Future<JSONObject> other = pool.submit(request);
            first.get(3, java.util.concurrent.TimeUnit.SECONDS).remove("data");
            assertEquals(1, other.get(3, java.util.concurrent.TimeUnit.SECONDS).getJSONArray("data").length());
            assertEquals(1, count.get());
        } finally { pool.shutdownNow(); }
    }
    @Test public void consecutiveDeadPagesStopAndNeverAdvanceAStaleCursor() throws Exception {
        PlaybackQueue.Snapshot q = PlaybackQueue.create(new JSONArray().put(new JSONObject().put("id",1)),0)
                .withContinuation(BilibiliQueuePage.start("a","19","x",cursor(2)));
        for (int i=0; i<5; i++) {
            assertNotNull(q.continuation);
            q = q.continuation.merge(q, new JSONObject().put("code",200).put("hasMore",true)
                    .put("sourceContext",cursor(i+3)).put("data",new JSONArray().put(item("gone").put("playable",false))));
        }
        assertNull(q.continuation);
        assertEquals(1,q.count());
    }
}
