package io.github.vutronmusic.personal;

import java.io.InterruptedIOException;
import java.net.HttpURLConnection;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;

/** Request-scoped cancellation, deliberately separate from playback and account mutations. */
public final class NetworkReadScope {
    private static final ThreadLocal<NetworkReadScope> CURRENT = new ThreadLocal<>();
    private static final java.util.concurrent.ExecutorService CLOSER = Executors.newFixedThreadPool(2, task -> {
        Thread thread = new Thread(task, "music-read-cancel"); thread.setDaemon(true); return thread;
    });
    private final Map<Object, Runnable> connections = new HashMap<>();
    private volatile boolean cancelled;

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
