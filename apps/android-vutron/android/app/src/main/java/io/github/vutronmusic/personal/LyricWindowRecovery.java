package io.github.vutronmusic.personal;

/** Main-thread policy. A still-attached, system-hidden window is never a lost window. */
final class LyricWindowRecovery {
    private static final long[] BACKOFF_MS = { 1200L, 4000L, 12000L, 45_000L, 65_000L };
    private static final long STABLE_MS = 3000L;
    private static final long SIGNAL_COOLDOWN_MS = 60_000L;
    private int losses;
    private long retryAt, signalAfter, lastTrack, visibleSince = -1L;
    private boolean permissionLost, wasPlaying;

    void detached(long now) {
        visibleSince = -1L;
        if (losses < BACKOFF_MS.length) retryAt = now + BACKOFF_MS[losses++];
        else {
            retryAt = Long.MAX_VALUE;
            signalAfter = now + SIGNAL_COOLDOWN_MS;
        }
    }

    // After repeated external removals, time alone can no longer trigger a
    // retry. A genuine play/resume or a new playing track permits one attempt.
    void playback(long track, boolean playing, long now) {
        if (retryAt == Long.MAX_VALUE && now >= signalAfter && track > 0 && playing
                && (!wasPlaying || track != lastTrack)) retryAt = now + BACKOFF_MS[0];
        wasPlaying = playing;
        lastTrack = track;
    }

    void visible(long now) {
        if (losses == 0) return;
        if (visibleSince < 0L) visibleSince = now;
        if (now - visibleSince >= STABLE_MS) clear();
    }

    void clear() {
        losses = 0;
        retryAt = 0L;
        visibleSince = -1L;
    }

    /** Only a transition back to granted is a new authorization. */
    boolean permission(boolean granted) {
        boolean renewed = permissionLost && granted;
        permissionLost = !granted;
        if (renewed) clear();
        return renewed;
    }

    boolean mayAttach(long now, boolean hasParent, boolean playbackActive, boolean preview) {
        return !permissionLost && !hasParent && now >= retryAt && (playbackActive || preview);
    }
}
