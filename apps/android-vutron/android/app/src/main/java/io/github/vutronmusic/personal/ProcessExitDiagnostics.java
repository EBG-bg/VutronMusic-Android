package io.github.vutronmusic.personal;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.os.Build;
import android.util.Log;
import java.nio.ByteBuffer;
import org.json.JSONArray;
import org.json.JSONObject;

/** System exit records for this package only. A signal does not identify who sent it. */
final class ProcessExitDiagnostics {
    private static final short PAUSE_V1 = 0x5601;
    private static final int PAUSE_BYTES = 11;

    private ProcessExitDiagnostics() { }

    /** Attach a bounded snapshot to the current process, not to a later, unrelated exit. */
    static void recordPause(Context context, boolean playbackActive, boolean windowAttached) {
        if (Build.VERSION.SDK_INT < 30) return;
        ActivityManager manager = context.getSystemService(ActivityManager.class);
        if (manager == null) return;
        try {
            manager.setProcessStateSummary(pauseSummary(System.currentTimeMillis(), playbackActive, windowAttached));
        } catch (RuntimeException unavailable) {
            // Android may throttle this optional diagnostic. Never fail an Activity transition.
            Log.w("VutronExit", "Pause summary unavailable: " + unavailable.getClass().getSimpleName());
        }
    }

    static byte[] pauseSummary(long timestamp, boolean playbackActive, boolean windowAttached) {
        int flags = (playbackActive ? 1 : 0) | (windowAttached ? 2 : 0);
        return ByteBuffer.allocate(PAUSE_BYTES).putShort(PAUSE_V1).putLong(timestamp).put((byte) flags).array();
    }

    static JSONObject readPause(byte[] summary, long exitTimestamp) throws org.json.JSONException {
        if (summary == null || summary.length != PAUSE_BYTES) return null;
        ByteBuffer bytes = ByteBuffer.wrap(summary);
        if (bytes.getShort() != PAUSE_V1) return null;
        long timestamp = bytes.getLong();
        int flags = bytes.get();
        if (timestamp <= 0 || timestamp > exitTimestamp || (flags & ~3) != 0) return null;
        return new JSONObject().put("timestamp", timestamp).put("playbackActive", (flags & 1) != 0)
                .put("overlayAttached", (flags & 2) != 0);
    }

    static JSONObject read(Context context, int limit) throws Exception {
        JSONArray entries = new JSONArray();
        JSONObject result = new JSONObject().put("supported", Build.VERSION.SDK_INT >= 30).put("entries", entries);
        android.content.SharedPreferences renderer = context.getSharedPreferences("vutron_process_diagnostics", Context.MODE_PRIVATE);
        result.put("overlayDetachedAt", renderer.getLong("overlayDetachedAt", 0));
        if (renderer.getLong("rendererExitAt", 0) > 0) result.put("lastRendererExit", new JSONObject()
                .put("timestamp", renderer.getLong("rendererExitAt", 0)).put("crashed", renderer.getBoolean("rendererCrashed", false))
                .put("priority", renderer.getInt("rendererPriority", 0)));
        if (Build.VERSION.SDK_INT < 30) return result;
        ActivityManager manager = context.getSystemService(ActivityManager.class);
        if (manager == null) return result.put("supported", false);
        LocalCrashSummary.Entry latest = LocalCrashSummary.read(LocalCrashSummary.file(context));
        for (ApplicationExitInfo info : manager.getHistoricalProcessExitReasons(context.getPackageName(), 0, Math.max(1, Math.min(10, limit)))) {
            boolean main = context.getPackageName().equals(info.getProcessName());
            JSONObject crash = main && info.getReason() == ApplicationExitInfo.REASON_CRASH && latest != null
                    ? latest.matchingCrash(info.getPid(), info.getTimestamp()) : null;
            if (crash != null) latest = null;
            entries.put(new JSONObject().put("timestamp", info.getTimestamp()).put("reasonCode", info.getReason())
                    .put("reason", reason(info.getReason())).put("status", info.getStatus())
                    .put("mainProcess", main)
                    .put("crash", crash)
                    .put("lastPause", main ? readPause(info.getProcessStateSummary(), info.getTimestamp()) : null)
                    .put("importance", info.getImportance()).put("pssKb", info.getPss()).put("rssKb", info.getRss()));
        }
        return result;
    }

    static String reason(int code) {
        return switch (code) {
            case ApplicationExitInfo.REASON_UNKNOWN -> "unknown";
            case ApplicationExitInfo.REASON_EXIT_SELF -> "exit_self";
            case ApplicationExitInfo.REASON_CRASH -> "crash";
            case ApplicationExitInfo.REASON_CRASH_NATIVE -> "native_crash";
            case ApplicationExitInfo.REASON_ANR -> "anr";
            case ApplicationExitInfo.REASON_LOW_MEMORY -> "low_memory";
            case ApplicationExitInfo.REASON_SIGNALED -> "signal";
            case ApplicationExitInfo.REASON_USER_REQUESTED -> "user_requested";
            case ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "permission_change";
            case ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "initialization_failure";
            case ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "resource";
            case ApplicationExitInfo.REASON_USER_STOPPED -> "user_stopped";
            case ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "dependency";
            case ApplicationExitInfo.REASON_FREEZER -> "freezer";
            case ApplicationExitInfo.REASON_PACKAGE_STATE_CHANGE -> "package_state";
            case ApplicationExitInfo.REASON_PACKAGE_UPDATED -> "updated";
            default -> "other";
        };
    }
}
