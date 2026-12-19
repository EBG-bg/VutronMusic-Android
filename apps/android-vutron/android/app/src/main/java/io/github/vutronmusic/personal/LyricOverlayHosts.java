package io.github.vutronmusic.personal;

/** Main-thread handoff. An obsolete service callback cannot release a newer host. */
final class LyricOverlayHosts<T> {
    private Object playback;
    private T standalone;
    private boolean liveNotice;

    T takeOver(Object token) {
        if (playback != token) liveNotice = false;
        playback = token;
        T previous = standalone;
        standalone = null;
        return previous;
    }

    boolean attachStandalone(T host) {
        if (playback != null) return false;
        standalone = host;
        return true;
    }

    boolean releasePlayback(Object token) {
        if (playback == null || playback != token) return false;
        liveNotice = false;
        playback = null;
        return true;
    }

    boolean releaseStandalone(T host) {
        if (standalone == null || standalone != host) return false;
        standalone = null;
        return true;
    }

    T standalone() { return standalone; }
    boolean hasHost() { return playback != null || standalone != null; }

    boolean ownsPlayback(Object token) { return playback != null && playback == token; }
    boolean liveNotice() { return liveNotice; }

    /** The standalone foreground service must always own its foreground notification. */
    boolean setLiveNotice(Object token, boolean visible) {
        if (!ownsPlayback(token) || liveNotice == visible) return false;
        liveNotice = visible;
        return true;
    }
}
