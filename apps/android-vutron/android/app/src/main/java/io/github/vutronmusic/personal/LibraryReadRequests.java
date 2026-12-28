package io.github.vutronmusic.personal;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.IOException;
import java.util.*;
import java.util.concurrent.*;

/** Coalesces identical reads and detaches each caller independently. No write operation belongs here. */
final class LibraryReadRequests {
    interface Read { JSObject load(Group group) throws Exception; }
    interface Progress { void send(String token, JSObject value); }
    private final Map<String, Group> groups = new HashMap<>();
    private final Map<String, Group> tokens = new HashMap<>();
    private final LinkedHashMap<String, Long> cancelled = new LinkedHashMap<>();
    private boolean closed;
    private final ScheduledExecutorService deadlines = Executors.newSingleThreadScheduledExecutor(task -> {
        Thread thread = new Thread(task, "library-read-deadlines"); thread.setDaemon(true); return thread;
    });

    final class Group {
        final String key;
        final NetworkReadScope scope = new NetworkReadScope();
        final Map<String, PluginCall> callers = new LinkedHashMap<>();
        ScheduledFuture<?> deadline;
        FutureTask<Void> work;
        Group(String key) { this.key = key; }
        void progress(JSObject value, Progress publish) throws IOException {
            NetworkReadScope.check();
            synchronized (LibraryReadRequests.this) {
                // The batch is complete. Only requestToken differs between listeners.
                for (var entry : callers.entrySet()) {
                    String token = entry.getValue().getString("requestToken", "");
                    if (!token.isEmpty()) try { publish.send(token, JSObject.fromJSONObject(value)); }
                    catch (org.json.JSONException invalid) { throw new IOException("Invalid playlist progress", invalid); }
                }
            }
        }
    }

    synchronized void submit(PluginCall call, Executor executor, String key, Read read) {
        if (closed) { call.reject("REQUEST_CANCELLED", "REQUEST_CANCELLED"); return; }
        String token = call.getString("requestToken", "");
        cancelled.values().removeIf(time -> System.nanoTime() - time > TimeUnit.SECONDS.toNanos(30));
        if (!token.isEmpty() && cancelled.containsKey(token)) { call.reject("REQUEST_CANCELLED", "REQUEST_CANCELLED"); return; }
        if (token.isEmpty()) token = UUID.randomUUID().toString();
        if (tokens.containsKey(token)) { call.reject("Duplicate request token", "REQUEST_TOKEN_IN_USE"); return; }
        if (tokens.size() >= 256) { call.reject("Too many pending library reads", "REQUEST_BUSY"); return; }
        Group group = groups.get(key);
        if (group != null) { group.callers.put(token, call); tokens.put(token, group); return; }
        group = new Group(key); group.callers.put(token, call); groups.put(key, group); tokens.put(token, group);
        Group task = group;
        task.deadline = deadlines.schedule(() -> expire(task), 30, TimeUnit.SECONDS);
        task.work = new FutureTask<>(() -> {
            try {
                JSObject result = task.scope.run(() -> { JSObject value = read.load(task); NetworkReadScope.check(); return value; });
                finish(task, result, null, null);
            } catch (Exception failure) {
                String code = failure instanceof AndroidPluginManager.PluginFailure ? ((AndroidPluginManager.PluginFailure) failure).code
                        : failure instanceof java.io.InterruptedIOException && !(failure instanceof java.net.SocketTimeoutException)
                        ? "REQUEST_CANCELLED" : failure.getMessage() != null && failure.getMessage().startsWith("RADIO_")
                        ? failure.getMessage() : key.startsWith("radio:") ? "RADIO_REQUEST_FAILED"
                        : key.startsWith("plugin:") ? "PLUGIN_ERROR" : "REQUEST_FAILED";
                finish(task, null, failure.getMessage() == null ? code : failure.getMessage(), code);
            }
            return null;
        });
        try { executor.execute(task.work); }
        catch (RejectedExecutionException stopped) { finish(task, null, "REQUEST_CANCELLED", "REQUEST_CANCELLED"); }
    }

    synchronized boolean cancel(String token) {
        if (token == null || token.isEmpty()) return false;
        cancelled.put(token, System.nanoTime());
        while (cancelled.size() > 128) cancelled.remove(cancelled.keySet().iterator().next());
        Group group = tokens.remove(token);
        if (group == null) return false;
        PluginCall call = group.callers.remove(token);
        if (call != null) call.reject("REQUEST_CANCELLED", "REQUEST_CANCELLED");
        if (group.callers.isEmpty()) {
            groups.remove(group.key, group); group.deadline.cancel(false); group.scope.cancel();
            group.work.cancel(false);
        }
        return true;
    }

    private synchronized void expire(Group group) {
        if (groups.get(group.key) != group) return;
        // Publish timeout before disconnecting: its I/O exception must not win the
        // race and be mistaken by the UI for an intentional navigation cancel.
        finish(group, null, "REQUEST_TIMEOUT", "REQUEST_TIMEOUT");
        group.scope.cancel();
        group.work.cancel(false);
    }

    private synchronized void finish(Group group, JSObject result, String message, String code) {
        groups.remove(group.key, group);
        if (group.deadline != null) group.deadline.cancel(false);
        for (var entry : group.callers.entrySet()) {
            tokens.remove(entry.getKey(), group);
            if (code == null) entry.getValue().resolve(result);
            else entry.getValue().reject(message, code);
        }
        group.callers.clear();
    }

    synchronized void close() {
        closed = true;
        for (String token : new ArrayList<>(tokens.keySet())) cancel(token);
        deadlines.shutdownNow();
    }
}
