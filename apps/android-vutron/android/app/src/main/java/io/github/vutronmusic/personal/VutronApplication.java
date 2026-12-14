package io.github.vutronmusic.personal;

import android.app.Application;
import android.os.Build;
import android.os.Process;
import android.util.Log;

/** Services can start without a WebView or an Activity. Install once per main process. */
public final class VutronApplication extends Application {
    @Override public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT < 30 || !getPackageName().equals(Application.getProcessName())) return;
        try {
            Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
            if (previous != null) Thread.setDefaultUncaughtExceptionHandler(
                    new LocalCrashSummary(LocalCrashSummary.file(this), Process.myPid(), previous));
        } catch (RuntimeException unavailable) {
            Log.w("VutronExit", "Local crash summary unavailable: " + unavailable.getClass().getSimpleName());
        }
    }
}
