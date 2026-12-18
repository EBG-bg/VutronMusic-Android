package io.github.vutronmusic.personal;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONObject;

import java.io.IOException;
import java.lang.reflect.Method;
import java.util.concurrent.Executors;

/**
 * Separate ongoing notification that carries the current lyric line to the Android 16 status chip.
 * Promoted notifications never accept a media style, so this stays a plain ongoing notification on
 * its own channel and leaves the transport notification untouched. ColorOS Fluid Cloud, HyperOS
 * Super Island and similar surfaces render it through the platform API only.
 */
final class LiveLyricNotification {
    /** Playback clock in milliseconds, supplied by the playback service. */
    interface Position { long positionMs(); }

    private static final String TAG = "VutronLiveLyrics";
    private static final String CHANNEL = "vutron_android_live_lyrics";
    private static final int NOTIFICATION_ID = 1202;
    private static final long TICK_MS = 500L;
    // Expire the standalone notification if the process is killed without onDestroy.
    private static final long TIMEOUT_MS = 30_000L;
    private static final long RENEW_MS = 20_000L;
    private static final int PROMOTED_SDK = 36;
    // Short critical text is available on API 36. The request extra and POST_PROMOTED_NOTIFICATIONS
    // are public in 36.1. Without promotion this still posts a regular ongoing notification.
    private static final String EXTRA_REQUEST_PROMOTED = "android.requestPromotedOngoing";
    private static final Method SHORT_CRITICAL_TEXT = resolveShortCriticalText();

