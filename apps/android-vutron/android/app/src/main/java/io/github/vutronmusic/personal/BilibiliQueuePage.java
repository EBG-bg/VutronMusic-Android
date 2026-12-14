package io.github.vutronmusic.personal;

import org.json.JSONArray;
import org.json.JSONObject;
import java.util.HashSet;

/** A continuation belongs to one queue and one Bilibili account, not to the current WebView. */
final class BilibiliQueuePage {
    final String account, folder, name;
    final int page;
    final int emptyPages;
    private String loadedPage;

    // Only worker threads enter here. A queue cursor is shared by the browser and the service.
    synchronized JSONObject read(java.util.concurrent.Callable<JSONObject> fetch) throws Exception {
        NetworkReadScope.check();
        if (loadedPage == null) {
            JSONObject value = fetch.call();
            NetworkReadScope.check();
            if (value == null || value.optInt("code") != 200) return value;
            JSONObject next = value.optJSONObject("sourceContext");
            if (next == null || !folder.equals(next.optString("mediaId")) || next.optInt("pn") != page + 1
                    || value.optJSONArray("data") == null) throw new java.io.IOException("收藏夹分页无效");
            loadedPage = value.toString();
        }
        return new JSONObject(loadedPage);
    }

    private BilibiliQueuePage(String account, String folder, String name, int page, int emptyPages) {
        this.account = account;
        this.folder = folder;
        this.name = name;
        this.page = page;
        this.emptyPages = emptyPages;
    }

    static BilibiliQueuePage start(String account, String folder, String name, JSONObject cursor) {
        if (cursor == null || !cursor.optBoolean("hasMore") || account.isEmpty()
                || !folder.matches("[1-9][0-9]{0,15}") || !folder.equals(cursor.optString("mediaId"))) return null;
        int page = cursor.optInt("pn");
        if (page < 2 || page > 100000) return null;
        return new BilibiliQueuePage(account, folder, name, page, 0);
    }

    JSONObject params() throws Exception {
        return new JSONObject().put("mediaId", folder).put("pn", page).put("hasMore", true);
    }

    JSONObject encode() throws Exception {
        return params().put("account", account).put("name", name).put("emptyPages", emptyPages);
    }

    static BilibiliQueuePage decode(JSONObject data) {
        if (data == null) return null;
        BilibiliQueuePage value = start(data.optString("account"), data.optString("mediaId"), data.optString("name"), data);
        return value == null ? null : new BilibiliQueuePage(value.account, value.folder, value.name, value.page, data.optInt("emptyPages"));
    }

    boolean matches(String scope, JSONObject params) {
        return params != null && account.equals(scope) && folder.equals(params.optString("mediaId")) && page == params.optInt("pn");
    }

    PlaybackQueue.Snapshot merge(PlaybackQueue.Snapshot current, JSONObject response) throws Exception {
        if (current.continuation != this || response.optInt("code") != 200) return current;
        JSONArray items = response.optJSONArray("data");
        JSONObject cursor = response.optJSONObject("sourceContext");
        if (items == null || cursor == null || !folder.equals(cursor.optString("mediaId"))
                || cursor.optInt("pn") != page + 1) throw new java.io.IOException("收藏夹分页无效");
        HashSet<String> seen = new HashSet<>();
        for (int i = 0; i < current.count(); i++) {
            JSONObject row = current.songs.getJSONObject(i);
            if ("bilibili".equals(row.optString("pluginId")) && account.equals(row.optString("pluginAccountScope")))
                seen.add(row.optString("pluginTrackId"));
        }
        JSONArray added = new JSONArray();
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null || item.optString("id").isEmpty() || !item.optBoolean("playable", true) || !seen.add(item.optString("id"))) continue;
            added.put(PluginTrackAdapter.track("bilibili", item, account)
                    .put("playlistVolumeKey", PluginTrackAdapter.playlistKey("bilibili", account, folder))
                    .put("playlistVolumeName", name).put("playlistOrderKey", folder)
                    .put("playlistOrderScope", PluginTrackAdapter.playlistScope("bilibili", account))
                    .put("pluginPlaylistContext", cursor).put("pluginPlaylistOwner", "bilibili"));
        }
        int empty = added.length() == 0 ? emptyPages + 1 : 0;
        BilibiliQueuePage next = response.optBoolean("hasMore") && items.length() > 0 && empty < 5 && page < 100000
                ? new BilibiliQueuePage(account, folder, name, page + 1, empty) : null;
        return (added.length() == 0 ? current : current.appendMany(added, false)).withContinuation(next);
    }
}
