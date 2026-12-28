package io.github.vutronmusic.personal;

import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class PlaybackSleepPlanTest {
    @Test public void onlyAFadingFinalTrackNeedsMediaPositionReads() {
        assertFalse(PlaybackSleepPlan.none().needsTrackPosition());
        assertFalse(PlaybackSleepPlan.create("track", 0, 0, 0, 0, "one", false).needsTrackPosition());
        PlaybackSleepPlan countdown = PlaybackSleepPlan.create("duration", 10_000, 0, 5, 0, "", false);
        assertTrue(countdown.needsWallClock());
        assertFalse(countdown.needsTrackPosition());
        assertEquals(.5f, countdown.gain(7_500, 0, 0), .0001f);
        PlaybackSleepPlan two = PlaybackSleepPlan.create("count", 0, 2, 5, 0, "one", false);
        assertFalse(two.needsTrackPosition());
        assertFalse(two.needsWallClock());
        assertTrue(two.completed().needsTrackPosition());
        assertFalse(two.completed().completed().needsTrackPosition());
    }

    @Test public void legacyDeadlineAndNewRoundTripKeepWallClockExpiry() throws Exception {
        PlaybackSleepPlan legacy=PlaybackSleepPlan.read(null,8000);
        assertTrue(legacy.active());assertEquals(3000,legacy.remainingMs(5000));assertTrue(legacy.expires(8000));
        PlaybackSleepPlan plan=PlaybackSleepPlan.create("duration",10000,0,5,2000,"",false);
        PlaybackSleepPlan loaded=PlaybackSleepPlan.read(plan.json(4000),0);
        assertEquals(plan.deadline,loaded.deadline);assertEquals(8000,loaded.remainingMs(4000));assertFalse(loaded.expires(11999));
        assertTrue(loaded.expires(12000));assertEquals(0,loaded.remainingMs(13000));
    }
    @Test public void shortTimerDoesNotDropToAThirdAtTheStartOfLongRequestedFade(){
        PlaybackSleepPlan plan=PlaybackSleepPlan.create("duration",10000,0,30,2000,"",false);
        assertEquals(10000,plan.fadeWindowMs);assertEquals(1f,plan.gain(2000,0,0),0);
        assertEquals(.5f,plan.gain(7000,0,0),.0001f);assertEquals(0f,plan.gain(12000,0,0),0);
    }
    @Test public void naturalCompletionDecrementsAndManualTrackSelectionDoesNot(){
        PlaybackSleepPlan plan=PlaybackSleepPlan.create("count",0,3,5,0,"recording-one",false);
        assertSame(plan,plan.onTrack("other-recording"));assertEquals(3,plan.remainingTracks);
        plan=plan.completed();assertEquals(2,plan.remainingTracks);assertEquals(1f,plan.gain(0,100,5000),0);
        plan=plan.completed();assertTrue(plan.finalTrack());assertEquals(.5f,plan.gain(0,2500,5000),.0001f);
        assertFalse(plan.completed().active());
    }
    @Test public void currentTrackTimerCancelsOnDifferentRecordingButRetainsSameIdentity(){
        PlaybackSleepPlan plan=PlaybackSleepPlan.create("track",0,0,15,0,"cue:first",false);
        assertSame(plan,plan.onTrack("cue:first"));assertFalse(plan.onTrack("cue:second").active());
        assertFalse(plan.completed().json(0).optBoolean("active"));
    }
    @Test public void onlySongBoundaryModesConflictWithAbAndInputsAreBounded(){
        assertTrue(PlaybackSleepPlan.create("duration",1000,0,0,0,"",true).active());
        for(String mode:new String[]{"track","count"})assertThrows(IllegalArgumentException.class,()->PlaybackSleepPlan.create(mode,1000,1,0,0,"song",true));
        assertThrows(IllegalArgumentException.class,()->PlaybackSleepPlan.create("count",0,0,0,0,"song",false));
        assertThrows(IllegalArgumentException.class,()->PlaybackSleepPlan.create("count",0,101,0,0,"song",false));
        assertThrows(IllegalArgumentException.class,()->PlaybackSleepPlan.create("track",0,1,0,0,"",false));
        assertThrows(IllegalArgumentException.class,()->PlaybackSleepPlan.create("duration",999,0,0,0,"",false));
        assertThrows(IllegalArgumentException.class,()->PlaybackSleepPlan.create("duration",1000,0,3,0,"",false));
    }
    @Test public void malformedPersistenceDoesNotArmAnUnknownMode() throws Exception {
        assertFalse(PlaybackSleepPlan.read(new JSONObject().put("mode","other").put("remainingTracks",1),0).active());
        assertFalse(PlaybackSleepPlan.read(new JSONObject().put("mode","track").put("remainingTracks",1),0).active());
    }
    @Test public void deadlineWaitStartsOnlyAtExpiryAndRoundTrips() throws Exception {
        PlaybackSleepPlan timed = PlaybackSleepPlan.create("duration", 3000, 0, 5, 10, "", false).withEnding("track", false);
        org.junit.Assert.assertEquals(1f, timed.gain(3009, 500, 5000), 0f);
        org.junit.Assert.assertTrue(timed.blocksLoop());
        PlaybackSleepPlan waiting = PlaybackSleepPlan.read(timed.json(3010), 0).onDeadline("song", null, 0);
        org.junit.Assert.assertTrue(waiting.waiting());
        org.junit.Assert.assertEquals("song", waiting.trackKey);
        org.junit.Assert.assertFalse(waiting.completed().active());
        org.junit.Assert.assertFalse(timed.onDeadline("", null, 0).active());
        org.junit.Assert.assertThrows(IllegalArgumentException.class, () -> timed.withEnding("playlist", true));
    }
    @Test public void sequentialWaitFollowsEditsAndEndsWhenTheQueueChanges() throws Exception {
        org.json.JSONArray songs = new org.json.JSONArray();
        for (int i=1;i<=5;i++) songs.put(new JSONObject().put("id", i));
        PlaybackQueue.Snapshot q = PlaybackQueue.create(songs, 2);
        PlaybackSleepPlan waiting = PlaybackSleepPlan.create("duration",1000,0,0,0,"",false)
                .withEnding("playlist",false).onDeadline("song",q,0);
        assertEquals(3,waiting.remainingTracks);
        assertEquals(1,waiting.atQueue(q.at(4),0).remainingTracks);
        assertEquals(4,waiting.atQueue(q.appendNext(new JSONObject().put("id",22)),0).remainingTracks);
        assertFalse(waiting.atQueue(PlaybackQueue.create(songs, 2),0).active());
    }

    @Test public void switchingToShufflePreservesTheUnfinishedPartAndStopsOnSkip() throws Exception {
        org.json.JSONArray songs = new org.json.JSONArray();
        for (int i = 1; i <= 5; i++) songs.put(new JSONObject().put("id", i));
        PlaybackQueue.Snapshot queue = PlaybackQueue.create(songs, 2);
        PlaybackSleepPlan waiting = PlaybackSleepPlan.create("duration", 1000, 0, 0, 0, "", false)
                .withEnding("playlist", false).onDeadline("song", queue, 0);
        waiting = PlaybackSleepPlan.read(waiting.json(0), 0).atQueue(queue, 2);
        assertEquals(3, waiting.remainingTracks);
        assertEquals(3, waiting.shuffleNext(0));
        assertEquals(4, waiting.shuffleNext(1));
        assertFalse(waiting.stopBeforeWrap(queue, false));
        waiting = waiting.atQueue(queue.at(4), 2).atQueue(queue.at(3), 2);
        assertEquals(-1, waiting.shuffleNext(0));
        assertTrue(waiting.stopBeforeWrap(queue.at(3), false));
        assertFalse(waiting.stopBeforeWrap(queue.appendNext(new JSONObject().put("id", 11)), false));
        assertFalse(waiting.atQueue(queue.at(3), 0).stopBeforeWrap(queue.at(3), false));
        assertTrue(waiting.atQueue(queue.at(4), 1).stopBeforeWrap(queue.at(4), false));
    }

    @Test public void waitingShuffleVisitsEachTrackOnceAcrossAnInsertAndRestart() throws Exception {
        org.json.JSONArray songs = new org.json.JSONArray();
        for (int i=1;i<=5;i++) songs.put(new JSONObject().put("id", i));
        PlaybackQueue.Snapshot q = PlaybackQueue.create(songs, 2).appendNext(new JSONObject().put("id",99));
        PlaybackSleepPlan waiting = PlaybackSleepPlan.create("duration",1000,0,0,0,"",false)
                .withEnding("playlist",false).onDeadline("song",q,2);
        assertEquals(6,waiting.remainingTracks);
        java.util.Set<Long> ids = new java.util.HashSet<>();
        while (waiting.active()) {
            assertTrue(ids.add(q.current().getLong("id")));
            waiting = PlaybackSleepPlan.read(waiting.json(0),0).completed();
            if (!waiting.active()) break;
            q = q.upNext.length() > 0 ? q.consumeNext(0) : q.at(waiting.shuffleNext(1));
            waiting = waiting.atQueue(q,2);
        }
        assertEquals(6,ids.size());
    }

    @Test public void waitListIncludesPendingAndRemainingPagesOnlyOnce() throws Exception {
        org.json.JSONArray rows = new org.json.JSONArray();
        for (int i = 1; i <= 4; i++) rows.put(new org.json.JSONObject().put("id",i));
        PlaybackQueue.Snapshot queue = PlaybackQueue.create(rows, 2).appendNext(new org.json.JSONObject().put("id",9));
        PlaybackSleepPlan waiting = PlaybackSleepPlan.create("duration", 1000, 0, 0, 0, "", false)
                .withEnding("playlist", false).onDeadline("song", queue, 1);
        org.junit.Assert.assertEquals(3, waiting.remainingTracks);
        waiting = PlaybackSleepPlan.read(waiting.completed().extend(150).json(1001),0);
        org.junit.Assert.assertTrue(waiting.waitQueue());
        org.junit.Assert.assertEquals(152, waiting.remainingTracks);
        org.junit.Assert.assertEquals(queue.token, waiting.queueToken);
        for (int i = 0; i < 152; i++) waiting = waiting.completed();
        org.junit.Assert.assertFalse(waiting.active());
    }
}