    private final Context context;
    private final Position position;
    private NotificationManager notifications;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final LiveLyricLoader loader = new LiveLyricLoader(Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "VutronLiveLyrics");
        thread.setPriority(Thread.MIN_PRIORITY);
        return thread;
    }), handler::post, SystemClock::elapsedRealtime);
    private String artist = "";
    private long lyricOffset;
    private Cursor cursor;
    private Frame posted;
    private long postedAt;
    private boolean released;

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (cursor == null || released) return;
            try {
                render();
            } catch (RuntimeException unavailable) {
                Log.w(TAG, "Cannot update the lyric notification: " + unavailable.getClass().getSimpleName());
                stopRendering();
            }
            if (cursor != null) handler.postDelayed(this, TICK_MS);
        }
    };

    static boolean supported() { return Build.VERSION.SDK_INT >= PROMOTED_SDK; }

    LiveLyricNotification(Context context, Position position) {
        this.context = context.getApplicationContext();
        this.position = position;
    }

    /** Playback checkpoints also let a restored permission or a failed lookup recover without a timer. */
    void onPlaybackChanged(boolean playing, JSONObject song, String artist) {
        if (released) return;
        if (!LyricOverlaySettings.liveLyrics(context)) song = null;
        boolean active = playing && song != null && canNotify();
        boolean changed = loader.select(song, active);
        if (!active || changed) stopRendering();
        if (!active) return;
        this.artist = artist == null ? "" : artist;
        long offset = LyricOverlaySettings.lyricOffsetMs(context, song);
        boolean adjusted = offset != lyricOffset;
        lyricOffset = offset;
        loader.loadIfNeeded(this::load, () -> {
            if (canNotify()) startRendering();
        });
        if (loader.timeline() != null && !loader.timeline().lines.isEmpty() && (cursor == null || adjusted))
            startRendering();
    }

    private LyricTimeline load(JSONObject song) {
        try {
            return LyricRepository.loadForTrack(context, song).original;
        } catch (IOException | RuntimeException unavailable) {
            Log.w(TAG, "Lyrics unavailable for the status chip: " + unavailable.getClass().getSimpleName());
            return null;
        }
    }

    void release() {
        released = true;
        loader.close();
        stopRendering();
    }

    private void startRendering() {
        if (cursor == null) cursor = new Cursor(loader.timeline());
        else handler.removeCallbacks(tick);
        handler.post(tick);
    }

    private void stopRendering() {
        if (cursor != null) handler.removeCallbacks(tick);
        cursor = null;
        cancelPosted();
    }

    private void render() {
        Frame frame = cursor.at(position.positionMs(), lyricOffset, artist);
        if (frame == null) { cancelPosted(); return; }
        if (!frame.due(posted, SystemClock.elapsedRealtime() - postedAt)) return;
        post(frame);
    }

    record Frame(String title, String detail, String window) {
        boolean due(Frame previous, long age) {
            return previous == null || age >= (equals(previous) ? RENEW_MS : TICK_MS);
        }
    }

    /** Cache grapheme boundaries and the following lyric only for the line under the playhead. */
    static final class Cursor {
        private final LyricTimeline timeline;
        private int current = -1;
        private LiveLyricChip chip;
        private String title, next;
        private long lineEnd;

        Cursor(LyricTimeline timeline) { this.timeline = timeline; }

        Frame at(long elapsed, long offset, String artist) {
            long lyricTime = LyricTimeline.adjustedTime(elapsed, offset);
            int index = timeline.indexAt(lyricTime);
            if (index < 0) return null;
            LyricTimeline.Line line = timeline.lines.get(index);
            if (index != current) {
                current = index;
                chip = new LiveLyricChip(line.text);
                title = line.text.trim();
                lineEnd = index + 1 < timeline.lines.size() ? timeline.lines.get(index + 1).time : line.time + 3000;
                next = "";
                for (int i = index + 1; i < timeline.lines.size(); i++) {
                    next = timeline.lines.get(i).text.trim();
                    if (!next.isEmpty()) break;
                }
            }
            if (title.isEmpty()) return null;
            String window = chip.window((int) line.highlightedCharacters(lyricTime, lineEnd));
            return window.isEmpty() ? null : new Frame(title, next.isEmpty() ? artist : next, window);
        }
    }

    private void post(Frame frame) {
        Notification.Builder builder = new Notification.Builder(context, CHANNEL);
        // Monochrome silhouette derived from the launcher icon; platforms tint the alpha mask.
        builder.setSmallIcon(R.drawable.ic_stat_vutron)
                .setContentTitle(frame.title)
                .setContentText(frame.detail)
                .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
                .setTimeoutAfter(TIMEOUT_MS)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setCategory(Notification.CATEGORY_STATUS)
                .setContentIntent(openApp());
        setShortCriticalText(builder, frame.window);
        Notification notification = builder.build();
        // The promoted-ongoing request travels as a plain extra; the platform reads it on enqueue.
        notification.extras.putBoolean(EXTRA_REQUEST_PROMOTED, true);
        notifications.notify(NOTIFICATION_ID, notification);
        posted = frame;
        postedAt = SystemClock.elapsedRealtime();
    }

    private boolean canNotify() {
        try {
            if (notifications == null) notifications = context.getSystemService(NotificationManager.class);
            if (notifications == null || !notifications.areNotificationsEnabled()) return false;
            NotificationChannel channel = notifications.getNotificationChannel(CHANNEL);
            if (channel == null) {
                channel = new NotificationChannel(CHANNEL,
                        BuildConfig.APP_DISPLAY_NAME + " 实况歌词", NotificationManager.IMPORTANCE_LOW);
                channel.setDescription("播放时在状态栏胶囊显示当前歌词");
                channel.setShowBadge(false);
                channel.enableVibration(false);
                channel.setSound(null, null);
                notifications.createNotificationChannel(channel);
                channel = notifications.getNotificationChannel(CHANNEL);
            }
            return channel != null && channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
        } catch (RuntimeException unavailable) {
            Log.w(TAG, "Cannot check the lyric channel: " + unavailable.getClass().getSimpleName());
            return false;
        }
    }

    private void cancelPosted() {
        if (posted == null) return;
        posted = null;
        try { notifications.cancel(NOTIFICATION_ID); }
        catch (RuntimeException unavailable) { Log.w(TAG, "Cannot cancel the lyric notification"); }
    }

    private PendingIntent openApp() {
        Intent intent = new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static Method resolveShortCriticalText() {
        if (Build.VERSION.SDK_INT < PROMOTED_SDK) return null;
        try { return Notification.Builder.class.getMethod("setShortCriticalText", String.class); }
        catch (NoSuchMethodException | SecurityException unavailable) {
            Log.w(TAG, "This build has no status chip text API");
            return null;
        }
    }

    /** Reflective because the application compiles against an older platform API level. */
    private static void setShortCriticalText(Notification.Builder builder, String text) {
        if (SHORT_CRITICAL_TEXT == null) return;
        try { SHORT_CRITICAL_TEXT.invoke(builder, text); }
        catch (ReflectiveOperationException | RuntimeException ignored) { }
    }
}
