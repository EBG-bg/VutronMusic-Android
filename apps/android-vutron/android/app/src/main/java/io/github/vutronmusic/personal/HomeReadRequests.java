package io.github.vutronmusic.personal;

import org.json.JSONObject;

import java.io.InterruptedIOException;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

/** The bridge's serial worker runs one half of each pair. Its peer never waits on the worker. */
final class HomeReadRequests implements AutoCloseable {
    private final ThreadPoolExecutor peer = new ThreadPoolExecutor(0, 1, 15, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(1), task -> new Thread(task, "VutronHomeRead"));
    private volatile NetworkReadScope generation = new NetworkReadScope();

    final class Read {
        // Capture before enqueueing so a request waiting behind a login cannot switch accounts.
        private final NetworkReadScope scope = generation;
        private final BooleanSupplier allowed;

        Read(BooleanSupplier allowed) { this.allowed = allowed; }

        void check() throws InterruptedIOException {
            NetworkReadScope.check();
            if (scope != generation || peer.isShutdown() || !allowed.getAsBoolean())
                throw new InterruptedIOException("REQUEST_CANCELLED");
        }

        JSONObject fetch(NeteaseApi api, boolean loggedIn) throws Exception {
            check();
            JSONObject result = scope.run(() -> api.homeData(loggedIn, peer, scope));
            check();
            return result;
        }
    }

    synchronized void cancel() {
        generation.cancel();
        if (!peer.isShutdown()) generation = new NetworkReadScope();
    }

    @Override public synchronized void close() {
        generation.cancel();
        peer.shutdownNow();
    }
}
