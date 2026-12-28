package io.github.vutronmusic.personal;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;

/** Radio/program IDs never stand in for the mainSong ID used by audio, queues and caches. */
final class NeteaseRadioLibrary {
    private NeteaseRadioLibrary() { }
    static final class Session {
        final Context context;
        final SessionStore.Version login;
        final long userId;
        final NeteaseApi api;
        Session(Context context, SessionStore.Version login, long expectedUser) throws Exception {
            this.context = context;
            this.login = login;
            checkOwner();
            String cookie = login.loadIfCurrent(context);
            String raw = context.getSharedPreferences("vutron_user", Context.MODE_PRIVATE).getString("profile", "");
            userId = raw.isEmpty() ? 0 : new JSONObject(raw).optLong("userId");
            if (userId <= 0 || cookie.isEmpty()) throw new IOException("RADIO_LOGIN_REQUIRED");
            if (expectedUser > 0 && expectedUser != userId) throw new IOException("RADIO_ACCOUNT_CHANGED");
            check();
            api = MusicConnectivity.netease(context, cookie, () -> login.current() && !LocalOnlyMode.enabled(context));
        }
        void check() throws IOException {
            LocalOnlyMode.requireOnline(context);
            checkOwner();
        }
        void checkOwner() throws IOException {
            if (!login.current()) throw new IOException("RADIO_ACCOUNT_CHANGED");
        }
    }
    static JSONObject summary(Context context, JSONObject value) throws Exception {
        JSONObject dj = value.optJSONObject("dj");
        String cover = value.optString("picUrl");
        return new JSONObject().put("id", value.getLong("id")).put("name", value.optString("name"))
                .put("description", value.optString("desc")).put("picUrl", cover).put("picLocalUri", ArtworkCache.resolve(context, cover))
                .put("creator", dj == null ? new JSONObject() : new JSONObject().put("userId", dj.optLong("userId"))
                        .put("nickname", dj.optString("nickname")).put("avatarUrl", dj.optString("avatarUrl")))
                .put("programCount", value.optInt("programCount")).put("subscribed", value.optBoolean("subed", value.optBoolean("subscribed")))
                .put("category", value.optString("category")).put("price", value.optLong("price"));
    }
    static JSONObject list(Session session, String kind, String keywords, int offset, int limit) throws Exception {
        JSONObject response = session.api.radioList(kind, keywords, offset, limit);
        JSONObject body = "search".equals(kind) ? response.optJSONObject("result") : response;
        if (body == null) throw new IOException("RADIO_INVALID_RESPONSE");
        JSONArray raw = body.optJSONArray("djRadios");
        if (raw == null && !"search".equals(kind)) raw = body.optJSONArray("data");
        if (raw == null) raw = new JSONArray();
        JSONArray rows = new JSONArray();
        int start = "recommended".equals(kind) ? Math.min(offset, raw.length()) : 0;
        int end = "recommended".equals(kind) ? Math.min(start + limit, raw.length()) : raw.length();
        for (int i = start; i < end; i++) rows.put(summary(session.context, raw.getJSONObject(i)));
        int total = body.optInt("djRadiosCount", body.optInt("count", "recommended".equals(kind) ? raw.length() : offset + rows.length()));
        boolean more = !"recommended".equals(kind) && body.has("hasMore") ? body.optBoolean("hasMore") : offset + rows.length() < total;
        session.check();
        return page(session, "radios", rows, offset, total, more);
    }
    static JSONObject programs(Session session, long radioId, int offset, int limit, boolean ascending) throws Exception {
        JSONObject response = session.api.radioPrograms(radioId, offset, limit, ascending);
        JSONArray raw = response.optJSONArray("programs"), rows = new JSONArray();
        if (raw == null) throw new IOException("RADIO_INVALID_RESPONSE");
        for (int i = 0; i < raw.length(); i++) rows.put(program(session.context, raw.getJSONObject(i)));
        int total = response.optInt("count", offset + rows.length());
        boolean more = response.optBoolean("more", offset + rows.length() < total);
        session.check();
        return page(session, "programs", rows, offset, total, more).put("radioId", radioId).put("ascending", ascending);
    }
    private static JSONObject page(Session session, String field, JSONArray rows, int offset, int total, boolean more) throws Exception {
        return new JSONObject().put("userId", session.userId).put(field, rows).put("offset", offset)
                .put("nextOffset", offset + rows.length()).put("total", total).put("hasMore", more && rows.length() > 0);
    }
    static JSONObject program(Context context, JSONObject value) throws Exception {
        JSONObject song = value.optJSONObject("mainSong"), radio = value.optJSONObject("radio"), dj = value.optJSONObject("dj");
        long id = value.getLong("id"), songId = song == null ? 0 : song.optLong("id"), radioId = radio == null ? 0 : radio.optLong("id");
        String cover = value.optString("coverUrl", radio == null ? "" : radio.optString("picUrl"));
        JSONObject row = new JSONObject().put("id", id).put("radioId", radioId).put("name", value.optString("name"))
                .put("description", value.optString("description")).put("coverUrl", cover).put("coverLocalUri", ArtworkCache.resolve(context, cover))
                .put("duration", value.optLong("duration", song == null ? 0 : song.optLong("duration")))
                .put("createTime", value.optLong("createTime")).put("serialNum", value.optInt("serialNum"))
                .put("listenerCount", value.optLong("listenerCount")).put("mainSongId", songId)
                .put("canAttemptPlayback", songId > 0).put("reason", songId > 0 ? "" : "RADIO_AUDIO_UNAVAILABLE");
        if (songId > 0) row.put("track", new JSONObject().put("id", songId).put("neteaseId", songId).put("source", "netease-radio")
                .put("name", value.optString("name", song.optString("name"))).put("duration", row.getLong("duration"))
                .put("artists", new JSONArray().put(dj == null ? "" : dj.optString("nickname")))
                .put("album", radio == null ? "" : radio.optString("name")).put("picUrl", cover).put("picLocalUri", row.getString("coverLocalUri"))
                .put("radioId", radioId).put("radioProgramId", id).put("playlistVolumeKey", "netease-radio:" + radioId)
                .put("playlistVolumeName", radio == null ? "" : radio.optString("name"))
                .put("playlistOrderScope", "netease-radio").put("playlistOrderKey", String.valueOf(radioId)));
        return row;
    }
    static boolean isProgram(JSONObject track) { return track != null && track.optLong("radioProgramId") > 0; }
    static JSONObject resolve(Context context, JSONObject track, boolean compatible) throws Exception {
        SessionStore.Version login = SessionStore.version(context);
        String cookie = login.loadIfCurrent(context);
        if (cookie.isEmpty()) throw new IOException("RADIO_LOGIN_REQUIRED");
        LocalOnlyMode.requireOnline(context);
        NeteaseApi api = MusicConnectivity.unobservedApi(cookie, () -> login.current() && !LocalOnlyMode.enabled(context));
        JSONObject result = compatible ? api.compatibleSongUrl(track.getLong("id")) : api.songUrl(track.getLong("id"));
        if (!login.current()) throw new IOException("RADIO_ACCOUNT_CHANGED");
        // Programmes must not be matched to unrelated music on another platform.
        return EmbeddedSources.playable(context, PlaybackSourceResolver.fullTrack(result, "netease"));
    }
}
