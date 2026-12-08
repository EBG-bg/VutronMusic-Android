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

import java.lang.reflect.Method;
import java.util.concurrent.ExecutorService;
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
    /** The chip shows one short line; finer ticks only cost a binder call per change. */
    private static final long TICK_MS = 200L;
    private static final long MIN_POST_MS = 450L;
    private static final int PROMOTED_SDK = 36;
    /** Public extra key for promoted ongoing notifications; the setter itself needs API 36. */
    private static final String EXTRA_REQUEST_PROMOTED = "android.requestPromotedOngoing";
    private static final Method SHORT_CRITICAL_TEXT = resolveShortCriticalText();

    private final Context context;
    private final Position position;
    private final NotificationManager notifications;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService lyricWorker = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "VutronLiveLyrics"); thread.setPriority(Thread.MIN_PRIORITY); return thread;
    });
    private LyricRepository.Lyrics lyrics;
    private String songIdentity = "";
    private String artist = "";
    private long lyricGeneration;
    private long lyricOffset;
    private String chip = "";
    private String lineTitle = "";
    private long postedAt;
    private boolean attached;
    private boolean ticking;
    private boolean posted;
    private boolean released;

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            ticking = false;
            if (released || !attached) return;
            render();
            if (released || !attached) return;
            ticking = true;
            handler.postDelayed(this, TICK_MS);
        }
    };

    LiveLyricNotification(Context context, Position position) {
        this.context = context.getApplicationContext();
        this.position = position;
        notifications = this.context.getSystemService(NotificationManager.class);
    }

    /** Called on every playback publication; a no-op while the feature is off. */
    void onPlaybackChanged(boolean playing, long trackId, JSONObject song, String artist) {
        if (released || Build.VERSION.SDK_INT < PROMOTED_SDK) return;
        if (!playing || !LyricOverlaySettings.liveLyrics(context)) { detach(); return; }
        this.artist = artist == null ? "" : artist;
        String identity = trackId + "|" + LyricOverlaySettings.trackIdentity(song)
                + "|" + LyricOverlaySettings.remoteLyricId(song);
        if (!identity.equals(songIdentity)) {
            songIdentity = identity;
            loadLyrics(song);
        }
        attached = true;
        if (!ticking) { ticking = true; handler.post(tick); }
    }

    /** Stops reporting and removes the chip without forgetting the loaded lyrics. */
    void release() {
        released = true;
        lyricGeneration++;
        attached = false;
        ticking = false;
        handler.removeCallbacks(tick);
        cancelPosted();
        lyricWorker.shutdownNow();
    }

    private void detach() {
        attached = false;
        ticking = false;
        handler.removeCallbacks(tick);
        cancelPosted();
    }

    private void loadLyrics(JSONObject song) {
        lyrics = null;
        cancelPosted();
        lyricOffset = LyricOverlaySettings.lyricOffsetMs(context, song);
        long token = ++lyricGeneration;
        lyricWorker.execute(() -> {
            try {
                LyricRepository.Lyrics loaded = LyricRepository.loadForTrack(context, song);
                handler.post(() -> { if (!released && token == lyricGeneration) lyrics = loaded; });
            } catch (Exception unavailable) {
                Log.w(TAG, "Lyrics unavailable for the status chip: " + unavailable.getClass().getSimpleName());
            }
        });
    }

    private void render() {
        LyricRepository.Lyrics current = lyrics;
        if (current == null || current.original.lines.isEmpty()) return;
        final long elapsed;
        try { elapsed = position.positionMs(); } catch (RuntimeException expired) { return; }
        long lyricTime = LyricTimeline.adjustedTime(elapsed, lyricOffset);
        int index = current.original.indexAt(lyricTime);
        if (index < 0) { cancelPosted(); return; }
        LyricTimeline.Line line = current.original.lines.get(index);
        String text = line.text.trim();
        if (text.isEmpty()) { cancelPosted(); return; }
        long lineEnd = line.duration > 0 ? line.time + line.duration
                : index + 1 < current.original.lines.size() ? current.original.lines.get(index + 1).time
                : line.time + 3000;
        if (lineEnd <= line.time) lineEnd = line.time + 3000;
        String window = LiveLyricChip.window(line.text,
                (int) Math.floor(line.highlightedCharacters(lyricTime, lineEnd)));
        if (window.isEmpty()) { cancelPosted(); return; }
        long now = SystemClock.elapsedRealtime();
        if (posted && window.equals(chip) && text.equals(lineTitle)) return;
        if (posted && now - postedAt < MIN_POST_MS) return;
        post(text, nextLineText(current, index), window);
    }

    private static String nextLineText(LyricRepository.Lyrics lyrics, int index) {
        for (int next = index + 1; next < lyrics.original.lines.size(); next++) {
            String text = lyrics.original.lines.get(next).text.trim();
            if (!text.isEmpty()) return text;
        }
        return "";
    }

    private void post(String title, String next, String window) {
        ensureChannel();
        Notification.Builder builder = new Notification.Builder(context, CHANNEL);
        // Monochrome silhouette derived from the launcher icon; platforms tint the alpha mask.
        builder.setSmallIcon(R.drawable.ic_stat_vutron)
                .setContentTitle(title)
                .setContentText(next.isEmpty() ? artist : next)
                .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setCategory(Notification.CATEGORY_STATUS)
                .setContentIntent(openApp());
        setShortCriticalText(builder, window);
        try {
            Notification notification = builder.build();
            // The promoted-ongoing request travels as a plain extra; the platform reads it on enqueue.
            notification.extras.putBoolean(EXTRA_REQUEST_PROMOTED, true);
            notifications.notify(NOTIFICATION_ID, notification);
            posted = true;
            postedAt = SystemClock.elapsedRealtime();
            chip = window;
            lineTitle = title;
        } catch (RuntimeException unavailable) {
            Log.w(TAG, "The status chip notification was rejected");
        }
    }

    private void ensureChannel() {
        if (notifications.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL,
                BuildConfig.APP_DISPLAY_NAME + " 实况歌词", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("播放时在状态栏胶囊显示当前歌词");
        channel.setShowBadge(false);
        channel.enableVibration(false);
        channel.setSound(null, null);
        notifications.createNotificationChannel(channel);
    }

    private void cancelPosted() {
        if (!posted) return;
        posted = false;
        chip = "";
        lineTitle = "";
        try { notifications.cancel(NOTIFICATION_ID); } catch (RuntimeException ignored) { }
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
        catch (NoSuchMethodException unavailable) {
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
