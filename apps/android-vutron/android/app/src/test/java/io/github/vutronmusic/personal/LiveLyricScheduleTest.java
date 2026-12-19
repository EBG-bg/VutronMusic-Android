package io.github.vutronmusic.personal;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static io.github.vutronmusic.personal.LiveLyricSchedule.Mode.*;
import static org.junit.Assert.*;

public class LiveLyricScheduleTest {
    private final List<Runnable> queued = new ArrayList<>();
    private long now = 10_000, until, delay;
    private boolean enabled = true, playing = true, allowed = true;
    private int refreshes;
    private LiveLyricSchedule.Mode refreshed;
    private final LiveLyricSchedule schedule = new LiveLyricSchedule((task, ms) -> {
        queued.add(task);
        delay = ms;
    }, queued::remove, () -> {
        refreshes++;
        refreshed = select();
    });

    private LiveLyricSchedule.Mode select() {
        return schedule.select(enabled, playing, until, now, () -> allowed);
    }

    private Runnable hide() {
        until = now + LyricVisibility.TEMPORARY_HIDE_MS;
        assertEquals(RESTORE, select());
        assertEquals(1, queued.size());
        assertEquals(30_000, delay);
        return queued.get(0);
    }

    @Test public void repeatedHideReplacesTheOnlyDeadlineAndDoesNotRestoreTheOldSource() {
        assertEquals(LYRICS, select());
        Runnable first = hide();
        now += 5_000;
        assertEquals(RESTORE, select());
        assertSame(first, queued.get(0));
        Runnable extended = hide();
        assertNotSame(first, extended);
        now += 25_000;
        first.run();
        assertEquals(0, refreshes);
        assertEquals(RESTORE, select());
        now += 5_000;
        queued.remove(0).run();
        assertEquals(1, refreshes);
        assertEquals(LYRICS, refreshed);
        assertTrue(queued.isEmpty());
    }

    @Test public void hidingSurvivesPauseAndTrackChangeButExpiryUsesCurrentPlayback() {
        hide();
        playing = false;
        assertEquals(RESTORE, select());
        playing = true;
        assertEquals(RESTORE, select());
        playing = false;
        now = until;
        queued.remove(0).run();
        assertEquals(OFF, refreshed);
        playing = true;
        assertEquals(LYRICS, select());
    }

    @Test public void restoreAndServiceStopInvalidateOutstandingCallbacks() {
        Runnable first = hide();
        until = 0;
        schedule.restored();
        assertEquals(LYRICS, select());
        first.run();
        assertTrue(queued.isEmpty());
        Runnable second = hide();
        schedule.cancel();
        second.run();
        assertTrue(queued.isEmpty());
        assertEquals(0, refreshes);
    }

    @Test public void closingOrLosingTheChannelReleasesTheCardAndCancelsExpiry() {
        Runnable first = hide();
        allowed = false;
        assertEquals(OFF, select());
        assertTrue(queued.isEmpty());
        first.run();
        allowed = true;
        assertEquals(RESTORE, select());
        Runnable next = queued.get(0);
        enabled = false;
        assertEquals(OFF, select());
        now = until;
        next.run();
        assertEquals(0, refreshes);
        assertEquals(OFF, select());
        assertTrue(queued.isEmpty());
    }

    @Test public void dismissalIsRespectedUntilExplicitRestoreOrReenable() {
        Runnable pending = hide();
        schedule.dismissed();
        assertEquals(OFF, select());
        pending.run();
        assertEquals(0, refreshes);
        until = 0;
        assertEquals(OFF, select());
        schedule.restored();
        assertEquals(LYRICS, select());
        schedule.dismissed();
        enabled = false;
        assertEquals(OFF, select());
        enabled = true;
        assertEquals(LYRICS, select());
    }

    @Test public void inactivePathsDoNotCreateNotificationChannelsOrScheduleTimers() {
        assertEquals(OFF, schedule.select(false, true, now + 100, now, () -> { throw new AssertionError(); }));
        assertEquals(OFF, schedule.select(true, false, 0, now, () -> { throw new AssertionError(); }));
        assertTrue(queued.isEmpty());
    }

    @Test public void standaloneForegroundAndNewerPlaybackAreProtectedFromStaleCallbacks() {
        LyricOverlayHosts<Object> hosts = new LyricOverlayHosts<>();
        Object standalone = new Object(), old = new Object(), current = new Object();
        assertTrue(hosts.attachStandalone(standalone));
        assertFalse(hosts.setLiveNotice(old, true));
        assertFalse(hosts.liveNotice());
        assertSame(standalone, hosts.takeOver(old));
        assertTrue(hosts.setLiveNotice(old, true));
        assertFalse(hosts.releaseStandalone(standalone));
        assertNull(hosts.takeOver(old));
        assertTrue(hosts.liveNotice());
        assertFalse(hosts.setLiveNotice(old, true));
        assertNull(hosts.takeOver(current));
        assertFalse(hosts.liveNotice());
        assertTrue(hosts.setLiveNotice(current, true));
        assertFalse(hosts.setLiveNotice(old, false));
        assertFalse(hosts.releasePlayback(old));
        assertTrue(hosts.liveNotice());
        assertTrue(hosts.setLiveNotice(current, false));
        assertFalse(hosts.liveNotice());
        assertTrue(hosts.releasePlayback(current));
        assertFalse(hosts.setLiveNotice(current, true));
    }
}
