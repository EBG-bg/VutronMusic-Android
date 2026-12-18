package io.github.vutronmusic.personal;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.LongSupplier;

/** One playback-thread selection. A fresh metadata object is created for every prepared source. */
final class LiveLyricLoader implements AutoCloseable {
    private static final long RETRY_MS = 30_000L;
    private final ExecutorService worker;
    private final Consumer<Runnable> post;
    private final LongSupplier clock;
    private JSONObject selected;
    private Future<?> pending;
    private volatile long generation;
    private long retryAt;
    private LyricTimeline timeline;

    LiveLyricLoader(ExecutorService worker, Consumer<Runnable> post, LongSupplier clock) {
        this.worker = worker;
        this.post = post;
        this.clock = clock;
    }

    LyricTimeline timeline() { return timeline; }

    boolean select(JSONObject song, boolean playing) {
        if (song != selected || !playing) {
            generation++;
            // A running request may also belong to the player or overlay via LyricRepository.shareLoad.
            if (pending != null) pending.cancel(false);
            pending = null;
            retryAt = 0;
        }
        if (song == selected) return false;
        selected = song;
        timeline = null;
        return true;
    }

    /** A null result means a failed lookup. An empty timeline is a successful instrumental track. */
    void loadIfNeeded(Function<JSONObject, LyricTimeline> read, Runnable ready) {
        if (selected == null || pending != null || timeline != null || clock.getAsLong() < retryAt) return;
        JSONObject song = selected;
        long token = generation;
        pending = worker.submit(() -> {
            LyricTimeline loaded = read.apply(song);
            if (token != generation) return;
            post.accept(() -> {
                if (token != generation) return;
                pending = null;
                if (loaded == null) {
                    retryAt = clock.getAsLong() + RETRY_MS;
                    return;
                }
                timeline = loaded;
                if (!loaded.lines.isEmpty()) ready.run();
            });
        });
    }

    @Override public void close() {
        select(null, false);
        worker.shutdown();
    }
}
