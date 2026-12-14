package io.github.vutronmusic.personal;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;

/** A user-started host only when media playback is not already hosting the overlay. */
public final class AndroidLyricOverlayService extends Service {
    static final String ACTION_SHOW = "io.github.vutronmusic.personal.webshell.SHOW_LYRICS";
    static final String ACTION_HIDE = "io.github.vutronmusic.personal.webshell.HIDE_LYRICS";
    static final String ACTION_TEMPORARY_HIDE = "io.github.vutronmusic.personal.webshell.TEMPORARY_HIDE_LYRICS";
    static final String ACTION_RESTORE = "io.github.vutronmusic.personal.webshell.RESTORE_LYRICS";
    static final String CHANNEL = "vutron_android_lyrics";
    private static final String TAG = "VutronLyricsOverlay";
    static final String HIDDEN_UNTIL = "web_hidden_until";
    private static final String ACTION_DISMISSED = "io.github.vutronmusic.personal.webshell.DISMISS_LYRIC_NOTICE";
    static final int NOTIFICATION_ID = 1907;
    private boolean foregroundDenied, handedOff;

    static boolean windowPermission(Context context) {
        try { return Settings.canDrawOverlays(context); }
        catch (RuntimeException unavailable) {
            Log.w(TAG, "Overlay permission unavailable: " + unavailable.getClass().getSimpleName());
            return false;
        }
    }

    /** Only a resumed activity or a user action can request the foreground service. */
    static boolean requestShow(Context context) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            Context app = context.getApplicationContext();
            return new Handler(Looper.getMainLooper()).post(() -> requestShow(app));
        }
        if (!canShow(context)) return false;
        if (LyricOverlayController.hasHost()) return LyricOverlayController.showIfHosted(context);
        try {
            androidx.core.content.ContextCompat.startForegroundService(context,
                    new Intent(context, AndroidLyricOverlayService.class).setAction(ACTION_SHOW));
            return true;
        } catch (IllegalStateException | SecurityException denied) {
            // The activity can pause while a settings write waits on the bridge.
            // Preserve the preference and let the next visible resume retry it.
            Log.w(TAG, "Overlay start deferred: " + denied.getClass().getSimpleName());
            return false;
        }
    }

    static boolean windowAttached() { return LyricOverlayController.windowAttached(); }
    static boolean isRunning() { return LyricOverlayController.isRunning(); }
    static void refreshSettings() { LyricOverlayController.refreshSettings(); }
    static long temporaryHiddenRemainingMs(Context context) { return LyricOverlayController.temporaryHiddenRemainingMs(context); }
    static void temporaryHide(Context context, long durationMs) { LyricOverlayController.temporaryHide(context, durationMs); }
    static void restoreNow(Context context) { LyricOverlayController.restoreNow(context); }

    static void disable(Context context) {
        context.getSharedPreferences("lyric_overlay", MODE_PRIVATE).edit()
                .putBoolean("pending_enable", false).remove(HIDDEN_UNTIL).apply();
        LyricOverlaySettings.enabled(context, false);
        LyricOverlayController.disable();
    }

    private static boolean canShow(Context context) {
        return LyricOverlaySettings.enabled(context) && windowPermission(context);
    }

    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT >= 26) {
            context.getSystemService(NotificationManager.class).createNotificationChannel(
                    new NotificationChannel(CHANNEL, BuildConfig.APP_DISPLAY_NAME + " 歌词", NotificationManager.IMPORTANCE_LOW));
        }
    }

    @Override public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= 26) {
            try {
                ensureChannel(this);
                startForeground(NOTIFICATION_ID, notification(this));
            } catch (IllegalStateException | SecurityException denied) {
                foregroundDenied = true;
                Log.w(TAG, "Overlay foreground promotion denied: " + denied.getClass().getSimpleName());
                stopSelf();
            }
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (foregroundDenied || intent == null || handedOff) {
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (ACTION_HIDE.equals(intent.getAction())) disable(this);
        if (!canShow(this)) {
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        LyricOverlayController.attachStandalone(this);
        if (ACTION_TEMPORARY_HIDE.equals(intent.getAction())) temporaryHide(this, LyricVisibility.TEMPORARY_HIDE_MS);
        if (ACTION_RESTORE.equals(intent.getAction())) restoreNow(this);
        return START_NOT_STICKY;
    }

    /** Stop the preview service while preserving the same notification and window. */
    void handOff() {
        if (handedOff) return;
        handedOff = true;
        // The application-scoped controller takes over and posts its own managed
        // notice. Do not detach the preview's foreground notice, which can outlive
        // an immediate playback-service stop when the overlay is disabled.
        stopForeground(true);
        stopSelf();
    }

    @Override public void onDestroy() {
        if (!handedOff && !foregroundDenied) stopForeground(true);
        LyricOverlayController.releaseStandalone(this);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    /** Explicit notification actions never need to start a service from the background. */
    public static final class Actions extends BroadcastReceiver {
        @Override public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            if (ACTION_HIDE.equals(action)) disable(context);
            else if (ACTION_DISMISSED.equals(action)) LyricOverlayController.notificationDismissed();
            else if (ACTION_RESTORE.equals(action) && canShow(context)) restoreNow(context);
        }
    }

    static String status(Context context) {
        if (temporaryHiddenRemainingMs(context) > 0) return "歌词已临时隐藏，播放中到时恢复";
        if (!LyricOverlaySettings.locked(context)) return "拖动调整位置；锁定后默认允许点击下方";
        if (LyricOverlaySettings.touchPassthroughPriority(context)) return "已锁定并优先下方点击；仍无法点击时请临时隐藏";
        return "已锁定并保留完整不透明度；可能阻止下方点击";
    }

    static Notification notification(Context context) {
        boolean hidden = temporaryHiddenRemainingMs(context) > 0;
        return (Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(context, CHANNEL) : new Notification.Builder(context)).setSmallIcon(android.R.drawable.ic_menu_info_details)
                .setContentTitle(BuildConfig.APP_DISPLAY_NAME + " 桌面歌词").setContentText(status(context))
                .setOngoing(true).setOnlyAlertOnce(true)
                .setDeleteIntent(notificationAction(context, ACTION_DISMISSED, 14))
                .setContentIntent(PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
                .addAction(android.R.drawable.ic_menu_view, hidden ? "立即恢复" : "恢复显示", notificationAction(context, ACTION_RESTORE, 11))
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "无法点击？隐藏 30 秒", notificationAction(context, ACTION_TEMPORARY_HIDE, 12))
                .addAction(android.R.drawable.ic_delete, "关闭歌词", notificationAction(context, ACTION_HIDE, 13)).build();
    }

    private static PendingIntent notificationAction(Context context, String action, int request) {
        if (ACTION_TEMPORARY_HIDE.equals(action)) {
            return PendingIntent.getActivity(context, request, new Intent(context, LyricNotificationActionActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        }
        return PendingIntent.getBroadcast(context, request, new Intent(context, Actions.class).setAction(action),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
