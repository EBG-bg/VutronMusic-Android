package io.github.vutronmusic.personal;

import android.content.SharedPreferences;
import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.InterruptedIOException;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.Assert.*;

public class SearchSuggestionsTest {
    @Test public void anonymousHintsUseOneBoundedEncodedQueryAndNoSession() {
        String text = "钢琴 & piano + #1";
        okhttp3.Request request = AnonymousMusicHttp.suggestions(text).request();
        assertEquals("GET", request.method());
        assertEquals("music.163.com", request.url().host());
        assertEquals("/api/search/suggest/keyword", request.url().encodedPath());
        assertEquals(text, request.url().queryParameter("s"));
        assertEquals("6", request.url().queryParameter("limit"));
        assertEquals(2, request.url().querySize());
        assertNull(request.header("Cookie"));
        assertNull(request.header("Authorization"));
        assertEquals("HEAD", AnonymousMusicHttp.probe().request().method());
        assertEquals("", SearchSuggestions.keywords("  "));
        assertEquals("", SearchSuggestions.keywords("a\rb"));
        assertEquals("", SearchSuggestions.keywords("x".repeat(201)));
    }

    @Test public void resultsRetainRankAndExcludeDuplicatesEmptyAndNonTextValues() throws Exception {
        String body = """
                {"code":200,"result":{"allMatch":[{"keyword":" Piano  "},{"keyword":"piano"},
                  {"keyword":123},{"keyword":null},null,{"keyword":""},{"keyword":"钢琴"},
                  {"keyword":"3"},{"keyword":"4"},{"keyword":"5"},{"keyword":"6"},{"keyword":"7"}]}}
                """;
        assertEquals(List.of("Piano","钢琴","3","4","5","6"), SearchSuggestions.read(input(body), () -> true));
        for (String invalid : List.of("bad json", body.replace("200", "401"), " ".repeat(33_000) + body))
            assertTrue(SearchSuggestions.read(input(invalid), () -> true).isEmpty());
    }

    @Test public void modeOrAccountChangeCancelsBeforeSendingAndBeforePublishing() {
        assertThrows(InterruptedIOException.class, () -> SearchSuggestions.fetch("piano", () -> false));
        assertThrows(InterruptedIOException.class, () -> SearchSuggestions.read(input("{}"), () -> false));
    }

    @Test public void requestVersionsFollowBothStoredValuesAndRollback() {
        Map<String, String> saved = new HashMap<>();
        SharedPreferences prefs = preferences(saved);
        var guest = new SessionStore.Version(prefs);
        assertFalse(guest.hasData());
        assertTrue(guest.current());
        saved.put("iv", "iv-a");
        saved.put("data", "encrypted-a");
        assertFalse(guest.current());
        var first = new SessionStore.Version(prefs);
        assertTrue(first.hasData());
        assertTrue(first.current());
        assertNotEquals(guest.groupKey(), first.groupKey());
        assertEquals(first.groupKey(), new SessionStore.Version(prefs).groupKey());
        assertFalse(first.groupKey().contains("encrypted-a"));
        saved.put("iv", "iv-b");
        assertFalse(first.current());
        assertNotEquals(first.groupKey(), new SessionStore.Version(prefs).groupKey());
        saved.put("iv", "iv-a");
        saved.put("data", "encrypted-b");
        assertFalse(first.current());
        assertNotEquals(first.groupKey(), new SessionStore.Version(prefs).groupKey());
        saved.put("data", "encrypted-a");
        assertTrue(first.current());
        saved.clear();
        assertFalse(first.current());
        assertTrue(guest.current());
    }

    @Test public void aQueuedReadCannotOpenALaterSessionEvenWhenTheAccountIsRestored() {
        Map<String, String> saved = new HashMap<>(Map.of("iv", "one", "data", "encrypted"));
        var login = new SessionStore.Version(preferences(saved));
        // No context is needed. The stale request must stop before accessing the keystore.
        saved.put("iv", "after-login");
        assertThrows(InterruptedIOException.class, () -> login.loadIfCurrent(null));
        saved.clear();
        assertThrows(InterruptedIOException.class, () -> login.loadIfCurrent(null));
        var guest = new SessionStore.Version(preferences(saved));
        saved.put("iv", "one");
        saved.put("data", "encrypted");
        assertTrue(login.current());
        assertThrows(InterruptedIOException.class, () -> guest.loadIfCurrent(null));
    }

    @Test public void unreadableStoredFieldsCannotKeepAnAuthenticatedReadAlive() {
        Map<String, Object> saved = new HashMap<>(Map.of("iv", "one", "data", "encrypted"));
        SharedPreferences prefs = preferences(saved);
        var session = new SessionStore.Version(prefs);
        saved.put("iv", 1);
        assertFalse(session.current());
        saved.put("iv", "one");
        saved.put("data", false);
        assertFalse(session.current());
        assertFalse(new SessionStore.Version(prefs).hasData());
    }

    @Test public void eachChunkAndEndOfStreamCheckForAccountChanges() {
        for (int stop : List.of(1, 2, 3)) {
            Map<String, String> saved = new HashMap<>(Map.of("iv", "one", "data", "encrypted"));
            var session = new SessionStore.Version(preferences(saved));
            var checks = new AtomicInteger();
            assertThrows(InterruptedIOException.class, () -> SearchSuggestions.read(input(" ".repeat(4096) + "{}"), () -> {
                if (checks.incrementAndGet() == stop) saved.clear();
                return session.current();
            }));
            assertEquals(stop, checks.get());
        }
    }

    @Test public void responseLimitIsInclusiveInUtf8Bytes() throws Exception {
        String body = "{\"code\":200,\"result\":{\"allMatch\":[{\"keyword\":\"钢琴\"}]}}";
        String exact = body + " ".repeat(32 * 1024 - body.getBytes(StandardCharsets.UTF_8).length);
        assertEquals(List.of("钢琴"), SearchSuggestions.read(input(exact), () -> true));
        assertTrue(SearchSuggestions.read(input(exact + " "), () -> true).isEmpty());
    }

    private static SharedPreferences preferences(Map<String, ?> saved) {
        return (SharedPreferences) Proxy.newProxyInstance(SharedPreferences.class.getClassLoader(),
                new Class<?>[]{SharedPreferences.class}, (proxy, method, args) -> {
                    if ("getString".equals(method.getName())) return saved.containsKey(args[0]) ? (String) saved.get(args[0]) : args[1];
                    throw new UnsupportedOperationException(method.getName());
                });
    }

    @Test public void scopeCancellationAbortsActiveCallOnceAndLeavesDetachedCallAlone() throws Exception {
        NetworkReadScope scope = new NetworkReadScope();
        AtomicInteger calls = new AtomicInteger();
        CountDownLatch closed = new CountDownLatch(1);
        var active = AnonymousMusicHttp.suggestions("piano");
        var completed = AnonymousMusicHttp.suggestions("music");
        scope.run(() -> {
            NetworkReadScope.attach(completed, completed::cancel);
            NetworkReadScope.detach(completed);
            NetworkReadScope.attach(active, () -> { active.cancel(); calls.incrementAndGet(); closed.countDown(); });
            scope.cancel(); scope.cancel();
            assertThrows(InterruptedIOException.class, NetworkReadScope::check);
            return null;
        });
        assertTrue(closed.await(2, TimeUnit.SECONDS));
        assertTrue(active.isCanceled());
        assertEquals(1, calls.get());
        assertFalse(completed.isCanceled());
    }

    private static ByteArrayInputStream input(String body) {
        return new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8));
    }
}
