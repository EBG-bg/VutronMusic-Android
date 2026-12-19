package io.github.vutronmusic.personal;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

import java.io.IOException;
import java.io.InterruptedIOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.*;

public class HomeReadRequestsTest {
    private static final String BANNER = "/api/v2/banner/get";
    private static final String PERSONAL = "/api/personalized/playlist";
    private static final String RECOMMENDED = "/api/v1/discovery/recommend/resource";
    private static final String ARTIST = "/api/artist/top";
    private static final String ALBUM = "/api/album/new";
    private static final String CHART = "/api/toplist/detail";
    private static final String DAILY = "/api/v3/discovery/recommend/songs";

    private static JSONObject section(String path) {
        String data = switch (path) {
            case BANNER -> "{banners:[{typeTitle:'广告'},{targetId:1,typeTitle:'歌曲'}]}";
            case PERSONAL -> "{result:[{id:2,name:'first'}]}";
            case RECOMMENDED -> "{recommend:[{id:2,name:'duplicate'},{id:3}]}";
            case ARTIST -> "{artists:[{id:4}]}";
            case ALBUM -> "{albums:[{id:5}]}";
            case CHART -> "{list:[{id:6}]}";
            case DAILY -> "{data:{dailySongs:[{id:7}]}}";
            default -> throw new AssertionError(path);
        };
        try { return new JSONObject(data); }
        catch (JSONException invalid) { throw new AssertionError(invalid); }
    }

