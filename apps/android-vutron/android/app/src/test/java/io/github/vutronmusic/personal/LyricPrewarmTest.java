package io.github.vutronmusic.personal;

import org.json.JSONObject;
import org.junit.Test;

import java.io.IOException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.LockSupport;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class LyricPrewarmTest {
    private static LyricRepository.Lyrics lyrics(String text) throws Exception {
        return new LyricRepository.Lyrics(new JSONObject().put("lrc", "[00:01]" + text));
    }

    private static JSONObject pluginSong() throws Exception {
        return new JSONObject().put("id", 304L).put("pluginId", "music").put("pluginTrackId", "track")
                .put("pluginAccountScope", "a".repeat(64)).put("pluginTrack", new JSONObject())
                .put("pluginSourceContext", new JSONObject());
    }

    private static void checkPluginOverlap(JSONObject first, JSONObject second, boolean shared) throws Exception {
        LyricRepository.Lyrics original = lyrics("Player"), independent = lyrics("Chip");
        FutureTask<LyricRepository.Lyrics> lookup = new FutureTask<>(
                () -> LyricRepository.sharePluginLoad(second, () -> independent));
        Thread follower = new Thread(lookup);
        assertSame(original, LyricRepository.sharePluginLoad(first, () -> {
            follower.start();
            // Keep the owner in flight until the other caller joins its future or finishes separately.
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            while (!lookup.isDone() && follower.getState() != Thread.State.WAITING && System.nanoTime() < deadline)
                LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(1));
            assertEquals(shared, !lookup.isDone());
            return original;
        }));
        assertSame(shared ? original : independent, lookup.get(5, TimeUnit.SECONDS));
    }

    @Test public void pluginLoadsShareOnlyForTheSameProviderAccountAndTrack() throws Exception {
        checkPluginOverlap(pluginSong(), pluginSong(), true);
        checkPluginOverlap(pluginSong(), pluginSong().put("pluginAccountScope", "b".repeat(64)), false);
        checkPluginOverlap(pluginSong(), pluginSong().put("pluginId", "other"), false);
        checkPluginOverlap(pluginSong(), pluginSong().put("pluginTrackId", "other"), false);
    }

    @Test public void incompletePluginIdentityOrContextCannotShareARequest() throws Exception {
        for (String field : new String[]{"id", "pluginId", "pluginTrackId", "pluginAccountScope",
                "pluginTrack", "pluginSourceContext"}) {
            JSONObject partial = pluginSong();
            partial.remove(field);
            checkPluginOverlap(partial, new JSONObject(partial.toString()), false);
            checkPluginOverlap(partial, pluginSong(), false);
        }
        JSONObject invalid = pluginSong().put("pluginAccountScope", "invalid");
        checkPluginOverlap(invalid, new JSONObject(invalid.toString()), false);
    }

    @Test public void failedPluginLoadIsRemovedBeforeRetry() throws Exception {
        JSONObject song = pluginSong();
        IOException failure = new IOException("temporary");
        assertSame(failure, assertThrows(IOException.class,
                () -> LyricRepository.sharePluginLoad(song, () -> { throw failure; })));
        LyricRepository.Lyrics expected = lyrics("Retried");
        assertSame(expected, LyricRepository.sharePluginLoad(song, () -> expected));
    }

    @Test public void foregroundSharesLivePrewarmButAnotherSessionDoesNot() throws Exception {
        LyricRepository.Lyrics prefetched = lyrics("Shared"), other = lyrics("Another account");
        ExecutorService workers = Executors.newFixedThreadPool(2);
        CountDownLatch loading = new CountDownLatch(1), joining = new CountDownLatch(1), finish = new CountDownLatch(1);
        try {
            Future<LyricRepository.Lyrics> warm = workers.submit(() -> LyricRepository.shareLoad(301L, "one", () -> {
                joining.countDown(); return true;
            }, true, () -> {
                loading.countDown(); assertTrue(finish.await(5, TimeUnit.SECONDS)); return prefetched;
            }));
            assertTrue(loading.await(5, TimeUnit.SECONDS));
            Future<LyricRepository.Lyrics> current = workers.submit(() -> LyricRepository.shareLoad(301L, "one", () -> true,
                    false, () -> { fail("Foreground should reuse ongoing prewarm"); return null; }));
            assertTrue(joining.await(5, TimeUnit.SECONDS));
            assertSame(other, LyricRepository.shareLoad(301L, "two", () -> true, false, () -> other));
            finish.countDown();
            assertSame(prefetched, warm.get(5, TimeUnit.SECONDS));
            assertSame(prefetched, current.get(5, TimeUnit.SECONDS));
        } finally { finish.countDown(); workers.shutdownNow(); }
    }

    @Test public void policyCancellationLetsForegroundLoadBeforeAbandonedTransportReturns() throws Exception {
        LyricRepository.Lyrics expected = lyrics("Current");
        AtomicBoolean allowed = new AtomicBoolean(true);
        AtomicInteger normalRequests = new AtomicInteger();
        ExecutorService workers = Executors.newFixedThreadPool(2);
        CountDownLatch loading = new CountDownLatch(1), cancelled = new CountDownLatch(1), finish = new CountDownLatch(1);
        try {
            workers.submit(() -> LyricRepository.shareLoad(302L, "one", allowed::get, true, () -> {
                loading.countDown();
                // A socket read can outlive an interrupt; it must not hold up playback.
                while (finish.getCount() > 0) try { finish.await(); }
                catch (InterruptedException interrupted) { cancelled.countDown(); }
                return lyrics("Abandoned");
            }));
            assertTrue(loading.await(5, TimeUnit.SECONDS));
            allowed.set(false);
            Future<LyricRepository.Lyrics> current = workers.submit(() -> LyricRepository.shareLoad(302L, "one", () -> true, false, () -> {
                normalRequests.incrementAndGet(); return expected;
            }));
            assertSame(expected, current.get(5, TimeUnit.SECONDS));
            assertTrue(cancelled.await(5, TimeUnit.SECONDS));
            assertEquals(1, normalRequests.get());
        } finally { finish.countDown(); workers.shutdownNow(); }
    }

    @Test public void speculativeCallerSkipsExistingForegroundWork() throws Exception {
        ExecutorService worker = Executors.newSingleThreadExecutor();
        CountDownLatch loading = new CountDownLatch(1), finish = new CountDownLatch(1);
        LyricRepository.Lyrics normal = lyrics("Current");
        try {
            Future<LyricRepository.Lyrics> current = worker.submit(() -> LyricRepository.shareLoad(303L, "one", () -> true,
                    false, () -> { loading.countDown(); assertTrue(finish.await(5, TimeUnit.SECONDS)); return normal; }));
            assertTrue(loading.await(5, TimeUnit.SECONDS));
            assertNull(LyricRepository.shareLoad(303L, "one", () -> true, true,
                    () -> { fail("Do not make a second request"); return null; }));
            finish.countDown();
            assertSame(normal, current.get(5, TimeUnit.SECONDS));
        } finally { finish.countDown(); worker.shutdownNow(); }
    }
}
