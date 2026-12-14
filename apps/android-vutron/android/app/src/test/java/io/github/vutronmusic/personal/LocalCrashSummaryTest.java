package io.github.vutronmusic.personal;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import static org.junit.Assert.*;

public class LocalCrashSummaryTest {
    @Rule public final TemporaryFolder files = new TemporaryFolder();
    private static final String APP = "io.github.vutronmusic.personal.";

    @Test public void causeAndFirstAppFrameAreBoundedWithoutMessagesOrPaths() throws Exception {
        File file = files.newFile();
        Throwable cause = new IllegalArgumentException("private-user-input");
        cause.setStackTrace(new StackTraceElement[]{
                new StackTraceElement("android.view.View", "draw", "private-path", 1),
                new StackTraceElement(APP + "AndroidLyricOverlayService$TimedLyricView", "drawRow", "private-path", 905),
                new StackTraceElement(APP + "Other", "privateExtraMethod", null, 10)
        });
        LocalCrashSummary.write(file, 123, 1000, new RuntimeException("private-wrapper", cause));
        assertTrue(file.length() > 0 && file.length() <= 280);
        assertFalse(new String(Files.readAllBytes(file.toPath()), StandardCharsets.ISO_8859_1).contains("private"));
        LocalCrashSummary.Entry row = LocalCrashSummary.read(file);
        assertEquals("java.lang.IllegalArgumentException", row.type());
        assertEquals("AndroidLyricOverlayService$TimedLyricView.drawRow:905", row.frame());
        assertEquals(3, row.matchingCrash(123, 1200).length());
        assertNull(row.matchingCrash(124, 1200));
        assertNull(row.matchingCrash(123, 900));
        assertNull(row.matchingCrash(123, 31001));
    }

    @Test public void onlyOneRecordAndNoUntrustedStackTextAreRetained() throws Exception {
        File file = files.newFile();
        LocalCrashSummary.write(file, 101, 1000, new RuntimeException("old"));
        Throwable later = new IllegalStateException("new");
        later.setStackTrace(new StackTraceElement[]{
                new StackTraceElement("outside.Other", "run", "sample", 1),
                new StackTraceElement(APP + "Fake", "path/to/something", "sample", 1),
                new StackTraceElement(APP + "Fake", "x".repeat(500), "sample", 1)
        });
        LocalCrashSummary.write(file, 102, 2000, later);
        LocalCrashSummary.Entry row = LocalCrashSummary.read(file);
        assertEquals("java.lang.IllegalStateException", row.type());
        assertEquals("", row.frame());
        assertNull(row.matchingCrash(101, 2500));
        Files.write(file.toPath(), new byte[]{1, 2, 3});
        assertNull(LocalCrashSummary.read(file));
        Files.write(file.toPath(), new byte[281]);
        assertNull(LocalCrashSummary.read(file));
    }

    @Test public void alwaysForwardsOriginalThreadAndFailureEvenOnWriteFailure() throws Exception {
        Thread thread = Thread.currentThread();
        RuntimeException failure = new RuntimeException("sample");
        AtomicInteger calls = new AtomicInteger();
        Thread.UncaughtExceptionHandler previous = (t, e) -> {
            assertSame(thread, t);
            assertSame(failure, e);
            calls.incrementAndGet();
        };
        new LocalCrashSummary(files.getRoot(), 11, previous).uncaughtException(thread, failure);
        File file = files.newFile();
        LocalCrashSummary handler = new LocalCrashSummary(file, 11, previous);
        handler.uncaughtException(thread, failure);
        assertNotNull(LocalCrashSummary.read(file));
        handler.uncaughtException(thread, failure);
        assertEquals(3, calls.get());
    }
}
