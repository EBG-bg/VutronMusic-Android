package io.github.vutronmusic.personal;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import static org.junit.Assert.*;

public class PlaylistCoversTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();
    private static final String SCOPE = "a".repeat(64);
    private static String image() throws Exception {
        try (var input = PlaylistCoversTest.class.getResourceAsStream("/playlist-cover.jpg")) {
            assertNotNull(input);
            return "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(input.readAllBytes());
        }
    }
    private static JSONObject read(File file) throws Exception {
        return new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
    }
    private static JSONObject list(JSONArray entries) throws Exception {
        return new JSONObject().put("id", "mixed:00000000-0000-0000-0000-000000000001").put("name", "Mix")
                .put("description", "").put("revision", 3).put("createTime", 1).put("updatedAt", 2).put("entries", entries);
    }
    private static JSONObject entry(long id, String pic) throws Exception {
        return new JSONObject().put("id", String.format("00000000-0000-0000-0000-%012d", id)).put("addedAt", 1)
                .put("track", new JSONObject().put("id", id).put("name", "Song").put("picUrl", pic).put("mixedSourceKind", "netease"));
    }
    @Test public void imageValidationRejectsUrlsWrongTypesAndOversizedDimensions() throws Exception {
        assertEquals(image(), PlaylistCoverImage.validate(image()));
        assertEquals("", PlaylistCoverImage.validate(""));
        for (String invalid : new String[]{"https://private.invalid/a?token=secret", "content://image/1", "data:image/svg+xml;base64,AAAA", "data:image/jpeg;base64,not-base64"})
            assertThrows(IOException.class, () -> PlaylistCoverImage.validate(invalid));
        byte[] bytes = Base64.getDecoder().decode(image().substring(image().indexOf(',') + 1));
        for (int i = 0; i < bytes.length - 8; i++) if ((bytes[i] & 255) == 255 && (bytes[i + 1] & 255) == 192) { bytes[i + 7] = 127; bytes[i + 8] = 127; break; }
        String large = "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(bytes);
        assertThrows(IOException.class, () -> PlaylistCoverImage.validate(large));
    }
    @Test public void mixedSummaryFindsArtworkBeyondTheFirstPageAndManualCoverTakesPriority() throws Exception {
        JSONArray entries = new JSONArray(); for (int i = 1; i <= 85; i++) entries.put(entry(i, ""));
        entries.getJSONObject(0).getJSONObject("track").put("picUrl", "vutron://get-default-pic");
        entries.getJSONObject(1).getJSONObject("track").put("picUrl", "http://localhost:41830/local-asset/default-cover?v=1");
        entries.getJSONObject(84).getJSONObject("track").put("picUrl", "https://image.invalid/85.jpg")
                .put("pluginId", "bilibili").put("pluginAccountScope", SCOPE).put("pluginSourceContext", new JSONObject().put("mediaId", "11"));
        JSONObject source = list(entries), automatic = MixedPlaylistStore.header(source);
        assertEquals("https://image.invalid/85.jpg", automatic.getString("coverUrl"));
        assertEquals("bilibili", automatic.getString("coverPluginId"));
        assertEquals(SCOPE, automatic.getString("coverAccountScope"));
        source.put("customCover", image());
        JSONObject custom = MixedPlaylistStore.header(source);
        assertEquals(image(), custom.getString("coverUrl")); assertTrue(custom.getBoolean("customCover"));
        assertFalse(custom.has("coverPluginId"));
        source.remove("customCover"); assertEquals(automatic.toString(), MixedPlaylistStore.header(source).toString());
        assertEquals("", MixedPlaylistStore.header(list(new JSONArray())).getString("coverUrl"));
    }
    @Test public void mixedBackupRetainsManualArtworkAndRejectsNonportableCoverUrls() throws Exception {
        JSONObject source = list(new JSONArray().put(entry(1, ""))).put("customCover", image());
        JSONObject restored = MixedPlaylistStore.validateBackup(new JSONArray().put(source)).getJSONObject(0);
        assertEquals(image(), restored.getString("customCover"));
        source.put("customCover", "file:///private/user-picture.jpg");
        assertThrows(IOException.class, () -> MixedPlaylistStore.validateBackup(new JSONArray().put(source)));
    }
    @Test public void pluginOverrideIsAccountScopedAndSurvivesFileReloadThenReset() throws Exception {
        File file = new File(temporary.getRoot(), "covers.json");
        assertTrue(PluginPlaylistCovers.set(file, "navidrome:instance", SCOPE, "same", image()));
        assertFalse(PluginPlaylistCovers.set(file, "navidrome:instance", SCOPE, "same", image()));
        JSONObject stored = read(file);
        JSONObject same = new JSONObject().put("id", "same").put("picUrl", "https://original.invalid/a");
        PluginPlaylistCovers.decorate(stored, "navidrome:instance", SCOPE, same, false);
        assertEquals(image(), same.getString("picUrl")); assertTrue(same.getBoolean("customCover"));
        JSONObject other = new JSONObject().put("id", "same").put("picUrl", "https://original.invalid/b");
        PluginPlaylistCovers.decorate(stored, "navidrome:instance", "b".repeat(64), other, false);
        assertEquals("https://original.invalid/b", other.getString("picUrl")); assertFalse(other.getBoolean("customCover"));
        assertTrue(PluginPlaylistCovers.set(file, "navidrome:instance", SCOPE, "same", ""));
        assertEquals(0, read(file).length());
    }
    @Test public void detailFallbackCarriesTrackArtworkContextWithoutReplacingPagingContext() throws Exception {
        JSONObject paging = new JSONObject().put("next", 2), artwork = new JSONObject().put("albumId", "a");
        JSONObject detail = new JSONObject().put("id", "11").put("sourceContext", paging)
                .put("picUrl", "http://localhost:41830/local-asset/default-cover?v=11")
                .put("tracks", new JSONArray().put(new JSONObject().put("id", 2).put("picUrl", "vutron://get-default-pic"))
                        .put(new JSONObject().put("id", 3).put("picUrl", "vutron://pic").put("sourceContext", artwork)));
        PluginPlaylistCovers.decorate(new JSONObject(), "bilibili", SCOPE, detail, true);
        assertEquals("vutron://pic", detail.getString("picUrl"));
        assertEquals(2, detail.getJSONObject("sourceContext").getInt("next"));
        assertEquals("a", detail.getJSONObject("coverSourceContext").getString("albumId"));
    }
    @Test public void backupValidationStripsExtraDataAndRestorePreservesEditsAndRollsBack() throws Exception {
        File file = new File(temporary.getRoot(), "covers.json");
        PluginPlaylistCovers.set(file, "bilibili", SCOPE, "11", image());
        JSONObject existing = read(file);
        String oldKey = PluginPlaylistCovers.key("bilibili", SCOPE, "11"), newKey = PluginPlaylistCovers.key("bilibili", SCOPE, "12");
        JSONObject incoming = new JSONObject(existing.toString());
        incoming.getJSONObject(oldKey).put("cookie", "must-not-export");
        incoming.put(newKey, new JSONObject(existing.getJSONObject(oldKey).toString()).put("playlistId", "12"));
        JSONObject safe = PluginPlaylistCovers.validate(incoming);
        assertFalse(safe.toString().contains("must-not-export"));
        byte[] before = Files.readAllBytes(file.toPath());
        assertThrows(IOException.class, () -> BackupRestoreTransaction.run(transaction -> {
            PluginPlaylistCovers.restore(file, safe, transaction); throw new IOException("later restore failed");
        }));
        assertArrayEquals(before, Files.readAllBytes(file.toPath()));
        JSONArray changes = BackupRestoreTransaction.run(transaction -> PluginPlaylistCovers.restore(file, safe, transaction));
        assertEquals(1, changes.length()); assertEquals("12", changes.getJSONObject(0).getString("playlistId"));
        assertEquals(SCOPE, changes.getJSONObject(0).getString("accountScope"));
        assertEquals(image(), changes.getJSONObject(0).getString("cover"));
        assertEquals(0, BackupRestoreTransaction.run(transaction -> PluginPlaylistCovers.restore(file, safe, transaction)).length());
        JSONObject merged = read(file);
        assertEquals(2, merged.length()); assertEquals(existing.getJSONObject(oldKey).toString(), merged.getJSONObject(oldKey).toString());
    }
    @Test public void playlistSearchGetsOverridesButSongSearchDoesNot() throws Exception {
        File file = new File(temporary.getRoot(), "covers.json");
        PluginPlaylistCovers.set(file, "bilibili", SCOPE, "11", image());
        JSONObject covers = read(file);
        JSONObject playlist = new JSONObject().put("id", "11").put("picUrl", "automatic");
        JSONObject response = new JSONObject().put("code", 200).put("data", new JSONArray().put(playlist));
        PluginPlaylistCovers.decorateResult(covers, "bilibili", SCOPE, "search", new JSONObject().put("tab", "playlists"), response);
        assertEquals(image(), playlist.getString("picUrl"));
        assertEquals("automatic", playlist.getString("automaticPicUrl"));
        assertEquals(SCOPE, playlist.getString("coverAccountScope"));
        JSONObject song = new JSONObject().put("id", "11").put("picUrl", "song-cover");
        JSONObject songs = new JSONObject().put("code", 200).put("data", new JSONArray().put(song));
        PluginPlaylistCovers.decorateResult(covers, "bilibili", SCOPE, "search", new JSONObject().put("tab", "tracks"), songs);
        assertEquals("song-cover", song.getString("picUrl")); assertFalse(song.has("customCover"));
    }
    @Test public void offlineOverridesUseCacheIdentityAndResetKeepsTheCachedAutomaticImage() throws Exception {
        File file = new File(temporary.getRoot(), "covers.json");
        PluginPlaylistCovers.set(file, "bilibili", SCOPE, "private-id", image());
        JSONObject same = new JSONObject().put("id", -11).put("pluginCacheKey", PluginPlaylistCache.key("bilibili", SCOPE, "private-id"))
                .put("coverLocalUri", "file:///automatic.jpg");
        JSONObject other = new JSONObject().put("id", -11).put("pluginCacheKey", PluginPlaylistCache.key("bilibili", "b".repeat(64), "private-id"))
                .put("coverLocalUri", "file:///other.jpg");
        String original = same.toString();
        PluginPlaylistCovers.decorateCached(read(file), java.util.List.of(same, other));
        assertEquals(image(), same.getString("coverLocalUri"));
        assertEquals("file:///other.jpg", other.getString("coverLocalUri"));
        assertFalse(same.has("playlistId")); assertFalse(same.toString().contains("private-id"));
        PluginPlaylistCovers.set(file, "bilibili", SCOPE, "private-id", "");
        JSONObject reset = new JSONObject(original);
        PluginPlaylistCovers.decorateCached(read(file), java.util.List.of(reset));
        assertEquals("file:///automatic.jpg", reset.getString("coverLocalUri"));
    }
}
