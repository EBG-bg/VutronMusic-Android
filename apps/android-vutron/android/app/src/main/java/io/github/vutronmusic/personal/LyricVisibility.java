package io.github.vutronmusic.personal;

/** A denied window stays suspended until explicit restore or renewed permission. */
final class LyricVisibility {
    static final long PAUSE_GRACE_MS = 3000L;
    static final long TEMPORARY_HIDE_MS = 30_000L;
    private long pausedAt = -1L;
    private long previewUntil;
    private boolean windowSuspended;

    static boolean hasActivePlayback(boolean playing, boolean loading) { return playing || loading; }

    void suspendWindow() { windowSuspended = true; }
    void allowWindow() { windowSuspended = false; }
    void preview(long elapsedNow) { allowWindow(); previewUntil = elapsedNow + PAUSE_GRACE_MS; }
    boolean previewing(long elapsedNow) { return previewUntil > elapsedNow; }

    boolean visible(boolean playing, boolean loading, boolean hasTrack, long elapsedNow,
                    long wallNow, long hiddenUntil) {
        boolean active = hasActivePlayback(playing, loading);
        if (active) pausedAt = -1L;
        else if (pausedAt < 0) pausedAt = elapsedNow;
        if (windowSuspended || hiddenUntil > wallNow) return false;
        if (previewing(elapsedNow)) return true;
        return hasTrack && (active || elapsedNow - pausedAt < PAUSE_GRACE_MS);
    }
}
