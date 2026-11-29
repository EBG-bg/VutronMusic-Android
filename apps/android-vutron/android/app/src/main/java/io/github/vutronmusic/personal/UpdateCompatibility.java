package io.github.vutronmusic.personal;

import org.json.JSONObject;
import java.io.File;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipFile;
import java.util.zip.ZipEntry;

/** Only called after APK digest, package identity and signer verification. */
final class UpdateCompatibility {
    private UpdateCompatibility() { }
    static boolean canReadData(File apk, int schema) throws Exception {
        try (ZipFile zip = new ZipFile(apk)) {
            ZipEntry entry = zip.getEntry("assets/release-compatibility.json");
            if (entry == null || entry.getSize() > 4096) return false;
            try (InputStream input = zip.getInputStream(entry); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[1024]; int count;
                while ((count = input.read(buffer)) != -1) {
                    if (out.size() + count > 4096) return false;
                    out.write(buffer, 0, count);
                }
                JSONObject value = new JSONObject(out.toString(StandardCharsets.UTF_8.name()));
                return value.optInt("format") == 1 && "mobile".equals(value.optString("edition"))
                        && value.optInt("minReadableSchema", Integer.MAX_VALUE) <= schema
                        && value.optInt("maxReadableSchema", -1) >= schema;
            }
        }
    }
}
