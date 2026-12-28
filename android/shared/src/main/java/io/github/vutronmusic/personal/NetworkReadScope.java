package io.github.vutronmusic.personal;

import java.io.InterruptedIOException;
import java.net.HttpURLConnection;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;

/** Request-scoped cancellation. Each independent read owns only its own connections. */
public final class NetworkReadScope {
    private static final ThreadLocal<NetworkReadScope> CURRENT = new ThreadLocal<>();
    private static final java.util.concurrent.ExecutorService CLOSER = Executors.newFixedThreadPool(2, task -> {
        Thread thread = new Thread(task, "music-read-cancel"); thread.setDaemon(true); return thread;
    });
    private final Map<Object, Runnable> connections = new HashMap<>();
    private final boolean playback;
    private volatile boolean cancelled;

    public NetworkReadScope() { this(false); }
    private NetworkReadScope(boolean playback) { this.playback = playback; }

    /** Interrupting a worker alone does not unblock every HTTP read. Tie its connections
     * to the same future that the playback service cancels on skip, timeout or teardown. */
    static Future<?> submitPlayback(Executor executor, Runnable action) {
        NetworkReadScope scope = new NetworkReadScope(true);
        FutureTask<Void> task = new FutureTask<>(() -> scope.run(() -> {
            action.run();
            return null;
        })) {
            @Override protected void done() {
                if (isCancelled()) scope.cancel();
            }
        };
        executor.execute(task);
        return task;
    }

    public <T> T run(Callable<T> action) throws Exception {
        NetworkReadScope previous = CURRENT.get(); CURRENT.set(this);
        try { check(); return action.call(); }
        finally { if (previous == null) CURRENT.remove(); else CURRENT.set(previous); }
    }

    public void cancel() {
        Runnable[] active;
        synchronized (this) {
            if (cancelled) return;
            cancelled = true;
            active = connections.values().toArray(new Runnable[0]);
            connections.clear();
        }
        for (Runnable stop : active) CLOSER.execute(stop);
    }

    public static boolean active() { return CURRENT.get() != null; }
    static boolean observePluginFailure() {
        NetworkReadScope scope = CURRENT.get();
        return scope != null && !scope.playback;
    }
    public static void check() throws InterruptedIOException {
        NetworkReadScope scope = CURRENT.get();
        if (Thread.currentThread().isInterrupted() || scope != null && scope.cancelled)
            throw new InterruptedIOException("REQUEST_CANCELLED");
    }
    public static void attach(HttpURLConnection connection) throws InterruptedIOException {
        attach(connection, connection::disconnect);
    }
    public static void attach(Object connection, Runnable stop) throws InterruptedIOException {
        NetworkReadScope scope = CURRENT.get();
        if (scope == null) return;
        synchronized (scope) { check(); scope.connections.put(connection, stop); }
    }
    public static void detach(HttpURLConnection connection) {
        detach((Object) connection);
    }
    public static void detach(Object connection) {
        NetworkReadScope scope = CURRENT.get();
        if (scope != null) synchronized (scope) { scope.connections.remove(connection); }
    }
}
