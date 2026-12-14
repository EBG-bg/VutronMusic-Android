package io.github.vutronmusic.personal;

import android.content.Context;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/** One private, bounded record. Never persist messages, file names, thread names or full stacks. */
final class LocalCrashSummary implements Thread.UncaughtExceptionHandler {
    private static final int MAGIC_V1 = 0x56434d01;
    private static final int MAX_BYTES = 280;
    private static final String APP_PREFIX = "io.github.vutronmusic.personal.";
    private static final Pattern TYPE = Pattern.compile("[A-Za-z_$][A-Za-z0-9_.$]{0,95}");
    private static final Pattern FRAME = Pattern.compile("[A-Za-z_$][A-Za-z0-9_.$]*(?:[.]<c?init>)?(?::[0-9]{1,10})?");
    private final AtomicBoolean recording = new AtomicBoolean();
    private final File file;
    private final int pid;
    private final Thread.UncaughtExceptionHandler previous;

    static File file(Context context) {
        return new File(context.getNoBackupFilesDir(), "last-crash.bin");
    }

    LocalCrashSummary(File file, int pid, Thread.UncaughtExceptionHandler previous) {
        this.file = file;
        this.pid = pid;
        this.previous = previous;
    }

    @Override public void uncaughtException(Thread thread, Throwable failure) {
        try {
            if (recording.compareAndSet(false, true)) write(file, pid, System.currentTimeMillis(), failure);
        } catch (Throwable ignored) {
            // Even an exhausted heap or full disk must leave the original crash handler in control.
        } finally {
            previous.uncaughtException(thread, failure);
        }
    }

    private static String firstAppFrame(Throwable error) {
        StackTraceElement[] stack = error.getStackTrace();
        for (int i = 0; i < Math.min(stack.length, 48); i++) {
            StackTraceElement element = stack[i];
            if (!element.getClassName().startsWith(APP_PREFIX)) continue;
            String frame = element.getClassName().substring(APP_PREFIX.length()) + "." + element.getMethodName();
            if (element.getLineNumber() > 0) frame += ":" + element.getLineNumber();
            if (frame.length() <= 160 && FRAME.matcher(frame).matches()) return frame;
        }
        return "";
    }

    static void write(File file, int pid, long timestamp, Throwable failure) throws IOException {
        String type = "", frame = "";
        // Android wraps lifecycle exceptions. Keep the most specific cause and closest app frame.
        for (int depth = 0; failure != null && depth < 6; depth++, failure = failure.getCause()) {
            String name = failure.getClass().getName();
            if (TYPE.matcher(name).matches()) type = name;
            String location = firstAppFrame(failure);
            if (!location.isEmpty()) frame = location;
        }
        if (type.isEmpty()) return;
        try (DataOutputStream out = new DataOutputStream(new FileOutputStream(file))) {
            out.writeInt(MAGIC_V1);
            out.writeInt(pid);
            out.writeLong(timestamp);
            out.writeInt(BuildConfig.VERSION_CODE);
            out.writeUTF(type);
            out.writeUTF(frame);
        }
    }

    record Entry(int pid, long timestamp, int build, String type, String frame) {
        JSONObject matchingCrash(int processId, long exitTimestamp) throws JSONException {
            if (pid != processId || timestamp > exitTimestamp || exitTimestamp - timestamp > 30_000L) return null;
            return new JSONObject().put("type", type).put("frame", frame).put("build", build);
        }
    }

    static Entry read(File file) {
        try {
            if (!file.isFile() || file.length() > MAX_BYTES) return null;
            try (DataInputStream in = new DataInputStream(new FileInputStream(file))) {
                if (in.readInt() != MAGIC_V1) return null;
                int pid = in.readInt();
                long timestamp = in.readLong();
                int build = in.readInt();
                String type = in.readUTF(), frame = in.readUTF();
                if (in.read() != -1 || pid <= 0 || timestamp <= 0 || build <= 0 || !TYPE.matcher(type).matches()
                        || frame.length() > 160 || !frame.isEmpty() && !FRAME.matcher(frame).matches()) return null;
                return new Entry(pid, timestamp, build, type, frame);
            }
        } catch (IOException | SecurityException unavailable) {
            // A partial or unavailable file cannot invalidate the independent system history.
            return null;
        }
    }
}
