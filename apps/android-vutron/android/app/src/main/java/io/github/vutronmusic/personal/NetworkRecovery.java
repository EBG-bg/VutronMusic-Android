package io.github.vutronmusic.personal;

/** Monotonic-time state for one default network. Accessed under MusicConnectivity's lock. */
final class NetworkRecovery {
    private static final long WINDOW_MS = 30_000L;
    private long firstFailure = -1, checkAt = -1, endpointCheckAfter;
    private long backoff = WINDOW_MS;
    private boolean unreachable;

    boolean unreachable() { return unreachable; }

    void reset() {
        unreachable = false;
        firstFailure = checkAt = -1;
        endpointCheckAfter = 0;
        backoff = WINDOW_MS;
    }

    // A single disconnect can be a stale keep-alive. Confirm it without account data.
    // Repeated failures of real requests also count when the lightweight HEAD succeeds.
    void requestFailed(long now) {
        if (unreachable) return;
        if (firstFailure >= 0 && now - firstFailure < WINDOW_MS) {
            probeFinished(now, false);
        } else {
            firstFailure = checkAt = now;
        }
    }

    // Multiple failed CDN candidates or a private server outage are not
    // independent failures of the main music API. Require a failed probe.
    boolean endpointFailed(long now) {
        if (unreachable || checkAt >= 0 || now < endpointCheckAfter) return false;
        checkAt = now;
        endpointCheckAfter = now + WINDOW_MS;
        return true;
    }

    void requestSucceeded() {
        if (!unreachable) firstFailure = checkAt = -1;
    }

    long delay(long now, boolean foreground, boolean manual) {
        return foreground && !manual && checkAt >= 0 ? Math.max(0, checkAt - now) : -1;
    }

    void probeFinished(long now, boolean reachable) {
        if (reachable) {
            if (unreachable) reset();
            else checkAt = -1;
        } else {
            unreachable = true;
            firstFailure = -1;
            checkAt = now + backoff;
            backoff = Math.min(120_000L, backoff * 2);
        }
    }

    void probeBusy(long now) {
        if (checkAt >= 0) checkAt = now + WINDOW_MS;
    }
}
