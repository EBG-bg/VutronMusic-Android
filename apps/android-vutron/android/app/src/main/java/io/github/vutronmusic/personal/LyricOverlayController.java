package io.github.vutronmusic.personal;

import android.animation.ValueAnimator;
import android.content.Context;
import android.content.ContextWrapper;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.hardware.display.DisplayManager;
import android.hardware.input.InputManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.Layout;
import android.text.StaticLayout;
import android.text.TextPaint;
import android.util.Log;
import android.view.Display;
import android.view.Gravity;
import android.view.Choreographer;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;

import org.json.JSONObject;

import java.util.Objects;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import static io.github.vutronmusic.personal.AndroidLyricOverlayService.HIDDEN_UNTIL;

/** One application-scoped window. Only the main looper changes ownership or view state. */
final class LyricOverlayController extends ContextWrapper {
    private static final String TAG = "VutronLyricsOverlay";
    private static final LyricOverlayHosts<AndroidLyricOverlayService> hosts = new LyricOverlayHosts<>();
    private static volatile LyricOverlayController active;
    private final LyricWindowRecovery recovery = new LyricWindowRecovery();
    private final LyricOverlayNotice notice;
    private long nextPermissionCheck, nextNoticeCheck;
    private boolean permission;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService lyricWorker = Executors.newSingleThreadExecutor();
    private WindowManager windows;
    private WindowManager.LayoutParams windowParams;
    private LyricTrackLayout root;
    private TimedLyricView original;
    private TimedLyricView translation;
    private TimedLyricView nextLine;
    private LyricRepository.Lyrics lyrics;
    private long lyricTrackId;
    private long lyricGeneration;
    private final LyricVisibility visibility = new LyricVisibility();
    private boolean detaching;
    private long nextValidationAt;
    private boolean loadingLyrics;
    private String lyricSongKey = "";
    private final LyricFrameClock clock = new LyricFrameClock();
    private Choreographer choreographer;
    private boolean frameScheduled;
    private long lyricDuration;
    private long lyricOffset;
    private boolean estimateWords;
    private boolean showTranslation;
    private boolean showNextLine;
    private boolean interactive;
    private boolean lastPlaying;
    private volatile boolean destroyed;
    private int appliedStyleHash = Integer.MIN_VALUE;
    private boolean settingsRefreshScheduled;
    private String lyricTitle = "";
    private final LyricLineTransition lineTransition = new LyricLineTransition();
    private float lyricPlaybackRate = 1f;
    private LyricRepository.Lyrics previewLyrics;
    private int previewLineIndex = Integer.MIN_VALUE;
    private String previewText = "";

    private LyricOverlayController(Context context) {
        super(windowContext(context.getApplicationContext()));
        windows = getSystemService(WindowManager.class);
        choreographer = Choreographer.getInstance();
        notice = new LyricOverlayNotice(getApplicationContext());
    }