    private static void await(CountDownLatch latch) throws IOException {
        try { assertTrue("timed out waiting for the other request", latch.await(3, TimeUnit.SECONDS)); }
        catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new InterruptedIOException("REQUEST_CANCELLED");
        }
    }

    @Test public void twoConcurrentRequestsKeepSerialOrderingAndNeverRepeatASection() throws Exception {
        try (HomeReadRequests requests = new HomeReadRequests()) {
            for (boolean loggedIn : new boolean[]{true, false}) {
                AtomicInteger active = new AtomicInteger(), peak = new AtomicInteger();
                List<String> completed = Collections.synchronizedList(new ArrayList<>());
                CountDownLatch leftStarted = new CountDownLatch(1), rightDone = new CountDownLatch(1);
                NeteaseApi api = new NeteaseApi("", () -> true, (path, body, web) -> {
                    assertTrue(NetworkReadScope.active());
                    peak.accumulateAndGet(active.incrementAndGet(), Math::max);
                    try {
                        if (path.equals(BANNER)) { leftStarted.countDown(); await(rightDone); }
                        if (path.equals(PERSONAL)) await(leftStarted);
                        completed.add(path);
                        if (path.equals(PERSONAL)) rightDone.countDown();
                        return section(path);
                    } finally { active.decrementAndGet(); }
                });
                JSONObject result = requests.new Read(() -> true).fetch(api, loggedIn);
                assertEquals(2, peak.get());
                assertEquals(0, active.get());
                assertEquals(PERSONAL, completed.get(0));
                assertEquals(loggedIn ? 7 : 5, completed.size());
                assertEquals(loggedIn ? Set.of(BANNER, PERSONAL, RECOMMENDED, ARTIST, ALBUM, CHART, DAILY)
                        : Set.of(BANNER, PERSONAL, ARTIST, ALBUM, CHART), Set.copyOf(completed));
                JSONObject serial = new NeteaseApi("", () -> true, (path, body, web) -> section(path)).homeData(loggedIn);
                assertEquals(serial.toString(), result.toString());
                assertEquals(1, result.getJSONArray("banners").length());
                JSONArray playlists = result.getJSONArray("playlists");
                assertEquals(loggedIn ? 2 : 1, playlists.length());
                assertEquals("first", playlists.getJSONObject(0).getString("name"));
                assertEquals(loggedIn ? 1 : 0, result.getJSONArray("dailyTracks").length());
            }
        }
    }

    @Test public void partialFailurePreservesOtherSectionsAndTheObserverSeesEachRequest() throws Exception {
        List<IOException> notices = Collections.synchronizedList(new ArrayList<>());
        try (HomeReadRequests requests = new HomeReadRequests()) {
            NeteaseApi api = new NeteaseApi("", () -> true, (path, body, web) -> {
                if (path.equals(PERSONAL)) throw new IOException("connection closed");
                return section(path);
            }).observeNetwork(() -> notices::add);
            JSONObject result = requests.new Read(() -> true).fetch(api, true);
            assertEquals(7, notices.size());
            assertEquals(6, Collections.frequency(notices, null));
            assertEquals("duplicate", result.getJSONArray("playlists").getJSONObject(0).getString("name"));
            assertEquals(7, result.getJSONArray("dailyTracks").getJSONObject(0).getInt("id"));
            NeteaseApi empty = new NeteaseApi("", () -> true, (path, body, web) -> { throw new IOException("HTTP 503"); });
            IOException failure = assertThrows(IOException.class, () -> requests.new Read(() -> true).fetch(empty, true));
            assertTrue(failure.getMessage().contains("首页"));
        }
    }

    @Test public void staleAccountOrOfflineGateStopsQueuedAndPartialReads() throws Exception {
        try (HomeReadRequests requests = new HomeReadRequests()) {
            AtomicBoolean allowed = new AtomicBoolean(false);
            AtomicInteger count = new AtomicInteger();
            NeteaseApi api = new NeteaseApi("", allowed::get, (path, body, web) -> {
                count.incrementAndGet();
                allowed.set(false);
                return section(path);
            });
            HomeReadRequests.Read stale = requests.new Read(allowed::get);
            assertThrows(InterruptedIOException.class, () -> stale.fetch(api, true));
            assertEquals(0, count.get());
            allowed.set(true);
            requests.cancel();
            assertThrows(InterruptedIOException.class, () -> stale.fetch(api, true));
            assertEquals(0, count.get());
            assertThrows(InterruptedIOException.class, () -> requests.new Read(allowed::get).fetch(api, true));
            assertTrue(count.get() >= 1 && count.get() <= 2);
        }
    }

    @Test public void cancellingAfterEitherResponseDisconnectsItsPeerAndRejectsOldResults() throws Exception {
        for (String blocked : List.of(PERSONAL, BANNER)) {
            var worker = Executors.newSingleThreadExecutor();
            try (HomeReadRequests requests = new HomeReadRequests()) {
                CountDownLatch attached = new CountDownLatch(1), firstReturned = new CountDownLatch(1);
                CountDownLatch disconnected = new CountDownLatch(1);
                AtomicInteger sent = new AtomicInteger(), observed = new AtomicInteger();
                NeteaseApi api = new NeteaseApi("", () -> true, (path, body, web) -> {
                    sent.incrementAndGet();
                    if (blocked.equals(path)) {
                        NetworkReadScope.attach(path, disconnected::countDown);
                        attached.countDown();
                        try { await(disconnected); }
                        finally { NetworkReadScope.detach(path); }
                    }
                    return section(path);
                }).observeNetwork(() -> result -> { observed.incrementAndGet(); firstReturned.countDown(); });
                HomeReadRequests.Read first = requests.new Read(() -> true);
                var pending = worker.submit(() -> first.fetch(api, true));
                await(attached); await(firstReturned);
                if (blocked.equals(BANNER)) requests.close();
                else requests.cancel();
                await(disconnected);
                ExecutionException failure = assertThrows(ExecutionException.class, () -> pending.get(3, TimeUnit.SECONDS));
                assertTrue(failure.getCause().toString(), failure.getCause() instanceof InterruptedIOException);
                assertEquals(2, sent.get());
                assertEquals(1, observed.get());
                assertThrows(InterruptedIOException.class, first::check);
                if (blocked.equals(PERSONAL)) {
                    NeteaseApi fresh = new NeteaseApi("", () -> true, (path, body, web) -> section(path));
                    assertEquals(1, requests.new Read(() -> true).fetch(fresh, true).getJSONArray("banners").length());
                } else assertThrows(InterruptedIOException.class, () -> requests.new Read(() -> true).fetch(api, true));
            } finally { worker.shutdownNow(); }
        }
    }
}
