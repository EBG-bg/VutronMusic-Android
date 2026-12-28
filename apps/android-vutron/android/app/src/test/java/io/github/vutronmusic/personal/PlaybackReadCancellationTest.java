package io.github.vutronmusic.personal;

import org.junit.Test;

import java.io.InterruptedIOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.*;

public class PlaybackReadCancellationTest {
    /** Models a transport which stays in a read until disconnect, even after interruption. */
    private static final class WaitingConnection extends HttpURLConnection {
        final CountDownLatch started = new CountDownLatch(1), released = new CountDownLatch(1);
        final AtomicInteger disconnects = new AtomicInteger();
        volatile Thread closer;

        WaitingConnection() throws Exception { super(new URL("https://fixture.invalid/track")); }

        @Override public void disconnect() {
            closer = Thread.currentThread();
            disconnects.incrementAndGet();
            released.countDown();
        }
        @Override public boolean usingProxy() { return false; }
        @Override public void connect() { throw new AssertionError("No live network"); }

        void read() {
            try {
                NetworkReadScope.attach(this);
                started.countDown();
                while (released.getCount() > 0) {
                    try { released.await(); }
                    catch (InterruptedException ignored) { /* This read only responds to disconnect. */ }
                }
                NetworkReadScope.check();
            } catch (InterruptedIOException expected) {
                throw new java.util.concurrent.CancellationException();
            } finally { NetworkReadScope.detach(this); }
        }
    }

    @Test public void skippingTwoStalledLookupsFreesBothWorkersWithoutClosingTheOtherTrack() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        WaitingConnection a = new WaitingConnection(), b = new WaitingConnection();
        AtomicInteger published = new AtomicInteger();
        try {
            Future<?> first = NetworkReadScope.submitPlayback(pool, () -> { a.read(); published.incrementAndGet(); });
            Future<?> second = NetworkReadScope.submitPlayback(pool, () -> { b.read(); published.incrementAndGet(); });
            assertTrue(a.started.await(2, TimeUnit.SECONDS));
            assertTrue(b.started.await(2, TimeUnit.SECONDS));
            Future<?> next = NetworkReadScope.submitPlayback(pool, published::incrementAndGet);
            assertTrue(first.cancel(true));
            assertFalse(first.cancel(true));
            next.get(2, TimeUnit.SECONDS);
            assertNotSame(Thread.currentThread(), a.closer);
            assertEquals(1, a.disconnects.get());
            assertEquals(0, b.disconnects.get());
            assertTrue(second.cancel(true));
            assertTrue(b.released.await(2, TimeUnit.SECONDS));
            pool.shutdown();
            assertTrue(pool.awaitTermination(2, TimeUnit.SECONDS));
            assertEquals(1, published.get());
            assertEquals(1, b.disconnects.get());
        } finally {
            a.released.countDown(); b.released.countDown(); pool.shutdownNow();
        }
    }

    @Test public void detachedConnectionIsNotClosedAndCancelledWorkCannotAttachAnother() throws Exception {
        ExecutorService pool = Executors.newSingleThreadExecutor();
        WaitingConnection finished = new WaitingConnection(), blocked = new WaitingConnection();
        AtomicReference<Throwable> problem = new AtomicReference<>();
        try {
            Future<?> pending = NetworkReadScope.submitPlayback(pool, () -> {
                try {
                    NetworkReadScope.attach(finished);
                    NetworkReadScope.detach(finished);
                    assertThrows(java.util.concurrent.CancellationException.class, blocked::read);
                    assertThrows(InterruptedIOException.class, () -> NetworkReadScope.attach(finished));
                } catch (Throwable error) { problem.set(error); }
            });
            assertTrue(blocked.started.await(2, TimeUnit.SECONDS));
            assertTrue(pending.cancel(true));
            assertFalse(pool.submit(NetworkReadScope::active).get(2, TimeUnit.SECONDS));
            assertNull(problem.get());
            assertEquals(0, finished.disconnects.get());
        } finally { blocked.released.countDown(); pool.shutdownNow(); }
    }

    @Test public void queuedCancellationNeverStartsAndPlaybackFailuresAreNotCatalogOutages() throws Exception {
        AtomicReference<Runnable> queued = new AtomicReference<>();
        AtomicInteger calls = new AtomicInteger();
        Future<?> request = NetworkReadScope.submitPlayback(queued::set, calls::incrementAndGet);
        request.cancel(true);
        queued.get().run();
        assertEquals(0, calls.get());

        new NetworkReadScope().run(() -> {
            assertTrue(NetworkReadScope.observePluginFailure());
            NetworkReadScope.submitPlayback(Runnable::run, () -> {
                assertTrue(NetworkReadScope.active());
                assertFalse(NetworkReadScope.observePluginFailure());
            }).get();
            assertTrue(NetworkReadScope.observePluginFailure());
            return null;
        });
        assertFalse(NetworkReadScope.active());
        assertFalse(NetworkReadScope.observePluginFailure());
    }
}
