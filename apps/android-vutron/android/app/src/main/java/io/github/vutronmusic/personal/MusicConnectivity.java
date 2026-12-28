package io.github.vutronmusic.personal;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import java.io.EOFException;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import okhttp3.Call;
import okhttp3.Response;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArraySet;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;

/** Shared effective connectivity, including failures the system has not detected yet. */
final class MusicConnectivity implements AutoCloseable {
    private static final Object LOCK = new Object();
    private static final Set<Runnable> LISTENERS = new CopyOnWriteArraySet<>();
    private static final class MainThread { static final Handler HANDLER = new Handler(Looper.getMainLooper()); }
    private static final NetworkRecovery RECOVERY = new NetworkRecovery();
    private static final ThreadPoolExecutor PROBES = new ThreadPoolExecutor(0, 1, 30, TimeUnit.SECONDS,
            new SynchronousQueue<>(), task -> { Thread thread = new Thread(task, "MusicConnectivityProbe"); thread.setDaemon(true); return thread; });
    private static final ScheduledExecutorService DEADLINES = Executors.newSingleThreadScheduledExecutor(task -> {
        Thread thread = new Thread(task, "MusicConnectivityDeadline"); thread.setDaemon(true); return thread;
    });
    private static ConnectivityManager registeredManager;
    private static ConnectivityManager.NetworkCallback callback;
    private static Network observedNetwork, provenNetwork;
    private static final RouteChanges ROUTE = new RouteChanges();
    private static long revision;
    private static CompletableFuture<Boolean> probe;
    private static Request probeRequest;
    private final Runnable listener;
    private final Context app;
    private final Runnable check = this::scheduleRecovery;
    private boolean foreground;

