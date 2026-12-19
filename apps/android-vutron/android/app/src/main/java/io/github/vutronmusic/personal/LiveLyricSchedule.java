package io.github.vutronmusic.personal;

import java.util.function.BiConsumer;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/** Main-thread policy. Expiry re-reads playback instead of capturing an old track or switch. */
final class LiveLyricSchedule {
    enum Mode { OFF, RESTORE, LYRICS }

    private final BiConsumer<Runnable, Long> postDelayed;
    private final Consumer<Runnable> remove;
    private final Runnable refresh;
    private long deadline;
    private Runnable pending;
    private boolean dismissed;

    LiveLyricSchedule(BiConsumer<Runnable, Long> postDelayed, Consumer<Runnable> remove, Runnable refresh) {
        this.postDelayed = postDelayed;
        this.remove = remove;
        this.refresh = refresh;
    }

    Mode select(boolean enabled, boolean playingTrack, long hiddenUntil, long now, BooleanSupplier canNotify) {
        if (!enabled) dismissed = false;
        boolean hidden = hiddenUntil > now;
        boolean eligible = enabled && !dismissed && (hidden || playingTrack) && canNotify.getAsBoolean();
        long next = eligible && hidden ? hiddenUntil : 0;
        if (deadline != next) {
            cancel();
            if (next != 0) {
                deadline = next;
                pending = new Runnable() {
                    @Override public void run() {
                        if (pending != this) return;
                        pending = null;
                        deadline = 0;
                        refresh.run();
                    }
                };
                postDelayed.accept(pending, next - now);
            }
        }
        return !eligible ? Mode.OFF : hidden ? Mode.RESTORE : Mode.LYRICS;
    }

    void dismissed() { dismissed = true; cancel(); }
    void restored() { dismissed = false; }

    void cancel() {
        if (pending != null) remove.accept(pending);
        pending = null;
        deadline = 0;
    }
}
