package io.github.vutronmusic.personal;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int NOTIFICATION_PERMISSION_REQUEST = 7001;
    private static final String APPEARANCE_PREFERENCES = "vutron_system_appearance";
    private boolean activityResumed, rendererGone, recreationScheduled;

    @Override protected void onCreate(android.os.Bundle state) {
        registerPlugin(VutronMusicPlugin.class);
        super.onCreate(state);
        if (bridge != null) bridge.addWebViewListener(new com.getcapacitor.WebViewListener() {
            @android.annotation.TargetApi(26)
            @Override public boolean onRenderProcessGone(android.webkit.WebView view, android.webkit.RenderProcessGoneDetail detail) {
                // A background renderer may be reclaimed while native audio is healthy.
                // Returning false lets WebView terminate this process and the playback service with it.
                rendererGone = true;
                getSharedPreferences("vutron_process_diagnostics", MODE_PRIVATE).edit()
                        .putLong("rendererExitAt", System.currentTimeMillis()).putBoolean("rendererCrashed", detail.didCrash())
                        .putInt("rendererPriority", detail.rendererPriorityAtExit()).apply();
                android.util.Log.w("VutronWebView", "Renderer exited; preserving native playback, crashed=" + detail.didCrash());
                com.getcapacitor.Bridge expired = bridge;
                bridge = null;
                if (expired != null) expired.onDestroy();
                if (view.getParent() instanceof android.view.ViewGroup parent) parent.removeView(view);
                view.destroy();
                if (activityResumed) recreateRenderer();
                return true;
            }
        });
        restoreSystemAppearance();
        if (android.os.Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION_PERMISSION_REQUEST);
        }
    }

    @Override public void onResume() {
        super.onResume();
        activityResumed = true;
        if (rendererGone) { recreateRenderer(); return; }
        restoreSystemAppearance();
        if (!android.provider.Settings.canDrawOverlays(this)) return;
        android.content.SharedPreferences preferences = getSharedPreferences("lyric_overlay", MODE_PRIVATE);
        boolean pending = preferences.getBoolean("pending_enable", false);
        if (!pending && !LyricOverlaySettings.enabled(this)) return;
        preferences.edit().putBoolean("pending_enable", false).apply();
        LyricOverlaySettings.enabled(this, true);
        AndroidLyricOverlayService.requestShow(this);
    }

    @Override public void onPause() {
        activityResumed = false;
        super.onPause();
        if (!isChangingConfigurations() && !isFinishing()) {
            ProcessExitDiagnostics.recordPause(this, AndroidPlaybackService.isActive(), AndroidLyricOverlayService.windowAttached());
        }
    }

    private void recreateRenderer() {
        if (recreationScheduled || isFinishing() || isDestroyed()) return;
        recreationScheduled = true;
        getWindow().getDecorView().post(() -> {
            recreationScheduled = false;
            if (activityResumed && rendererGone && !isFinishing() && !isDestroyed()) recreate();
        });
    }

    /** Called on the UI thread with the resolved Vue theme. */
    void setSystemAppearance(boolean dark) {
        getSharedPreferences(APPEARANCE_PREFERENCES, MODE_PRIVATE).edit().putBoolean("dark", dark).apply();
        applySystemAppearance(dark);
    }

    private void restoreSystemAppearance() {
        boolean systemDark = (getResources().getConfiguration().uiMode
                & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        applySystemAppearance(getSharedPreferences(APPEARANCE_PREFERENCES, MODE_PRIVATE).getBoolean("dark", systemDark));
    }

    @SuppressWarnings("deprecation")
    private void applySystemAppearance(boolean dark) {
        android.view.Window window = getWindow();
        int background = dark ? android.graphics.Color.rgb(20, 21, 25) : android.graphics.Color.rgb(246, 248, 252);
        // Capacitor keeps system-bar/cutout margins around the WebView. The
        // native surface behind those margins must also follow the page theme.
        window.getDecorView().setBackgroundColor(background);
        androidx.core.view.WindowInsetsControllerCompat bars =
                androidx.core.view.WindowCompat.getInsetsController(window, window.getDecorView());
        bars.setAppearanceLightStatusBars(!dark);
        bars.setAppearanceLightNavigationBars(!dark);
        if (android.os.Build.VERSION.SDK_INT < 35) {
            window.setStatusBarColor(background);
            window.setNavigationBarColor(background);
        }
    }
}
