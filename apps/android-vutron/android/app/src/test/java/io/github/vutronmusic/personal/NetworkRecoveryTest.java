package io.github.vutronmusic.personal;

import org.junit.Test;
import static org.junit.Assert.*;

public class NetworkRecoveryTest {
    private final NetworkRecovery state = new NetworkRecovery();

    @Test public void aDisconnectedKeepAliveAloneRequestsConfirmation() {
        state.requestFailed(100);
        assertFalse(state.unreachable());
        assertEquals(0, state.delay(100, true, false));
        state.probeFinished(200, true);
        assertFalse(state.unreachable());
        assertEquals(-1, state.delay(200, true, false));
        state.requestSucceeded();
        state.requestFailed(400);
        assertFalse(state.unreachable());
    }

    @Test public void consecutiveRealFailuresOverrideAnOptimisticHeadAndLateResults() {
        state.requestFailed(100);
        state.probeFinished(200, true);
        state.requestFailed(12_000);
        assertTrue(state.unreachable());
        state.requestSucceeded();
        assertTrue(state.unreachable());
        assertEquals(30_000, state.delay(12_000, true, false));
        state.probeFinished(42_001, true);
        assertFalse(state.unreachable());
        assertEquals(-1, state.delay(42_001, true, false));
    }

    @Test public void oldFailuresDoNotFollowNetworkChangesOrAccumulateAcrossTheWindow() {
        state.requestFailed(0);
        state.requestFailed(30_001);
        assertFalse(state.unreachable());
        state.reset();
        state.requestFailed(30_002);
        assertFalse(state.unreachable());
    }

    @Test public void failedConfirmationEntersOfflineAndBacksOffOnlyInAutomaticForegroundMode() {
        state.requestFailed(1);
        state.probeFinished(3_001, false);
        assertTrue(state.unreachable());
        assertEquals(-1, state.delay(42_000, false, false));
        assertEquals(-1, state.delay(42_000, true, true));
        assertEquals(0, state.delay(42_000, true, false));
        state.probeFinished(42_000, false);
        assertEquals(60_000, state.delay(42_000, true, false));
        state.probeFinished(102_000, false);
        assertEquals(120_000, state.delay(102_000, true, false));
        state.probeFinished(222_000, false);
        assertEquals(120_000, state.delay(222_000, true, false));
        state.reset();
        assertFalse(state.unreachable());
        assertEquals(-1, state.delay(222_100, true, false));
    }

    @Test public void oneMediaOrPrivateServerCannotTripGlobalOfflineWhileTheProbeSucceeds() {
        assertTrue(state.endpointFailed(1));
        assertFalse(state.endpointFailed(50));
        state.probeFinished(100, true);
        assertFalse(state.endpointFailed(1_000));
        assertTrue(state.endpointFailed(31_000));
        assertFalse(state.unreachable());
        state.probeBusy(31_010);
        assertFalse(state.unreachable());
        assertEquals(30_000, state.delay(31_010, true, false));
    }
}