    private static Context windowContext(Context app) {
        if (Build.VERSION.SDK_INT < 30) return app;
        Display display = app.getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY);
        return app.createDisplayContext(display).createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, null);
    }

    static void attachPlayback(Context context, Object token) {
        AndroidLyricOverlayService preview = hosts.takeOver(token);
        if (preview != null) preview.handOff();
        startIfEnabled(context);
        if (preview != null && active != null) {
            active.notice.inherited();
            // The preview FGS notice is removed during handoff. Restore the
            // controller-owned notice before returning so an immediate playback
            // stop can cancel it deterministically, without a visible gap.
            active.notice.update();
        }
    }

    static void releasePlayback(Object token) {
        if (hosts.releasePlayback(token) && active != null) active.disposeOverlay();
    }

    static void attachStandalone(AndroidLyricOverlayService host) {
        if (!hosts.attachStandalone(host)) host.handOff();
        if (!showIfHosted(host)) host.stopSelf();
        else active.notice.inherited();
    }

    static void releaseStandalone(AndroidLyricOverlayService host) {
        if (hosts.releaseStandalone(host) && active != null) active.disposeOverlay();
    }

    static boolean hasHost() { return hosts.hasHost(); }

    static boolean showIfHosted(Context context) {
        if (!hosts.hasHost()) return false;
        startIfEnabled(context);
        if (active == null) return false;
        active.allowWindow();
        active.runSoon();
        return true;
    }

    private static void startIfEnabled(Context context) {
        if (active != null || !LyricOverlaySettings.enabled(context)) return;
        try {
            active = new LyricOverlayController(context);
            active.runSoon();
        } catch (RuntimeException unavailable) {
            Log.w(TAG, "Overlay context unavailable: " + unavailable.getClass().getSimpleName());
        }
    }

    private void allowWindow() {
        visibility.allowWindow();
        recovery.clear();
        nextPermissionCheck = 0L;
    }

    private void runSoon() {
        handler.removeCallbacks(ticker);
        handler.post(ticker);
    }

    static void disable() {
        LyricOverlayController service = active;
        if (service == null) return;
        if (Looper.myLooper() == Looper.getMainLooper()) service.stopIfDisabled();
        else service.handler.post(service::stopIfDisabled);
    }

    private boolean stopIfDisabled() {
        if (destroyed) return true;
        if (LyricOverlaySettings.enabled(this)) return false;
        AndroidLyricOverlayService preview = hosts.standalone();
        if (preview != null) preview.stopSelf();
        disposeOverlay();
        return true;
    }

    static boolean playbackHosted(Object token) { return hosts.ownsPlayback(token); }
    static boolean liveNoticeActive() { return hosts.liveNotice(); }

    /** Only playback can replace the ordinary overlay notice. Both writers run on the main thread. */
    static boolean claimLiveNotice(Object token) {
        if (!hosts.ownsPlayback(token)) return false;
        if (hosts.setLiveNotice(token, true) && active != null) active.notice.cancel();
        return true;
    }

    static void releaseLiveNotice(Object token) {
        if (!hosts.setLiveNotice(token, false)) return;
        if (active != null && active.permission && LyricOverlaySettings.enabled(active)) {
            active.nextNoticeCheck = 0L;
            active.runSoon();
        }
    }

    static void notificationDismissed(boolean fromLive) {
        if (fromLive != hosts.liveNotice()) return;
        if (active != null) active.notice.dismissed();
        AndroidPlaybackService.dismissLiveLyrics();
    }

    /** Apply bridge previews on the next UI frame without waiting for the 100ms state poll. */
    static void refreshSettings() {
        LyricOverlayController service = active;
        if (service == null || service.destroyed) return;
        service.handler.post(() -> {
            if (service.destroyed || service.settingsRefreshScheduled) return;
            service.settingsRefreshScheduled = true;
            service.choreographer.postFrameCallback(service.refreshFrame);
        });
    }

    private final Choreographer.FrameCallback refreshFrame = ignored -> {
        settingsRefreshScheduled = false;
        if (!destroyed) updateText();
    };

    private final Choreographer.FrameCallback lyricFrame = frameTimeNanos -> {
        frameScheduled = false;
        if (!canAnimate()) { finishLineTransition(); return; }
        // Same separation as the original LyricLine animations: metadata is sampled
        // separately; highlighting and long-line motion advance on every display frame.
        long now = SystemClock.elapsedRealtime();
        renderLyrics(clock.positionAt(now), now);
        scheduleFrame();
    };

    private boolean canAnimate() {
        return !destroyed && lastPlaying && lyrics != null && !lyrics.original.lines.isEmpty()
                && root != null && root.isAttachedToWindow() && root.isShown() && root.getWindowVisibility() == View.VISIBLE
                && interactive;
    }

    private void scheduleFrame() {
        if (choreographer == null || frameScheduled || !canAnimate()) return;
        frameScheduled = true;
        choreographer.postFrameCallback(lyricFrame);
    }

    private void stopFrames() {
        if (choreographer != null && frameScheduled) choreographer.removeFrameCallback(lyricFrame);
        frameScheduled = false;
        finishLineTransition();
        lineTransition.reset();
    }

    static boolean isRunning() {
        LyricOverlayController service = active;
        return service != null && !service.destroyed;
    }

    static boolean windowAttached() {
        LyricOverlayController service = active;
        return service != null && !service.destroyed && service.root != null && service.root.isAttachedToWindow();
    }

    static long temporaryHiddenUntil(Context context) {
        return context.getSharedPreferences("lyric_overlay", MODE_PRIVATE).getLong(HIDDEN_UNTIL, 0);
    }

    static long temporaryHiddenRemainingMs(Context context) {
        return Math.max(0, temporaryHiddenUntil(context) - System.currentTimeMillis());
    }

    static void temporaryHide(Context context, long durationMs) {
        context.getSharedPreferences("lyric_overlay", MODE_PRIVATE).edit()
                .putLong(HIDDEN_UNTIL, System.currentTimeMillis() + Math.max(1000L, Math.min(300_000L, durationMs))).apply();
        AndroidPlaybackService.refreshLiveLyrics(true);
        LyricOverlayController service = active;
        if (service != null && !service.destroyed) service.handler.post(() -> {
            if (service.destroyed) return;
            service.detachWindow();
            service.notice.restored();
            if (service.permission) service.notice.update();
        });
    }

    static void restoreNow(Context context) {
        context.getSharedPreferences("lyric_overlay", MODE_PRIVATE).edit().remove(HIDDEN_UNTIL).apply();
        AndroidPlaybackService.refreshLiveLyrics(true);
        previewNow();
    }

    static void previewNow() {
        LyricOverlayController service = active;
        if (service != null && !service.destroyed) service.handler.post(() -> {
            if (service.destroyed) return;
            service.allowWindow();
            service.notice.restored();
            service.visibility.preview(SystemClock.elapsedRealtime());
            service.updateText();
            if (!service.destroyed && service.permission) service.notice.update();
        });
    }

    private final Runnable ticker = new Runnable() {
        @Override public void run() {
            if (destroyed) return;
            updateText();
            if (!destroyed) handler.postDelayed(this, permission ? 100L : 2500L);
        }
    };

    private boolean checkPermission(long now) {
        if (now < nextPermissionCheck) return permission;
        nextPermissionCheck = now + 1000L;
        permission = AndroidLyricOverlayService.windowPermission(this);
        if (recovery.permission(permission)) visibility.allowWindow();
        if (permission) return true;
        detachWindow();
        notice.cancel();
        // Only an existing playback host may wait for permission to return.
        AndroidLyricOverlayService preview = hosts.standalone();
        if (preview != null) preview.stopSelf();
        return false;
    }

    private void detachWindow() {
        stopFrames();
        if (root == null || windows == null || !root.isAttachedToWindow() && root.getParent() == null) return;
        detaching = true;
        try { windows.removeViewImmediate(root); }
        catch (IllegalArgumentException alreadyRemoved) { Log.d(TAG, "Lyric window already detached"); }
        finally { detaching = false; }
    }

    private void suspendWindow(RuntimeException unavailable) {
        visibility.suspendWindow();
        stopFrames();
        Log.w(TAG, "Lyric window suspended until foreground return or restore: " + unavailable.getClass().getSimpleName());
    }

    private void updateWindowLayout() {
        if (root == null || windows == null || !root.isAttachedToWindow()) return;
        try { windows.updateViewLayout(root, windowParams); }
        catch (RuntimeException unavailable) { suspendWindow(unavailable); }
    }

    private void ensureWindow() {
        if (root != null && (root.isAttachedToWindow() || root.getParent() != null)) return;
        try {
            if (root == null) createWindow();
            if (root != null) windows.addView(root, windowParams);
        } catch (RuntimeException unavailable) {
            suspendWindow(unavailable);
        }
    }

    private void createWindow() {
        if (root != null || windows == null) return;
        root = new LyricTrackLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        original = new TimedLyricView(this);
        translation = new TimedLyricView(this, false, true);
        nextLine = new TimedLyricView(this, true, false);
        root.addView(original, new LinearLayout.LayoutParams(-1, -2));
        root.addView(translation, new LinearLayout.LayoutParams(-1, -2));
        root.addView(nextLine, new LinearLayout.LayoutParams(-1, -2));
        root.setOnTouchListener(new DragWindow());

        int type = Build.VERSION.SDK_INT >= 26 ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
        int flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
                | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED;
        int screenWidth = getResources().getDisplayMetrics().widthPixels;
        windowParams = new WindowManager.LayoutParams(Math.min(dp(360), Math.max(dp(180), screenWidth - dp(24))),
                -2, type, flags, PixelFormat.TRANSLUCENT);
        windowParams.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        windowParams.y = getSharedPreferences("lyric_overlay", MODE_PRIVATE).getInt("web_y", dp(112));
        windowParams.x = getSharedPreferences("lyric_overlay", MODE_PRIVATE).getInt("web_x", 0);
        applyOverlayStyle(true);
    }

    private void applyOverlayStyle(boolean force) {
        if (root == null || original == null || translation == null || nextLine == null) return;
        boolean locked = LyricOverlaySettings.locked(this);
        boolean touchPriority = LyricOverlaySettings.touchPassthroughPriority(this);
        int fontSize = LyricOverlaySettings.fontSize(this);
        int playedColor = LyricOverlaySettings.playedColor(this);
        int unplayedColor = LyricOverlaySettings.unplayedColor(this);
        int backgroundColor = LyricOverlaySettings.backgroundColor(this);
        boolean shadow = LyricOverlaySettings.shadowEnabled(this);
        int shadowColor = LyricOverlaySettings.shadowColor(this);
        int shadowRadius = LyricOverlaySettings.shadowRadius(this);
        int styleHash = Objects.hash(locked, touchPriority, fontSize, playedColor, unplayedColor,
                backgroundColor, shadow, shadowColor, shadowRadius);
        if (!force && styleHash == appliedStyleHash) return;
        appliedStyleHash = styleHash;
        finishLineTransition();

        GradientDrawable background = new GradientDrawable();
        background.setColor(backgroundColor);
        background.setCornerRadius(dp(18));
        root.setBackground(background);
        root.setFadeSpace(Math.max(dp(12), Math.round(fontSize * getResources().getDisplayMetrics().scaledDensity * .55f))
                + (shadow ? dp(shadowRadius) : 0));
        original.setLyricSize(fontSize);
        translation.setLyricSize(Math.max(12, fontSize - 7));
        original.setColors(playedColor, unplayedColor);
        translation.setColors(playedColor, unplayedColor);
        original.setLyricShadow(shadow, dpFloat(shadowRadius), shadowColor);
        translation.setLyricShadow(shadow, dpFloat(shadowRadius), shadowColor);
        nextLine.setLyricSize(Math.max(13, fontSize - 5));
        nextLine.setColors(unplayedColor, unplayedColor);
        nextLine.setLyricShadow(shadow, dpFloat(shadowRadius), shadowColor);
        windowParams.flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
                | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED;
        if (locked) windowParams.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        windowParams.alpha = locked && touchPriority ? lockedWindowOpacity() : 1f;
        updateWindowLayout();
    }

    private float lockedWindowOpacity() {
        if (Build.VERSION.SDK_INT < 31) return 1f;
        InputManager input = getSystemService(InputManager.class);
        if (input == null) {
            Log.w(TAG, "Touch opacity limit unavailable; hiding locked surface until unlocked");
            return 0f;
        }
        final float limit;
        try { limit = input.getMaximumObscuringOpacityForTouch(); }
        catch (RuntimeException unavailable) {
            Log.w(TAG, "Touch opacity limit could not be read; hiding locked surface until unlocked", unavailable);
            return 0f;
        }
        if (!Float.isFinite(limit) || limit < 0f || limit > 1f) {
            Log.w(TAG, "Invalid touch opacity limit; hiding locked surface until unlocked");
            return 0f;
        }
        return LyricOverlaySettings.windowOpacity(true, true, limit);
    }

    private void updateText() {
        if (stopIfDisabled()) return;
        long now = SystemClock.elapsedRealtime();
        if (!checkPermission(now)) return;
        if (now >= nextNoticeCheck) {
            notice.update();
            nextNoticeCheck = now + 1000L;
        }
        android.content.SharedPreferences state = getSharedPreferences("vutron_playback", MODE_PRIVATE);
        long id = state.getLong("trackId", 0L);
        if (id <= 0) id = state.getLong("lastTrackId", 0L);
        boolean audio = state.getBoolean("playing", false), loading = state.getBoolean("loading", false);
        recovery.playback(id, audio, now);
        long deadline = temporaryHiddenUntil(this);
        long wall = System.currentTimeMillis();
        boolean display = visibility.visible(audio, loading, id > 0, now, wall, deadline);
        if (deadline > wall) { detachWindow(); return; }
        // A secure window can hide a still-attached overlay. Leave its surface alone,
        // including across focus loss, pause and track changes, until Android reveals it.
        boolean attached = root != null && root.isAttachedToWindow();
        if (attached && (!root.isShown() || root.getWindowVisibility() != View.VISIBLE)) {
            stopFrames();
            return;
        }
        if (!display) { detachWindow(); return; }
        if (!attached) {
            if (!recovery.mayAttach(now, root != null && root.getParent() != null,
                    id > 0 && LyricVisibility.hasActivePlayback(audio, loading), visibility.previewing(now))) return;
            // Check again immediately before addView, even if a prior tick was allowed.
            nextPermissionCheck = 0L;
            if (!checkPermission(now)) return;
            ensureWindow();
            if (root == null || !root.isAttachedToWindow() || !root.isShown()
                    || root.getWindowVisibility() != View.VISIBLE) return;
        }
        recovery.visible(now);
        applyOverlayStyle(false);
        boolean playing = audio && !state.getBoolean("buffering", false);
        long storedPosition = state.getInt("position", state.getInt("lastPosition", 0));
        long duration = state.getLong("duration", state.getLong("lastDuration", 0L));
        PowerManager power = getSystemService(PowerManager.class);
        interactive = power == null || power.isInteractive();
        lyricPlaybackRate = state.getFloat("playbackRate", 1f);
        clock.update(id, storedPosition, state.getLong("positionElapsedRealtime", 0L), playing, duration, now, lyricPlaybackRate);
        lastPlaying = playing;
        lyricDuration = duration;
        float animatorScale = Settings.Global.getFloat(getContentResolver(), Settings.Global.ANIMATOR_DURATION_SCALE, 1f);
        lineTransition.configure(LyricOverlaySettings.motionPreference(this), animatorScale, LyricOverlaySettings.reducedMotion(this),
                Build.VERSION.SDK_INT < 26 || ValueAnimator.areAnimatorsEnabled());
        if (!lineTransition.enabled() || !playing || !interactive) finishLineTransition();

        JSONObject song = currentSong(state);
        lyricTitle = state.getString("title", "");
        if (!hasLyricText(lyricTitle)) lyricTitle = song.optString("name", "");
        lyricOffset = LyricOverlaySettings.lyricOffsetMs(this, song);
        estimateWords = LyricOverlaySettings.estimatedWordTiming(this);
        boolean nextTranslation = LyricOverlaySettings.translation(this), nextPreview = LyricOverlaySettings.nextLine(this);
        if (showTranslation != nextTranslation || showNextLine != nextPreview) {
            finishLineTransition();
            lineTransition.reset();
        }
        showTranslation = nextTranslation;
        showNextLine = nextPreview;
        String songKey = LyricOverlaySettings.trackIdentity(song) + "|" + LyricOverlaySettings.remoteLyricId(song);
        if (id != lyricTrackId || !songKey.equals(lyricSongKey)) {
            lyricSongKey = songKey;
            nextValidationAt = 0;
            loadLyricsForTrack(id, state);
        } else if (!loadingLyrics && now >= nextValidationAt) {
            nextValidationAt = now + 30_000;
            validateLyrics(song, lyricGeneration);
        }
        if (lyrics == null || lyrics.original.lines.isEmpty()) {
            showLyricRows(lyricTitle, "", "", -1, clock.positionAt(now), now, false);
            original.setProgress(0);
            stopFrames();
            return;
        }
        renderLyrics(clock.positionAt(now), now);
        if (canAnimate()) scheduleFrame();
        else stopFrames();
    }

    private void renderLyrics(long position, long now) {
        if (lyrics == null || lyrics.original.lines.isEmpty()) return;

        long effectiveTime = LyricTimeline.adjustedTime(position, lyricOffset);
        int index = lyrics.original.indexAt(effectiveTime);
        String nextText = nextLineText(index);
        if (index < 0 || index >= lyrics.original.lines.size()
                || !hasLyricText(lyrics.original.lines.get(index).text)) {
            // Loading, lead-ins and explicit instrumental rows all keep a visible title.
            showLyricRows(lyricTitle, "", nextText, -1, effectiveTime, now, true);
            original.setProgress(0);
            advanceLineTransition(now);
            return;
        }

        LyricTimeline.Line line = lyrics.original.lines.get(index);
        long nextTime = index + 1 < lyrics.original.lines.size()
                ? lyrics.original.lines.get(index + 1).time : lyricDuration;
        if (line.duration > 0) nextTime = line.time + line.duration;
        if (nextTime <= line.time) nextTime = line.time + 3000;
        String translatedText = showTranslation ? lyrics.translationAt(index) : "";
        if (!hasLyricText(translatedText)) translatedText = "";
        showLyricRows(line.text, translatedText, nextText, index, effectiveTime, now, true);
        boolean estimate = estimateWords;
        original.setProgress(line.displayCharacters(effectiveTime, nextTime, estimate));
        boolean progressive = !line.words.isEmpty() || estimate;

        if (!translatedText.isEmpty()) {
            int translatedIndex = lyrics.translation.indexAt(line.time);
            if (translatedIndex >= 0 && translatedIndex < lyrics.translation.lines.size()
                    && lyrics.translation.lines.get(translatedIndex).time == line.time
                    && lyrics.translation.lines.get(translatedIndex).text.equals(translatedText)) {
                LyricTimeline.Line translatedLine = lyrics.translation.lines.get(translatedIndex);
                long translatedEnd = translatedIndex + 1 < lyrics.translation.lines.size()
                        ? lyrics.translation.lines.get(translatedIndex + 1).time : nextTime;
                if (translatedEnd <= translatedLine.time) translatedEnd = nextTime;
                translation.setProgress(translatedLine.words.isEmpty()
                        ? progressive ? translatedText.length() * clampFraction(effectiveTime, line.time, nextTime) : translatedText.length()
                        : translatedLine.highlightedCharacters(effectiveTime, translatedEnd));
            } else {
                translation.setProgress(progressive ? translatedText.length() * clampFraction(effectiveTime, line.time, nextTime)
                        : translatedText.length());
            }
        }
        advanceLineTransition(now);
    }

    private String nextLineText(int index) {
        if (!showNextLine) return "";
        if (previewLyrics != lyrics || previewLineIndex != index) {
            previewLyrics = lyrics;
            previewLineIndex = index;
            previewText = "";
            for (int next = Math.max(0, index + 1); next < lyrics.original.lines.size(); next++) {
                String text = lyrics.original.lines.get(next).text;
                if (hasLyricText(text)) { previewText = text; break; }
            }
        }
        return previewText;
    }

    private void showLyricRows(String text, String translatedText, String nextText, int index,
                               long position, long now, boolean allowTransition) {
        boolean textChanged = !original.text.equals(text) || !translation.text.equals(translatedText)
                || !nextLine.text.equals(nextText);
        LyricLineTransition.Change change = lineTransition.show(lyrics, index, position, now, lyricPlaybackRate,
                textChanged, allowTransition && canAnimate() && hasLyricText(original.text));
        if (change == LyricLineTransition.Change.NONE) { updateRowVisibility(); return; }
        // Discard the previous outgoing snapshot before taking the next; no stacked seek ghosts.
        finishTextTransitions();
        boolean animate = change == LyricLineTransition.Change.SCROLL;
        original.setLyricText(text, animate);
        translation.setLyricText(translatedText, animate);
        nextLine.setLyricText(nextText, animate);
        updateRowVisibility();
        root.invalidate();
    }

    private void advanceLineTransition(long now) {
        if (!lineTransition.running()) return;
        if (!lineTransition.advance(now)) { finishTextTransitions(); return; }
        root.invalidate();
    }

    private void finishLineTransition() {
        lineTransition.finish();
        finishTextTransitions();
    }

    private void finishTextTransitions() {
        if (original != null) original.finishTextTransition();
        if (translation != null) translation.finishTextTransition();
        if (nextLine != null) nextLine.finishTextTransition();
        updateRowVisibility();
        if (root != null) root.invalidate();
    }

    private void updateRowVisibility() {
        // Keep slots through untranslated/instrumental/last rows; toggling a setting is an explicit layout change.
        if (translation != null) translation.setVisibility(showTranslation && lyrics != null
                && !lyrics.translation.lines.isEmpty() ? View.VISIBLE : View.GONE);
        if (nextLine != null) nextLine.setVisibility(showNextLine && lyrics != null
                && !lyrics.original.lines.isEmpty() ? View.VISIBLE : View.GONE);
    }

    private static boolean hasLyricText(String text) {
        if (text == null) return false;
        for (int offset = 0; offset < text.length();) {
            int point = text.codePointAt(offset);
            if (!Character.isWhitespace(point) && !Character.isSpaceChar(point)) return true;
            offset += Character.charCount(point);
        }
        return false;
    }

    private void loadLyricsForTrack(long id, android.content.SharedPreferences state) {
        lyricTrackId = id;
        lyrics = null;
        stopFrames();
        previewLyrics = null;
        previewLineIndex = Integer.MIN_VALUE;
        previewText = "";
        long generation = ++lyricGeneration;
        JSONObject song = currentSong(state);
        loadingLyrics = true;
        nextValidationAt = SystemClock.elapsedRealtime() + 30_000;
        lyricWorker.execute(() -> {
            try {
                LyricRepository.Lyrics loaded = LyricRepository.loadForTrack(this, song);
                long remoteId = LyricOverlaySettings.remoteLyricId(song);
                if (!loaded.local && remoteId > 0 && LyricRepository.hasValidationWifi(this)) {
                    try {
                        LyricRepository.Lyrics refreshed = LyricRepository.revalidateOnWifi(this, remoteId);
                        if (refreshed != null) loaded = refreshed;
                    } catch (java.io.IOException deferred) { Log.d(TAG, "Wi-Fi lyric refresh deferred; keeping cached lyrics"); }
                }
                LyricRepository.Lyrics result = loaded;
                handler.post(() -> {
                    if (!destroyed && generation == lyricGeneration) { lyrics = result; loadingLyrics = false; }
                });
            } catch (Exception unavailable) {
                Log.w(TAG, "Lyrics unavailable: " + unavailable.getClass().getSimpleName());
                handler.post(() -> { if (generation == lyricGeneration) loadingLyrics = false; });
            }
        });
    }

    private void validateLyrics(JSONObject song, long generation) {
        long id = LyricOverlaySettings.remoteLyricId(song);
        if (id <= 0 || lyrics != null && lyrics.local || !LyricOverlaySettings.wifiValidation(this) || !LyricRepository.hasValidationWifi(this)) return;
        loadingLyrics = true;
        lyricWorker.execute(() -> {
            try {
                LyricRepository.Lyrics refreshed = LyricRepository.revalidateOnWifi(this, id);
                handler.post(() -> {
                    if (!destroyed && generation == lyricGeneration) {
                        if (refreshed != null) lyrics = refreshed;
                        loadingLyrics = false;
                    }
                });
            } catch (java.io.IOException unavailable) {
                Log.d(TAG, "Wi-Fi lyric validation deferred; keeping offline copy");
                handler.post(() -> { if (generation == lyricGeneration) loadingLyrics = false; });
            }
        });
    }

    private static float clampFraction(long position, long start, long end) {
        if (end <= start) return 0f;
        return Math.max(0f, Math.min(1f, (float) (position - start) / (end - start)));
    }

    private JSONObject currentSong(android.content.SharedPreferences state) {
        try { return new JSONObject(state.getString("current_track", "{}")); }
        catch (org.json.JSONException invalid) { return new JSONObject(); }
    }

    private void disposeOverlay() {
        if (destroyed) return;
        destroyed = true;
        if (active == this) active = null;
        lyricGeneration++;
        handler.removeCallbacksAndMessages(null);
        if (choreographer != null && settingsRefreshScheduled) choreographer.removeFrameCallback(refreshFrame);
        lyricWorker.shutdownNow();
        detachWindow();
        root = null;
        notice.cancel();
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private float dpFloat(int value) { return value * getResources().getDisplayMetrics().density; }

    private final class DragWindow implements View.OnTouchListener {
        private float downX, downY;
        private int startX, startY;
        private boolean moved;

        @Override public boolean onTouch(View view, MotionEvent event) {
            if (destroyed || view != root || !view.isAttachedToWindow() || view.getWindowVisibility() != View.VISIBLE
                    || LyricOverlaySettings.locked(LyricOverlayController.this)) return false;
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = event.getRawX(); downY = event.getRawY();
                    startX = windowParams.x; startY = windowParams.y; moved = false;
                    return true;
                case MotionEvent.ACTION_MOVE:
                    float dx = event.getRawX() - downX, dy = event.getRawY() - downY;
                    if (Math.abs(dx) + Math.abs(dy) > dp(4)) moved = true;
                    if (moved) {
                        windowParams.x = startX + Math.round(dx);
                        windowParams.y = Math.max(0, startY + Math.round(dy));
                        updateWindowLayout();
                    }
                    return true;
                case MotionEvent.ACTION_UP:
                    if (moved) getSharedPreferences("lyric_overlay", MODE_PRIVATE).edit()
                            .putInt("web_x", windowParams.x).putInt("web_y", windowParams.y).apply();
                    return true;
                default: return true;
            }
        }
    }

    /** Clip and soften the whole lyric track, never the individual moving rows. */
    private final class LyricTrackLayout extends LinearLayout {
        private final Paint edgeMask = new Paint();
        private int fadeSpace;

        LyricTrackLayout(Context context) {
            super(context);
            setClipChildren(false);
            setClipToPadding(false);
            edgeMask.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.DST_IN));
        }

        @Override protected void onDetachedFromWindow() {
            super.onDetachedFromWindow();
            if (this != root || detaching || destroyed) return;
            stopFrames();
            // The parent is cleared after this callback. Never re-add synchronously.
            recovery.detached(SystemClock.elapsedRealtime());
            getSharedPreferences("vutron_process_diagnostics", MODE_PRIVATE).edit()
                    .putLong("overlayDetachedAt", System.currentTimeMillis()).apply();
        }

        @Override protected void onWindowVisibilityChanged(int visibility) {
            super.onWindowVisibilityChanged(visibility);
            if (visibility != View.VISIBLE) stopFrames();
        }

        void setFadeSpace(int pixels) {
            if (fadeSpace == pixels) return;
            fadeSpace = pixels;
            setPadding(dp(16), pixels + dp(4), dp(16), pixels + dp(4));
            rebuildMask();
        }

        private void rebuildMask() {
            if (getHeight() <= 0) return;
            float edge = Math.min(.45f, (float) fadeSpace / getHeight());
            edgeMask.setShader(new LinearGradient(0, 0, 0, getHeight(),
                    new int[]{Color.TRANSPARENT, Color.WHITE, Color.WHITE, Color.TRANSPARENT},
                    new float[]{0f, edge, 1f - edge, 1f}, Shader.TileMode.CLAMP));
        }

        @Override protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
            super.onSizeChanged(width, height, oldWidth, oldHeight);
            rebuildMask();
        }

        float travel() { return Math.max(1, getHeight() - getPaddingTop() - getPaddingBottom()); }

        @Override protected void dispatchDraw(Canvas canvas) {
            if (destroyed || this != root || getWindowVisibility() != VISIBLE) return;
            if (!lineTransition.running()) { drawRows(canvas, false); return; }
            int save = canvas.saveLayer(0, 0, getWidth(), getHeight(), null);
            drawPhase(canvas, true);
            drawPhase(canvas, false);
            canvas.drawRect(0, 0, getWidth(), getHeight(), edgeMask);
            canvas.restoreToCount(save);
        }

        private void drawPhase(Canvas canvas, boolean outgoing) {
            float progress = lineTransition.progress();
            float opacity = outgoing ? LyricLineTransition.outgoingOpacity(progress) : LyricLineTransition.incomingOpacity(progress);
            if (opacity <= 0f) return;
            // Composite the entire sentence group so explicit shadow alpha fades with the glyphs.
            int save = canvas.saveLayerAlpha(0, 0, getWidth(), getHeight(), Math.round(opacity * 255));
            canvas.translate(0, outgoing ? LyricLineTransition.outgoingOffset(progress, travel())
                    : LyricLineTransition.incomingOffset(progress, travel()));
            drawRows(canvas, outgoing);
            canvas.restoreToCount(save);
        }

        private void drawRows(Canvas canvas, boolean outgoing) {
            original.drawRow(canvas, outgoing, getHeight());
            translation.drawRow(canvas, outgoing, getHeight());
            nextLine.drawRow(canvas, outgoing, getHeight());
        }
    }

    /** Smoothly reveals timed text and scrolls long lines to keep the active words visible. */
    private final class TimedLyricView extends View {
        private final TextPaint textPaint = new TextPaint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        private String text = "";
        private StaticLayout layout;
        private StaticLayout outgoingLayout;
        private float outgoingProgress;
        private boolean transitioning;
        private float progress;
        private float textSizePx;
        private int playedColor = LyricOverlaySettings.DEFAULT_PLAYED_COLOR;
        private int unplayedColor = LyricOverlaySettings.DEFAULT_UNPLAYED_COLOR;
        private int lastContentWidth = -1;
        private final Path reveal = new Path();
        private final boolean preview;
        private final boolean translated;
        private LyricRepository.Lyrics capacityLyrics;
        private int capacityWidth = -1;
        private int capacityHeight;

        TimedLyricView(Context context) {
            this(context, false, false);
        }

        TimedLyricView(Context context, boolean preview, boolean translated) {
            super(context);
            this.preview = preview;
            this.translated = translated;
            textPaint.setTypeface(Typeface.create("sans-serif", preview ? Typeface.NORMAL : Typeface.BOLD));
            setPadding(0, dp(3), 0, dp(3));
            setWillNotDraw(false);
        }

        void setLyricText(String value, boolean animate) {
            String next = value == null ? "" : value;
            boolean changed = !text.equals(next);
            if (changed && lyrics == null) capacityWidth = -1;
            boolean needsMeasure = capacityLyrics != lyrics || capacityWidth < 0;
            if (needsMeasure) requestLayout();
            if (!changed && !animate) return;
            if (animate) {
                ensureLayout(getWidth() - getPaddingLeft() - getPaddingRight());
                outgoingLayout = layout;
                outgoingProgress = progress;
                transitioning = outgoingLayout != null || hasLyricText(next);
            }
            text = next;
            setContentDescription(next);
            progress = 0;
            if (changed) {
                layout = null;
                lastContentWidth = -1;
            }
            invalidate();
        }

        void finishTextTransition() {
            if (!transitioning) return;
            outgoingLayout = null;
            transitioning = false;
            invalidate();
        }

        void setLyricSize(int sp) {
            float next = sp * getResources().getDisplayMetrics().scaledDensity;
            if (textSizePx == next) return;
            textSizePx = next;
            textPaint.setTextSize(next);
            layout = null;
            lastContentWidth = -1;
            capacityWidth = -1;
            requestLayout();
            invalidate();
        }

        void setColors(int played, int unplayed) {
            playedColor = played;
            unplayedColor = unplayed;
            invalidate();
        }

        void setLyricShadow(boolean enabled, float radius, int color) {
            if (enabled && radius > 0) textPaint.setShadowLayer(radius, 0, dp(1), color);
            else textPaint.clearShadowLayer();
            invalidate();
        }

        void setProgress(float value) {
            float next = Math.max(0f, Math.min(text.length(), value));
            if (Math.abs(progress - next) < .0001f) return;
            progress = next;
            if (root != null) root.invalidate();
        }

        private void ensureLayout(int contentWidth) {
            if (contentWidth <= 0 || text.isEmpty()) { layout = null; return; }
            if (layout != null && contentWidth == lastContentWidth) return;
            layout = buildTextLayout(text, contentWidth);
            lastContentWidth = contentWidth;
        }

        private StaticLayout buildTextLayout(String value, int contentWidth) {
            int layoutWidth = contentWidth;
            if (!preview && value.indexOf('\n') < 0) layoutWidth = Math.max(contentWidth, (int) Math.ceil(textPaint.measureText(value)));
            return StaticLayout.Builder.obtain(value, 0, value.length(), textPaint, layoutWidth)
                    .setAlignment(Layout.Alignment.ALIGN_CENTER)
                    .setIncludePad(false)
                    .setBreakStrategy(android.graphics.text.LineBreaker.BREAK_STRATEGY_SIMPLE)
                    .setHyphenationFrequency(Layout.HYPHENATION_FREQUENCY_NONE)
                    .build();
        }

        private void ensureCapacity(int contentWidth) {
            if (capacityLyrics == lyrics && capacityWidth == contentWidth) return;
            capacityLyrics = lyrics;
            capacityWidth = contentWidth;
            capacityHeight = buildTextLayout("Ag", contentWidth).getHeight();
            if (layout != null) capacityHeight = Math.max(capacityHeight, layout.getHeight());
            if (lyrics == null) return;
            // One scan per track/font/width. No outgoing/current max or shrinking at sentence boundaries.
            LyricTimeline timeline = translated ? lyrics.translation : lyrics.original;
            for (LyricTimeline.Line line : timeline.lines) {
                if (hasLyricText(line.text)) capacityHeight = Math.max(capacityHeight, buildTextLayout(line.text, contentWidth).getHeight());
            }
            if (!preview && !translated && hasLyricText(lyricTitle)) {
                capacityHeight = Math.max(capacityHeight, buildTextLayout(lyricTitle, contentWidth).getHeight());
            }
        }

        @Override protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
            int width = MeasureSpec.getSize(widthMeasureSpec);
            if (MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.UNSPECIFIED) width = dp(320);
            int contentWidth = Math.max(1, width - getPaddingLeft() - getPaddingRight());
            ensureLayout(contentWidth);
            ensureCapacity(contentWidth);
            int height = capacityHeight + getPaddingTop() + getPaddingBottom();
            setMeasuredDimension(resolveSize(width, widthMeasureSpec), resolveSize(height, heightMeasureSpec));
        }

        @Override protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
            super.onSizeChanged(width, height, oldWidth, oldHeight);
            if (oldWidth > 0 && width != oldWidth) finishLineTransition();
        }

        @Override protected void onDetachedFromWindow() {
            stopFrames();
            super.onDetachedFromWindow();
        }

        void drawRow(Canvas canvas, boolean outgoing, int trackHeight) {
            if (getVisibility() != View.VISIBLE) return;
            int viewportWidth = getWidth() - getPaddingLeft() - getPaddingRight();
            ensureLayout(viewportWidth);
            StaticLayout textLayout = outgoing ? outgoingLayout : layout;
            if (textLayout == null) return;
            int save = canvas.save();
            canvas.translate(getLeft(), getTop());
            // One parent clip and one common offset; no per-row vertical clipping or centering.
            canvas.clipRect(getPaddingLeft(), -trackHeight, getWidth() - getPaddingRight(), trackHeight * 2f);
            drawTextLayout(canvas, textLayout, outgoing ? outgoingProgress : progress);
            canvas.restoreToCount(save);
        }

        private void drawTextLayout(Canvas canvas, StaticLayout textLayout, float characterPosition) {
            int viewportWidth = getWidth() - getPaddingLeft() - getPaddingRight();
            float scroll = 0;
            if (textLayout.getWidth() > viewportWidth) {
                float focus = horizontalAt(textLayout, characterPosition);
                scroll = Math.max(0f, Math.min(textLayout.getWidth() - viewportWidth, focus - viewportWidth / 2f));
            }
            int save = canvas.save();
            canvas.translate(getPaddingLeft() - scroll, getPaddingTop());
            textPaint.setColor(unplayedColor);
            textLayout.draw(canvas);
            Path reveal = revealPath(textLayout, characterPosition);
            if (reveal != null && !reveal.isEmpty()) {
                int revealSave = canvas.save();
                canvas.clipPath(reveal);
                textPaint.setColor(playedColor);
                textLayout.draw(canvas);
                canvas.restoreToCount(revealSave);
            }
            canvas.restoreToCount(save);
        }

        private Path revealPath(StaticLayout textLayout, float characterPosition) {
            CharSequence text = textLayout.getText();
            int length = text.length();
            if (length == 0 || characterPosition <= 0) return null;
            Path path = reveal;
            path.rewind();
            if (characterPosition >= length) {
                path.addRect(0, 0, textLayout.getWidth(), textLayout.getHeight(), Path.Direction.CW);
                return path;
            }
            int index = (int) characterPosition;
            if (index > 0 && index < length && Character.isHighSurrogate(text.charAt(index - 1))
                    && Character.isLowSurrogate(text.charAt(index))) index--;
            int line = textLayout.getLineForOffset(index);
            for (int i = 0; i < line; i++) path.addRect(0, textLayout.getLineTop(i),
                    textLayout.getWidth(), textLayout.getLineBottom(i), Path.Direction.CW);
            float edge = horizontalAt(textLayout, characterPosition);
            float top = textLayout.getLineTop(line), bottom = textLayout.getLineBottom(line);
            if (textLayout.getParagraphDirection(line) >= 0) path.addRect(0, top, Math.max(0, edge), bottom, Path.Direction.CW);
            else path.addRect(Math.min(textLayout.getWidth(), edge), top, textLayout.getWidth(), bottom, Path.Direction.CW);
            return path;
        }

        private float horizontalAt(StaticLayout textLayout, float characterPosition) {
            CharSequence text = textLayout.getText();
            float bounded = Math.max(0f, Math.min(text.length(), characterPosition));
            int first = (int) bounded;
            if (first >= text.length()) return textLayout.getPrimaryHorizontal(text.length());
            if (first > 0 && Character.isLowSurrogate(text.charAt(first)) && Character.isHighSurrogate(text.charAt(first - 1))) first--;
            int end = first + Character.charCount(Character.codePointAt(text, first));
            float fraction = (bounded - first) / (end - first);
            float startX = textLayout.getPrimaryHorizontal(first), endX = textLayout.getPrimaryHorizontal(end);
            if (textLayout.getLineForOffset(first) != textLayout.getLineForOffset(end)) {
                int line = textLayout.getLineForOffset(first);
                endX = textLayout.getParagraphDirection(line) >= 0 ? textLayout.getLineRight(line) : textLayout.getLineLeft(line);
            }
            return startX + (endX - startX) * fraction;
        }
    }
}
