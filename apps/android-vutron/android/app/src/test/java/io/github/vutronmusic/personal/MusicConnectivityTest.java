package io.github.vutronmusic.personal;

import org.json.JSONObject;
import org.junit.Test;

import java.io.EOFException;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CancellationException;

import static org.junit.Assert.*;

public class MusicConnectivityTest {
    @Test public void eachDefaultNetworkAnnouncesOnceEvenIfItsInitialPolicyMatches() {
        MusicConnectivity.RouteChanges events = new MusicConnectivity.RouteChanges();
        MusicConnectivity.Policy cellular = new MusicConnectivity.Policy(true, true, false, false);
        events.reset(cellular);
        assertTrue(events.available());
        for (int i = 0; i < 100; i++) {
            assertFalse(events.update(new MusicConnectivity.Policy(true, true, false, false)));
        }
        assertFalse(events.available());
        events.reset(null);
        assertTrue(events.available());
        assertTrue(events.update(cellular));
        assertFalse(events.update(cellular));
        // Legacy callbacks can report capabilities before an availability event.
        events.reset(cellular);
        assertTrue(events.update(cellular));
        assertFalse(events.available());
    }

    @Test public void eachCapabilityUsedForNetworkPolicyTriggersAnUpdate() {
        MusicConnectivity.RouteChanges events = new MusicConnectivity.RouteChanges();
        MusicConnectivity.Policy initial = new MusicConnectivity.Policy(true, true, false, false);
        assertTrue(events.update(initial));
        for (MusicConnectivity.Policy change : List.of(
                new MusicConnectivity.Policy(false, true, false, false),
                new MusicConnectivity.Policy(true, false, false, false),
                new MusicConnectivity.Policy(true, true, true, false),
                new MusicConnectivity.Policy(true, true, false, true))) {
            assertTrue(events.update(change));
            assertFalse(events.update(change));
            assertTrue(events.update(initial));
        }
    }

    @Test public void detectsRealTransportFailuresIncludingAndroidConnectionClosed() {
        for (Throwable failure : List.of(new IOException("connection closed"),
                new IOException("Unexpected end of stream on Connection{example.invalid}"),
                new SocketException("Connection reset by peer"), new EOFException(),
                new SocketTimeoutException("Read timed out"), new InterruptedIOException("timeout"),
                new AndroidPluginManager.PluginFailure("ECONNRESET", "socket hang up"))) {
            assertTrue(failure.toString(), MusicConnectivity.isUnreachable(new IOException("wrapped", failure)));
        }
    }

    @Test public void cancellationAuthBusinessErrorsAndLocalFailuresRemainLocal() {
        for (Throwable failure : List.of(new IOException("HTTP 503"), new IOException("timeout (HTTP 504)"),
                new InterruptedIOException("REQUEST_CANCELLED"), new CancellationException(),
                new NeteaseApi.CommentFailure(401, "connection closed"),
                new AndroidPluginManager.PluginFailure("PLUGIN_TIMEOUT", "plugin worker timed out"),
                new AndroidPluginManager.PluginFailure("PLUGIN_AUTH", "connection closed"),
                new PluginMedia.StaleAccount(), new EmbeddedSources.LocalTransportFailure(new SocketTimeoutException()))) {
            assertFalse(failure.toString(), MusicConnectivity.isUnreachable(failure));
        }
        InterruptedIOException cancelled = new InterruptedIOException("REQUEST_CANCELLED");
        cancelled.addSuppressed(new IOException("connection closed"));
        assertFalse(MusicConnectivity.isUnreachable(cancelled));
        IOException reset = new IOException("connection closed");
        reset.initCause(new CancellationException());
        assertFalse(MusicConnectivity.isUnreachable(reset));
    }

    @Test public void observedApiReportsTheTransportButNeverAServiceRejectionAsAnOutage() throws Exception {
        List<IOException> observed = new ArrayList<>();
        JSONObject unauthorized = new JSONObject("{\"code\":401}");
        NeteaseApi rejected = new NeteaseApi("", () -> true, (path, args, weapi) -> unauthorized)
                .observeNetwork(() -> observed::add);
        assertThrows(IOException.class, () -> rejected.playlists(1));
        assertEquals(1, observed.size());
        assertNull(observed.get(0));
        NeteaseApi dropped = new NeteaseApi("", () -> true, (path, args, weapi) -> {
            throw new IOException("connection closed");
        }).observeNetwork(() -> observed::add);
        assertThrows(IOException.class, () -> dropped.playlists(1));
        assertEquals(2, observed.size());
        assertTrue(MusicConnectivity.isUnreachable(observed.get(1)));
    }

    @Test public void cancelledReadDoesNotReportTheResultOfDisconnectingItsSocket() {
        NetworkReadScope scope = new NetworkReadScope();
        List<IOException> observed = new ArrayList<>();
        NeteaseApi api = new NeteaseApi("", () -> true, (path, args, weapi) -> {
            scope.cancel();
            throw new IOException("connection closed");
        }).observeNetwork(() -> observed::add);
        assertThrows(InterruptedIOException.class, () -> scope.run(() -> api.playlists(1)));
        assertTrue(observed.isEmpty());
    }
}
