package io.github.vutronmusic.personal;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import android.util.Log;

import static io.github.vutronmusic.personal.AndroidLyricOverlayService.NOTIFICATION_ID;

/** Reuse the preview notification. Do not post on every lyric tick or undo a user dismissal. */
final class LyricOverlayNotice {
    private static final long CHECK_MS = 8000L, REPOST_COOLDOWN_MS = 60_000L;
    private final Context context;
    private String status;
    // A preview service may already have posted 1907 before our first tick.
    private boolean dismissed, channelReady, withdrawn, includesLive;
    private long checkAt;

    LyricOverlayNotice(Context context) { this.context = context; }

    void dismissed() { dismissed = true; }
    void restored() { dismissed = false; status = null; }
    void inherited() {
        withdrawn = false;
        checkAt = 0L;
    }

    void update() {
        if (dismissed || LyricOverlayController.liveNoticeActive()) return;
        withdrawn = false;
        long now = SystemClock.elapsedRealtime();
        String next = AndroidLyricOverlayService.status(context);
        boolean live = AndroidLyricOverlayService.liveEnabled(context);
        boolean changed = !next.equals(status) || includesLive != live;
        if (!changed && now < checkAt) return;
        status = next;
        includesLive = live;
        checkAt = now + CHECK_MS;
        try {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled()) return;
            if (!channelReady) {
                AndroidLyricOverlayService.ensureChannel(context);
                channelReady = true;
            }
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel channel = manager.getNotificationChannel(AndroidLyricOverlayService.CHANNEL);
                if (channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE) return;
            }
            if (!changed) {
                for (StatusBarNotification notice : manager.getActiveNotifications()) {
                    if (notice.getId() == NOTIFICATION_ID) return;
                }
                checkAt = now + REPOST_COOLDOWN_MS;
            }
            manager.notify(NOTIFICATION_ID, AndroidLyricOverlayService.notification(context));
        } catch (RuntimeException unavailable) {
            checkAt = now + REPOST_COOLDOWN_MS;
            Log.w("VutronLyricsOverlay", "Notice unavailable: " + unavailable.getClass().getSimpleName());
        }
    }

    void cancel() {
        if (withdrawn) return;
        withdrawn = true;
        status = null;
        try { context.getSystemService(NotificationManager.class).cancel(NOTIFICATION_ID); }
        catch (RuntimeException unavailable) {
            Log.w("VutronLyricsOverlay", "Notice removal failed: " + unavailable.getClass().getSimpleName());
        }
    }
}
