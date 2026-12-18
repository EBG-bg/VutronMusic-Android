package io.github.vutronmusic.personal;

import org.json.JSONObject;
import org.junit.After;
import org.junit.Test;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.*;

public class LiveLyricNotificationTest {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final LinkedBlockingQueue<Runnable> callbacks = new LinkedBlockingQueue<>();
    private long now;
    private final LiveLyricLoader loader = new LiveLyricLoader(worker, callbacks::add, () -> now);
    private final LyricTimeline words = LyricTimeline.parse("[00:01]one\n[00:02]two");

    @After public void close() { loader.close(); }

    private void deliver() throws Exception {
        Runnable callback = callbacks.poll(5, TimeUnit.SECONDS);
        assertNotNull(callback);
        callback.run();
    }

    @Test public void changingOffsetMovesTheCurrentLineAndUpdatesRepeatedLinesWithDifferentDetails() {
        var cursor = new LiveLyricNotification.Cursor(words);
        assertNull(cursor.at(2000, 1500, "artist"));
        var delayed = cursor.at(2000, 500, "artist");
        assertEquals("one", delayed.title());
        assertEquals("two", delayed.detail());
        var current = cursor.at(2000, 0, "artist");
        assertEquals("two", current.title());
        assertEquals("artist", current.detail());
        var repeated = new LiveLyricNotification.Frame(current.title(), "different", current.window());
        assertTrue(current.due(null, 0));
        assertFalse(repeated.due(current, 100));
        assertTrue(repeated.due(current, 500));
        assertFalse(current.due(current, 500));
        assertTrue(current.due(current, 20_000));
    }

    @Test public void pauseReusesCompletedTimelineButOldCallbacksCannotCrossSourcesWithTheSameId() throws Exception {
        JSONObject first = new JSONObject().put("id", 7).put("pluginAccountScope", "a");
        JSONObject other = new JSONObject().put("id", 7).put("pluginAccountScope", "b");
        loader.select(first, true);
        loader.loadIfNeeded(song -> words, () -> fail("stale callback"));
        worker.submit(() -> {}).get(5, TimeUnit.SECONDS);
        assertTrue(loader.select(other, true));
        deliver();
        assertNull(loader.timeline());
        loader.loadIfNeeded(song -> words, () -> {});
        deliver();
        loader.select(other, false);
        assertFalse(loader.select(other, true));
        assertSame(words, loader.timeline());
        loader.select(null, false);
        assertNull(loader.timeline());
    }

    @Test public void pauseCancelsQueuedWorkAndReleaseLeavesSharedFetchUninterrupted() throws Exception {
        CountDownLatch running = new CountDownLatch(1), finish = new CountDownLatch(1);
        AtomicBoolean interrupted = new AtomicBoolean(), staleLoad = new AtomicBoolean();
        try {
            loader.select(new JSONObject(), true);
            loader.loadIfNeeded(song -> {
                running.countDown();
                try { finish.await(5, TimeUnit.SECONDS); }
                catch (InterruptedException failure) { interrupted.set(true); }
                return words;
            }, () -> fail("released"));
            assertTrue(running.await(5, TimeUnit.SECONDS));
            JSONObject next = new JSONObject();
            loader.select(next, true);
            loader.loadIfNeeded(song -> { staleLoad.set(true); return words; }, () -> fail("paused"));
            loader.select(next, false);
            loader.close();
        } finally { finish.countDown(); }
        assertTrue(worker.awaitTermination(5, TimeUnit.SECONDS));
        assertFalse(interrupted.get());
        assertFalse(staleLoad.get());
        assertTrue(callbacks.isEmpty());
    }

    @Test public void lookupFailureBacksOffAndInstrumentalTrackDoesNotStartATimerOrReload() throws Exception {
        AtomicInteger reads = new AtomicInteger();
        loader.select(new JSONObject(), true);
        Runnable start = () -> loader.loadIfNeeded(song -> reads.incrementAndGet() == 1 ? null : LyricTimeline.empty(),
                () -> fail("no lyrics to render"));
        start.run();
        start.run();
        deliver();
        now = 5_000;
        start.run();
        worker.submit(() -> {}).get(5, TimeUnit.SECONDS);
        assertEquals(1, reads.get());
        now = 30_000;
        start.run();
        deliver();
        now = 90_000;
        start.run();
        worker.submit(() -> {}).get(5, TimeUnit.SECONDS);
        assertEquals(2, reads.get());
        assertTrue(loader.timeline().lines.isEmpty());
        assertTrue(callbacks.isEmpty());
    }
}
