package io.github.vutronmusic.personal;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import org.json.JSONArray;
import org.junit.Test;
import java.io.InterruptedIOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.Assert.*;

public class LibraryReadRequestsTest {
    private static PluginCall caller(String token) {
        return new PluginCall(null, "VutronMusic", "test", "getPlaylistTracks",
                new JSObject().put("requestToken", token));
    }

    @Test public void playlistBatchesKeepIndependentTokensWithoutRoundTrippingTracks() throws Exception {
        LibraryReadRequests requests = new LibraryReadRequests();
        try {
            LibraryReadRequests.Group group = requests.new Group("playlist");
            group.callers.put("one", caller("one"));
            group.callers.put("two", caller("two"));
            group.callers.put("no-progress", caller(""));
            AtomicInteger serializations = new AtomicInteger();
            List<JSObject> events = new ArrayList<>();
            for (int offset = 0; offset < 1000; offset += 80) {
                JSONArray batch = new JSONArray();
                for (int i = offset; i < Math.min(1000, offset + 80); i++)
                    batch.put(new JSObject().put("id", i + 1).put("name", "曲目 " + i)
                            .put("artists", new JSONArray().put("第一位").put("Second")));
                JSObject payload = new JSObject() {
                    @Override public String toString() { serializations.incrementAndGet(); return super.toString(); }
                };
                payload.put("offset", offset).put("total", 1000).put("tracks", batch);
                group.progress(payload, (token, event) -> events.add(event.put("requestToken", token)));
                assertFalse(payload.has("requestToken"));
            }
            assertEquals(26, events.size());
            for (int i = 0; i < events.size(); i++) {
                JSObject event = events.get(i);
                int start = i / 2 * 80;
                assertEquals(i % 2 == 0 ? "one" : "two", event.getString("requestToken"));
                assertEquals(start, event.getInt("offset"));
                assertEquals(1000, event.getInt("total"));
                JSONArray tracks = event.getJSONArray("tracks");
                assertEquals(Math.min(80, 1000 - start), tracks.length());
                assertEquals(start + 1, tracks.getJSONObject(0).getInt("id"));
                assertEquals("第一位", tracks.getJSONObject(0).getJSONArray("artists").getString(0));
            }
            assertEquals("Progress should not serialize the payload just to copy it", 0, serializations.get());
        } finally { requests.close(); }
    }

    @Test public void cancelledLibraryReadCannotDeliverAnotherBatch() throws Exception {
        LibraryReadRequests requests = new LibraryReadRequests();
        try {
            LibraryReadRequests.Group group = requests.new Group("playlist");
            group.callers.put("one", caller("one"));
            group.scope.run(() -> {
                group.scope.cancel();
                assertThrows(InterruptedIOException.class, () ->
                        group.progress(new JSObject(), (token, event) -> fail("Late progress")));
                return null;
            });
        } finally { requests.close(); }
    }
}
