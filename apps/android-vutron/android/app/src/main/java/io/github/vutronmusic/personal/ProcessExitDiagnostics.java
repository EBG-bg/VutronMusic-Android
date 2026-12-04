package io.github.vutronmusic.personal;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;

/** Local OS evidence distinguishes a crash, ANR and OEM/process kill without exporting logs or credentials. */
final class ProcessExitDiagnostics {
    private ProcessExitDiagnostics() { }

    static JSONObject read(Context context, int limit) throws Exception {
        JSONArray entries = new JSONArray();
        JSONObject result = new JSONObject().put("supported", Build.VERSION.SDK_INT >= 30).put("entries", entries);
        android.content.SharedPreferences renderer = context.getSharedPreferences("vutron_process_diagnostics", Context.MODE_PRIVATE);
        if (renderer.getLong("rendererExitAt", 0) > 0) result.put("lastRendererExit", new JSONObject()
                .put("timestamp", renderer.getLong("rendererExitAt", 0)).put("crashed", renderer.getBoolean("rendererCrashed", false))
                .put("priority", renderer.getInt("rendererPriority", 0)));
        if (Build.VERSION.SDK_INT < 30) return result;
        ActivityManager manager = context.getSystemService(ActivityManager.class);
        if (manager == null) return result.put("supported", false);
        for (ApplicationExitInfo info : manager.getHistoricalProcessExitReasons(context.getPackageName(), 0, Math.max(1, Math.min(10, limit)))) {
            entries.put(new JSONObject().put("timestamp", info.getTimestamp()).put("reasonCode", info.getReason())
                    .put("reason", reason(info.getReason())).put("status", info.getStatus())
                    .put("mainProcess", context.getPackageName().equals(info.getProcessName()))
                    .put("importance", info.getImportance()).put("pssKb", info.getPss()).put("rssKb", info.getRss()));
        }
        return result;
    }

    private static String reason(int code) {
        return switch (code) {
            case ApplicationExitInfo.REASON_CRASH -> "crash";
            case ApplicationExitInfo.REASON_CRASH_NATIVE -> "native_crash";
            case ApplicationExitInfo.REASON_ANR -> "anr";
            case ApplicationExitInfo.REASON_LOW_MEMORY -> "low_memory";
            case ApplicationExitInfo.REASON_SIGNALED -> "signal";
            case ApplicationExitInfo.REASON_USER_REQUESTED -> "user_requested";
            case ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "permission_change";
            default -> "other";
        };
    }
}
