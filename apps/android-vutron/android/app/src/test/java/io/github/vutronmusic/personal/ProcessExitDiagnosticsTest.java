package io.github.vutronmusic.personal;

import android.app.ApplicationExitInfo;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class ProcessExitDiagnosticsTest {
    @Test public void exitClassificationsSeparateSignalsCrashesAndSelfExits() {
        String[] reasons = {"unknown", "exit_self", "signal", "low_memory", "crash", "native_crash",
                "anr", "initialization_failure", "permission_change", "resource", "user_requested",
                "user_stopped", "dependency", "other", "freezer", "package_state", "updated"};
        for (int i = 0; i < reasons.length; i++) assertEquals(reasons[i], ProcessExitDiagnostics.reason(i));
        assertEquals("other", ProcessExitDiagnostics.reason(999));
        assertEquals("signal", ProcessExitDiagnostics.reason(ApplicationExitInfo.REASON_SIGNALED));
    }

    @Test public void pauseSnapshotIsBoundedAndOnlyIncludesTimestampAndTwoFlags() throws Exception {
        for (int mask = 0; mask < 4; mask++) {
            boolean playback = (mask & 1) != 0;
            boolean window = (mask & 2) != 0;
            byte[] bytes = ProcessExitDiagnostics.pauseSummary(1000, playback, window);
            assertEquals(11, bytes.length);
            JSONObject snapshot = ProcessExitDiagnostics.readPause(bytes, 2000);
            assertEquals(3, snapshot.length());
            assertEquals(1000, snapshot.getLong("timestamp"));
            assertEquals(playback, snapshot.getBoolean("playbackActive"));
            assertEquals(window, snapshot.getBoolean("overlayAttached"));
        }
    }

    @Test public void unrelatedOrInvalidSnapshotsAreOmitted() throws Exception {
        byte[] bytes = ProcessExitDiagnostics.pauseSummary(1000, true, true);
        assertNull(ProcessExitDiagnostics.readPause(null, 2000));
        assertNull(ProcessExitDiagnostics.readPause(new byte[3], 2000));
        assertNull(ProcessExitDiagnostics.readPause(bytes, 999));
        bytes[10] = 4;
        assertNull(ProcessExitDiagnostics.readPause(bytes, 2000));
        bytes[10] = 0;
        bytes[0] = 0;
        assertNull(ProcessExitDiagnostics.readPause(bytes, 2000));
    }
}
