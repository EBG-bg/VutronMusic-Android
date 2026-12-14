package io.github.vutronmusic.personal;

import org.junit.Test;
import static org.junit.Assert.*;

public class LyricWindowPolicyTest {
    @Test public void touchPriorityUsesTheDevicesActualOpacityLimit() {
        assertEquals(.475f, LyricOverlaySettings.windowOpacity(true, true, .5f), .0001f);
        assertEquals(.76f, LyricOverlaySettings.windowOpacity(true, true, .8f), .0001f);
        assertEquals(0f, LyricOverlaySettings.windowOpacity(true, true, 0f), 0f);
        assertEquals(0f, LyricOverlaySettings.windowOpacity(true, true, Float.NaN), 0f);
        assertEquals(0f, LyricOverlaySettings.windowOpacity(true, true, -1f), 0f);
        assertEquals(0f, LyricOverlaySettings.windowOpacity(true, true, 2f), 0f);
    }

    @Test public void clickThroughOpacityStaysBelowEverySupportedSystemLimit() {
        for (int value = 1; value <= 1000; value++) {
            float limit = value / 1000f;
            float opacity = LyricOverlaySettings.windowOpacity(true, true, limit);
            assertTrue(opacity >= 0f && opacity < limit);
        }
    }

    @Test public void normalDisplayKeepsFullWindowOpacity() {
        assertEquals(1f, LyricOverlaySettings.windowOpacity(true, false, .5f), 0f);
        assertEquals(1f, LyricOverlaySettings.windowOpacity(false, true, .5f), 0f);
    }

    @Test public void playbackAndLoadingAreActiveButPauseIsNot() {
        assertFalse(LyricVisibility.hasActivePlayback(false, false));
        assertTrue(LyricVisibility.hasActivePlayback(true, false));
        assertTrue(LyricVisibility.hasActivePlayback(false, true));
        assertTrue(LyricVisibility.hasActivePlayback(true, true));
    }

    @Test public void explicitPausedPreviewRemainsAvailableWithoutAutomaticRecovery() {
        LyricVisibility state = new LyricVisibility();
        state.visible(false, false, true, 0, 1000, 0);
        assertFalse(state.visible(false, false, true, 3000, 4000, 0));
        assertFalse(LyricVisibility.hasActivePlayback(false, false));
        state.preview(3000);
        assertTrue(state.visible(false, false, true, 3001, 4001, 0));
        assertFalse(state.visible(false, false, true, 6000, 7000, 0));
    }

    @Test public void deniedWindowStaysSuspendedThroughTicksAndAudioFocusChangesUntilForeground() {
        LyricVisibility state = new LyricVisibility();
        assertTrue(state.visible(true, false, true, 10, 1000, 0));
        state.suspendWindow();
        assertFalse(state.visible(true, false, true, 20, 1010, 0));
        assertFalse(state.visible(false, false, true, 30, 1020, 0));
        assertFalse(state.visible(false, true, true, 40_000, 41000, 0));
        assertFalse(state.visible(true, false, true, 80_000, 81000, 0));
        state.allowWindow();
        assertTrue(state.visible(true, false, true, 80_100, 81100, 0));
    }

    @Test public void foregroundDoesNotCancelTemporaryHideAndExplicitRestoreClearsSuspension() {
        LyricVisibility state = new LyricVisibility();
        state.suspendWindow();
        state.allowWindow();
        assertFalse(state.visible(true, false, true, 0, 1000, 31000));
        assertTrue(state.visible(true, false, true, 30000, 31000, 31000));
        state.suspendWindow();
        state.preview(31000);
        assertTrue(state.visible(false, false, true, 31001, 32001, 0));
    }

    @Test public void detachedWindowsUseBoundedBackoffAndStopTimeOnlyRetries() {
        LyricWindowRecovery recovery = new LyricWindowRecovery();
        long now = 10_000L;
        long[] delays = { 1200L, 4000L, 12000L, 45000L, 65000L };
        for (long delay : delays) {
            recovery.detached(now);
            assertFalse(recovery.mayAttach(now + delay - 1L, false, true, false));
            assertTrue(recovery.mayAttach(now + delay, false, true, false));
            now += delay;
        }
        recovery.detached(now);
        assertFalse(recovery.mayAttach(now + 10_000_000L, false, true, false));
        assertFalse(recovery.mayAttach(now + 10_000_000L, false, false, true));
    }

    @Test public void terminalRecoveryNeedsNewPlaybackSignalAndPermissionRenewal() {
        LyricWindowRecovery recovery = new LyricWindowRecovery();
        long now = 1_000L;
        long[] delays = { 1200L, 4000L, 12000L, 45000L, 65000L };
        for (long delay : delays) {
            recovery.detached(now);
            now += delay;
            assertTrue(recovery.mayAttach(now, false, true, false));
        }
        recovery.playback(51L, true, now - 1000L);
        recovery.detached(now);
        assertFalse(recovery.mayAttach(now + 1_000_000L, false, true, false));
        recovery.playback(52L, true, now + 100L);
        recovery.playback(52L, true, now + 60_001L);
        assertFalse(recovery.mayAttach(now + 61_201L, false, true, false));
        recovery.playback(53L, true, now + 60_002L);
        assertTrue(recovery.mayAttach(now + 61_203L, false, true, false));

        recovery.permission(false);
        assertFalse(recovery.mayAttach(Long.MAX_VALUE, false, true, false));
        assertTrue(recovery.permission(true));
        assertTrue(recovery.mayAttach(now, false, true, false));
    }

    @Test public void attachedOrInactiveWindowsCannotBeRecovered() {
        LyricWindowRecovery recovery = new LyricWindowRecovery();
        assertFalse(recovery.mayAttach(10_000L, true, true, false));
        assertFalse(recovery.mayAttach(10_000L, false, false, false));
        assertTrue(recovery.mayAttach(10_000L, false, false, true));
    }

    @Test public void stalePlaybackHostReleaseCannotDetachCurrentOwner() {
        LyricOverlayHosts<String> hosts = new LyricOverlayHosts<>();
        String preview = new String("preview");
        Object currentHost = new Object();
        assertTrue(hosts.attachStandalone(preview));
        assertSame(preview, hosts.takeOver(currentHost));
        assertFalse(hosts.releaseStandalone(preview));
        assertTrue(hosts.hasHost());
        assertTrue(hosts.releasePlayback(currentHost));
        assertFalse(hosts.hasHost());

        Object oldHost = new Object();
        hosts.takeOver(oldHost);
        hosts.takeOver(currentHost);
        assertFalse(hosts.releasePlayback(oldHost));
        assertTrue(hosts.hasHost());
        assertTrue(hosts.releasePlayback(currentHost));
        assertFalse(hosts.hasHost());
    }
}
