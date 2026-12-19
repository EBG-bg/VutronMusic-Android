package io.github.vutronmusic.personal;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.function.BooleanSupplier;
import okhttp3.Call;
import okhttp3.Response;

/** Optional public catalog hints. No account, artwork, or global connectivity reporting. */
final class SearchSuggestions {
    private static final int MAX_BYTES = 32 * 1024;

    private SearchSuggestions() { }

    static String keywords(String raw) {
        if (raw == null || raw.length() > 200) return "";
        String text = raw.trim();
        return text.isBlank() || text.codePoints().anyMatch(Character::isISOControl) ? "" : text;
    }

    static List<String> fetch(String keywords, BooleanSupplier allowed) throws IOException {
        check(allowed);
        Call call = AnonymousMusicHttp.suggestions(keywords);
        NetworkReadScope.attach(call, call::cancel);
        try {
            check(allowed);
            try (Response response = call.execute()) {
                List<String> result = !response.isSuccessful() || response.body() == null
                        ? List.of() : read(response.body().byteStream(), allowed);
                check(allowed);
                return result;
            }
        } finally { NetworkReadScope.detach(call); }
    }

    private static void check(BooleanSupplier allowed) throws InterruptedIOException {
        NetworkReadScope.check();
        if (!allowed.getAsBoolean()) throw new InterruptedIOException("REQUEST_CANCELLED");
    }

    static List<String> read(InputStream input, BooleanSupplier allowed) throws IOException {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        byte[] bytes = new byte[4096];
        int count;
        while ((count = input.read(bytes)) != -1) {
            check(allowed);
            if (data.size() + count > MAX_BYTES) return List.of();
            data.write(bytes, 0, count);
        }
        check(allowed);
        try {
            JSONObject response = new JSONObject(new String(data.toByteArray(), StandardCharsets.UTF_8));
            JSONObject result = response.optJSONObject("result");
            if (response.optInt("code") != 200 || result == null) return List.of();
            JSONArray rows = result.optJSONArray("allMatch");
            if (rows == null) return List.of();
            List<String> suggestions = new ArrayList<>();
            for (int i = 0; i < rows.length() && suggestions.size() < 6; i++) {
                JSONObject row = rows.optJSONObject(i);
                if (row == null || !(row.opt("keyword") instanceof String keyword)) continue;
                String text = keywords(keyword);
                if (!text.isEmpty() && suggestions.stream().noneMatch(text::equalsIgnoreCase)) suggestions.add(text);
            }
            return suggestions;
        } catch (JSONException malformed) {
            return List.of();
        }
    }
}