    MusicConnectivity(Context context, Runnable changed) {
        listener = changed;
        app = context.getApplicationContext();
        synchronized (LOCK) {
            if (registeredManager == null) {
                ConnectivityManager manager = app.getSystemService(ConnectivityManager.class);
                if (manager != null) {
                    Network active = manager.getActiveNetwork();
                    if (!Objects.equals(active, observedNetwork)) reset(active);
                    ROUTE.reset(Policy.read(manager.getNetworkCapabilities(active)));
                    callback = new ConnectivityManager.NetworkCallback() {
                        @Override public void onAvailable(Network network) {
                            if (Build.VERSION.SDK_INT < 24) { refreshLegacyNetwork(app, manager); return; }
                            synchronized (LOCK) {
                                if (!network.equals(observedNetwork)) reset(network);
                                if (!ROUTE.available()) return;
                            }
                            notifyChanged(app);
                        }
                        @Override public void onLost(Network network) {
                            if (Build.VERSION.SDK_INT < 24) { refreshLegacyNetwork(app, manager); return; }
                            synchronized (LOCK) {
                                if (!network.equals(observedNetwork)) return;
                                reset(null);
                            }
                            notifyChanged(app);
                        }
                        @Override public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
                            if (Build.VERSION.SDK_INT < 24) { refreshLegacyNetwork(app, manager); return; }
                            synchronized (LOCK) {
                                if (!network.equals(observedNetwork) || !updateCapabilities(caps)) return;
                            }
                            notifyChanged(app);
                        }
                    };
                    if (Build.VERSION.SDK_INT >= 24) manager.registerDefaultNetworkCallback(callback);
                    else manager.registerNetworkCallback(new NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(), callback);
                    registeredManager = manager;
                }
            }
            LISTENERS.add(changed);
        }
    }

    // Only these capabilities affect reachability, playback prefetch and lyric downloads.
    // Signal and bandwidth fluctuations must not invalidate prefetch or reread the session.
    record Policy(boolean internet, boolean validated, boolean wifi, boolean unmetered) {
        static Policy read(NetworkCapabilities caps) {
            if (caps == null) return new Policy(false, false, false, false);
            return new Policy(caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET),
                    caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED),
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI),
                    caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED));
        }
    }

    static final class RouteChanges {
        private Policy last;
        private boolean announced;
        void reset(Policy initial) { last = initial; announced = false; }
        boolean available() { return update(last); }
        boolean update(Policy current) {
            if (announced && Objects.equals(last, current)) return false;
            last = current;
            announced = true;
            return true;
        }
    }

    private static boolean updateCapabilities(NetworkCapabilities caps) {
        Policy current = Policy.read(caps);
        boolean validated = ROUTE.last != null && ROUTE.last.validated;
        if (!ROUTE.update(current)) return false;
        if (current.validated && !validated && !RECOVERY.unreachable()) { provenNetwork = null; revision++; }
        return true;
    }

    private static void reset(Network network) {
        observedNetwork = network; provenNetwork = null; ROUTE.reset(null);
        RECOVERY.reset(); revision++;
    }

    // API 23 reports every matching network, including a non-default cellular network.
    private static void refreshLegacyNetwork(Context context, ConnectivityManager manager) {
        MainThread.HANDLER.post(() -> {
            synchronized (LOCK) {
                Network active = manager.getActiveNetwork();
                if (!Objects.equals(active, observedNetwork)) reset(active);
                if (!updateCapabilities(manager.getNetworkCapabilities(active))) return;
            }
            notifyChanged(context);
        });
    }

    private static void notifyChanged(Context context) {
        MainThread.HANDLER.post(() -> {
            try { LocalOnlyMode.updateConnectivity(context, available(context)); }
            catch (IOException failure) { Log.w("VutronNetwork", "Cannot persist effective connectivity", failure); }
            for (Runnable listener : LISTENERS) listener.run();
        });
    }

    static boolean available(Context context) {
        return availableCapabilities(context) != null;
    }

    private static NetworkCapabilities availableCapabilities(Context context) {
        ConnectivityManager manager = context.getSystemService(ConnectivityManager.class);
        if (manager == null) return null;
        Network network = manager.getActiveNetwork();
        if (network == null) return null;
        NetworkCapabilities caps = manager.getNetworkCapabilities(network);
        if (caps == null || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) return null;
        synchronized (LOCK) {
            return !RECOVERY.unreachable() && (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                    || network.equals(provenNetwork)) ? caps : null;
        }
    }

    static boolean unreachable() { synchronized (LOCK) { return RECOVERY.unreachable(); } }
    static String reason(Context context) {
        if (available(context)) return "";
        ConnectivityManager manager = context.getSystemService(ConnectivityManager.class);
        NetworkCapabilities caps = manager == null ? null : manager.getNetworkCapabilities(manager.getActiveNetwork());
        return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) && unreachable() ? "unreachable" : "system";
    }
    static boolean usable(boolean internet, boolean validated) { return internet && validated; }
    static boolean wifi(Context context) {
        NetworkCapabilities caps = availableCapabilities(context);
        return caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
    }

    record Request(Network network, long revision) { }
    static Request capture(Context context) {
        ConnectivityManager manager = context.getSystemService(ConnectivityManager.class);
        synchronized (LOCK) { return new Request(manager == null ? null : manager.getActiveNetwork(), revision); }
    }
    private static boolean current(Context context, Request request) {
        ConnectivityManager manager = context.getSystemService(ConnectivityManager.class);
        return request != null && request.revision == revision && manager != null && Objects.equals(request.network, manager.getActiveNetwork());
    }

    static boolean reportUnreachable(Context context, Throwable failure, Request request) {
        if (Thread.currentThread().isInterrupted() || !isUnreachable(failure)) return false;
        return reportUnreachable(context, request);
    }
    static boolean reportUnreachable(Context context, Request request) {
        return reportFailure(context, request, false);
    }

    private static boolean reportFailure(Context context, Request request, boolean mainApi) {
        if (Thread.currentThread().isInterrupted() || LocalOnlyMode.manual(context)) return false;
        synchronized (LOCK) {
            if (!current(context, request) || request.network == null || RECOVERY.unreachable()) return false;
            long now = SystemClock.elapsedRealtime();
            if (mainApi) RECOVERY.requestFailed(now);
            else if (!RECOVERY.endpointFailed(now)) return false;
            if (RECOVERY.unreachable()) { provenNetwork = null; revision++; }
        }
        notifyChanged(context.getApplicationContext());
        return true;
    }

    static void reportSuccess(Context context, Request request) {
        synchronized (LOCK) {
            if (current(context, request)) RECOVERY.requestSucceeded();
        }
    }

    private static boolean transportMessage(IOException failure) {
        String text = Objects.toString(failure.getMessage(), "").trim().toLowerCase(Locale.ROOT);
        return switch (text) {
            case "connection closed", "connection reset", "connection reset by peer", "socket closed",
                    "broken pipe", "timeout", "timed out", "read timed out", "connect timed out",
                    "connection timed out", "unexpected end of stream" -> true;
            default -> text.startsWith("unexpected end of stream on ") || text.startsWith("failed to connect to ")
                    && text.contains("timed out");
        };
    }

    static boolean isUnreachable(Throwable failure) {
        ArrayDeque<Throwable> pending = new ArrayDeque<>();
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        if (failure != null) pending.add(failure);
        boolean transportFailure = false;
        while (!pending.isEmpty() && seen.size() < 16) {
            Throwable next = pending.removeFirst();
            if (!seen.add(next)) continue;
            if (next instanceof EmbeddedSources.LocalTransportFailure || next instanceof NeteaseApi.CommentFailure
                    || next instanceof PluginMedia.StaleAccount || next instanceof javax.net.ssl.SSLHandshakeException
                    || next instanceof InterruptedException || next instanceof java.util.concurrent.CancellationException) return false;
            if (next instanceof AndroidPluginManager.PluginFailure plugin) {
                if (!Set.of("ETIMEDOUT", "ESOCKETTIMEDOUT", "ECONNABORTED", "ECONNRESET", "EPIPE",
                        "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH").contains(plugin.code)) return false;
                transportFailure = true;
            } else if (next instanceof SocketTimeoutException || next instanceof UnknownHostException
                    || next instanceof ConnectException || next instanceof NoRouteToHostException || next instanceof EOFException
                    || next instanceof IOException io && transportMessage(io)) transportFailure = true;
            else if (next instanceof InterruptedIOException) return false;
            if (next instanceof android.system.ErrnoException errno && (errno.errno == android.system.OsConstants.ENETUNREACH
                    || errno.errno == android.system.OsConstants.EHOSTUNREACH || errno.errno == android.system.OsConstants.ENETDOWN
                    || errno.errno == android.system.OsConstants.ECONNRESET || errno.errno == android.system.OsConstants.EPIPE
                    || errno.errno == android.system.OsConstants.ETIMEDOUT)) transportFailure = true;
            if (next.getCause() != null) pending.add(next.getCause());
            Collections.addAll(pending, next.getSuppressed());
        }
        return transportFailure;
    }

    // Artwork, lyric warm-up, speculative downloads and inner playback attempts must
    // obey the same gate without reporting a failed operation as a network outage.
    static NeteaseApi unobservedApi(String cookie, BooleanSupplier allowed) {
        return new NeteaseApi(cookie, () -> !unreachable() && allowed.getAsBoolean());
    }
    // The transport checks its gate on every response chunk. Keep the keystore off that path.
    static NeteaseApi authenticated(Context context, SessionStore.Version login) throws IOException {
        LocalOnlyMode.requireOnline(context);
        String cookie = login.loadIfCurrent(context);
        if (cookie.isEmpty()) throw new IOException("请先登录网易云");
        return netease(context, cookie, () -> !LocalOnlyMode.enabled(context) && login.current());
    }

    static NeteaseApi netease(Context context, String cookie, BooleanSupplier allowed) {
        Context app = context.getApplicationContext();
        return unobservedApi(cookie, allowed).observeNetwork(() -> {
            Request request = capture(app);
            return failure -> {
                if (!allowed.getAsBoolean()) return;
                if (failure == null) reportSuccess(app, request);
                else if (isUnreachable(failure)) reportFailure(app, request, true);
            };
        });
    }

    void setForeground(boolean active) {
        synchronized (LOCK) { foreground = active; }
        scheduleRecovery();
    }

    void scheduleRecovery() {
        boolean manual = LocalOnlyMode.manual(app);
        synchronized (LOCK) {
            MainThread.HANDLER.removeCallbacks(check);
            long delay = RECOVERY.delay(SystemClock.elapsedRealtime(), foreground, manual);
            if (delay < 0 || probe != null && !probe.isDone()) return;
            if (delay > 0) { MainThread.HANDLER.postDelayed(check, delay); return; }
        }
        retryConnectivity(app, true).whenComplete((value, failure) -> MainThread.HANDLER.post(check));
    }

    /** Bounded HEAD without session/cookie. The whole operation, including DNS, has a 3s deadline. */
    static CompletableFuture<Boolean> retryConnectivity(Context context) {
        return retryConnectivity(context, false);
    }
    private static CompletableFuture<Boolean> retryConnectivity(Context context, boolean automatic) {
        Context app = context.getApplicationContext();
        final CompletableFuture<Boolean> result;
        final Request request;
        synchronized (LOCK) {
            request = capture(app);
            if (probe != null && !probe.isDone() && request.equals(probeRequest)) return probe;
            if (request.network == null || LocalOnlyMode.manual(app)) {
                RECOVERY.probeBusy(SystemClock.elapsedRealtime());
                return CompletableFuture.completedFuture(false);
            }
            result = new CompletableFuture<>(); probe = result; probeRequest = request;
        }
        AtomicReference<Call> connection = new AtomicReference<>();
        var deadline = DEADLINES.schedule(() -> {
            finishProbe(app, request, result, automatic, false);
            Call opened = connection.getAndSet(null);
            if (opened != null) opened.cancel();
        }, AnonymousMusicHttp.TIMEOUT_MS, TimeUnit.MILLISECONDS);
        try {
            var running = PROBES.submit(() -> {
                Call opened = null;
                try {
                    if (result.isDone()) return;
                    opened = AnonymousMusicHttp.probe();
                    connection.set(opened);
                    if (result.isDone() || LocalOnlyMode.manual(app)) {
                        finishProbe(app, request, result, automatic, false);
                        return;
                    }
                    try (Response response = opened.execute()) {
                        finishProbe(app, request, result, automatic, response.code() >= 200 && response.code() < 600);
                    }
                } catch (IOException failure) { finishProbe(app, request, result, automatic, false); }
                finally { connection.compareAndSet(opened, null); }
            });
            result.whenComplete((value, failure) -> { deadline.cancel(false); if (!running.isDone()) running.cancel(true); });
        } catch (java.util.concurrent.RejectedExecutionException busy) {
            deadline.cancel(false);
            // A timed-out DNS lookup may still be unwinding; it is not evidence of an outage.
            synchronized (LOCK) { if (current(app, request)) RECOVERY.probeBusy(SystemClock.elapsedRealtime()); }
            result.completeExceptionally(new IOException("网络检查仍在结束，请稍后再试", busy));
        }
        return result;
    }

    private static void finishProbe(Context context, Request request, CompletableFuture<Boolean> result, boolean automatic, boolean success) {
        synchronized (result) {
            if (result.isDone()) return;
            synchronized (LOCK) {
                long now = SystemClock.elapsedRealtime();
                if (current(context, request) && !LocalOnlyMode.manual(context)
                        && (!automatic || RECOVERY.delay(now, true, false) == 0)) {
                    boolean offline = RECOVERY.unreachable();
                    RECOVERY.probeFinished(now, success);
                    provenNetwork = success ? request.network : null;
                    if (offline != RECOVERY.unreachable()) revision++;
                }
            }
            notifyChanged(context);
            result.complete(available(context));
        }
    }

    @Override public void close() {
        synchronized (LOCK) {
            foreground = false;
            MainThread.HANDLER.removeCallbacks(check);
            LISTENERS.remove(listener);
            if (LISTENERS.isEmpty() && registeredManager != null) {
                registeredManager.unregisterNetworkCallback(callback);
                registeredManager = null; callback = null;
            }
        }
    }
}
