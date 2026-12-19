package io.github.vutronmusic.personal;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileFilter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashSet;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.junit.Assert.*;

public class LocalPlaylistStoreTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    private byte[] archive(String manifest, String audioPath) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
            if (manifest != null) {
                zip.putNextEntry(new ZipEntry("manifest.json"));
                zip.write(manifest.getBytes(StandardCharsets.UTF_8));
                zip.closeEntry();
            }
            zip.putNextEntry(new ZipEntry(audioPath));
            zip.write(new byte[]{1, 2, 3});
            zip.closeEntry();
        }
        return bytes.toByteArray();
    }

    @Test public void importsTheExistingDesktopFormatAndRetainsStableTrackIdentity() throws Exception {
        File root = temporary.newFolder("bundles");
        JSONObject original = new JSONObject().put("format", 1).put("generator", "vutron-desktop-export").put("name", "桌面歌单")
                .put("tracks", new JSONArray().put(new JSONObject().put("id", -12)
                        .put("name", "歌曲").put("artist", "歌手").put("album", "专辑")
                        .put("duration", 180000).put("fileName", "audio/song.flac")));
        JSONObject imported = LocalPlaylistStore.importArchive(root,
                new ByteArrayInputStream(archive(original.toString(), "audio/song.flac")));
        assertEquals("桌面歌单", imported.getString("name"));
        assertTrue(imported.getString("id").startsWith("bundle:"));
        assertEquals(1, imported.getInt("trackCount"));
        JSONObject row = imported.getJSONArray("localTracks").getJSONObject(0);
        assertEquals("专辑", row.getJSONObject("al").getString("name"));
        assertEquals(180000, row.getLong("dt"));
        assertTrue(new File(new java.net.URI(row.getString("localUri"))).isFile());
        assertTrue(row.getString("localUri").startsWith("file:///"));
        assertFalse(row.has("neteaseId"));
        JSONObject reloaded = LocalPlaylistStore.list(root).getJSONObject(0);
        assertEquals(imported.getString("id"), reloaded.getString("id"));
        assertEquals(row.getLong("id"), reloaded.getJSONArray("localTracks").getJSONObject(0).getLong("id"));
        assertEquals(row.getLong("id"), LocalPlaylistStore.tracks(root, imported.getString("id")).getJSONObject(0).getLong("id"));
        assertEquals(1, LocalPlaylistStore.tracks(root).length());
    }

    @Test public void readsOnlyTheExactVisibleBundleIncludingLegacyNames() throws Exception {
        File root = temporary.newFolder("legacy");
        File visible = temporary.newFolder("legacy", "旧歌单 1");
        File hidden = temporary.newFolder("legacy", ".importing-1");
        File broken = temporary.newFolder("legacy", "broken");
        JSONObject manifest = new JSONObject().put("tracks", new JSONArray().put(
                new JSONObject().put("onlineOnly", true).put("neteaseId", 42)));
        LibraryFiles.writeJson(new File(visible, "manifest.json"), manifest);
        LibraryFiles.writeJson(new File(hidden, "manifest.json"), manifest);
        Files.write(new File(broken, "manifest.json").toPath(), "invalid".getBytes(StandardCharsets.UTF_8));
        File noListing = new File(root.getPath()) {
            @Override public File[] listFiles(FileFilter filter) { throw new AssertionError("Read an unrelated bundle"); }
        };
        JSONArray tracks = LocalPlaylistStore.tracks(noListing, "bundle:旧歌单 1");
        assertEquals(1, tracks.length());
        assertEquals(42, tracks.getJSONObject(0).getLong("id"));
        assertEquals("bundle:旧歌单 1", tracks.getJSONObject(0).getString("localPlaylistId"));
        for (String id : new String[]{null, "旧歌单 1", "restored:旧歌单 1", "bundle:", "bundle:missing",
                "bundle:broken", "bundle:.importing-1", "bundle:../legacy/旧歌单 1", "bundle:旧歌单 1/",
                "bundle:旧歌单 1\\..\\旧歌单 1", "bundle:旧歌单 1\0"}) {
            assertNull(id, LocalPlaylistStore.tracks(noListing, id));
        }
        assertEquals(1, LocalPlaylistStore.summaries(root).length());
        assertTrue(new File(broken, "manifest.json").isFile());
    }

    @Test public void summaryCountsTheSamePlayableEntriesAsDetailsAndRetainsEmptyBundles() throws Exception {
        File root = temporary.newFolder("summaries");
        File music = temporary.newFolder("summaries", "b");
        File empty = temporary.newFolder("summaries", "a");
        File audio = new File(music, "song.mp3");
        Files.write(audio.toPath(), new byte[]{1});
        Files.write(new File(root, "outside.mp3").toPath(), new byte[]{2});
        JSONArray rows = new JSONArray().put(JSONObject.NULL).put("invalid")
                .put(new JSONObject().put("fileName", "song.mp3"))
                .put(new JSONObject().put("file", "song.mp3"))
                .put(new JSONObject().put("fileName", "../outside.mp3"))
                .put(new JSONObject().put("fileName", "missing.mp3").put("onlineOnly", true).put("neteaseId", 6))
                .put(new JSONObject().put("onlineOnly", true).put("neteaseId", 0))
                .put(new JSONObject().put("onlineOnly", true).put("neteaseId", 7));
        LibraryFiles.writeJson(new File(music, "manifest.json"), new JSONObject()
                .put("name", "Original").put("description", "Imported").put("createTime", 123L)
                .put("tracks", rows).put("trackCount", 100).put("localTracks", rows));
        LibraryFiles.writeJson(new File(empty, "manifest.json"), new JSONObject().put("tracks", new JSONArray()));
        JSONArray summaries = LocalPlaylistStore.summaries(root);
        assertEquals(2, summaries.length());
        JSONObject first = summaries.getJSONObject(0), second = summaries.getJSONObject(1);
        assertEquals("bundle:a", first.getString("id"));
        assertEquals("桌面本地歌单", first.getString("name"));
        assertEquals("", first.getString("description"));
        assertEquals(0, first.getLong("createTime"));
        assertEquals(0, first.getInt("trackCount"));
        assertEquals(0, LocalPlaylistStore.tracks(root, "bundle:a").length());
        Set<String> fields = new HashSet<>();
        second.keys().forEachRemaining(fields::add);
        assertEquals(Set.of("id", "name", "description", "createTime", "trackCount", "isLocalBundle"), fields);
        assertEquals("bundle:b", second.getString("id"));
        assertEquals("Original", second.getString("name"));
        assertEquals("Imported", second.getString("description"));
        assertEquals(123L, second.getLong("createTime"));
        assertTrue(second.getBoolean("isLocalBundle"));
        assertEquals(3, second.getInt("trackCount"));
        assertEquals(3, LocalPlaylistStore.tracks(root, "bundle:b").length());
        Files.delete(audio.toPath());
        assertEquals(1, LocalPlaylistStore.summaries(root).getJSONObject(1).getInt("trackCount"));
        assertEquals(1, LocalPlaylistStore.tracks(root, "bundle:b").length());
    }

    @Test public void acceptsOriginalFileAliasAndExplicitRemoteIdentity() throws Exception {
        File root = temporary.newFolder("alias");
        String manifest = "{\"format\":1,\"generator\":\"vutron-desktop-export\",\"name\":\"旧格式\",\"tracks\":[{\"file\":\"song.mp3\",\"neteaseId\":123}]}";
        JSONObject imported = LocalPlaylistStore.importArchive(root, new ByteArrayInputStream(archive(manifest, "song.mp3")));
        assertEquals(123, imported.getJSONArray("localTracks").getJSONObject(0).getLong("neteaseId"));
    }

    @Test public void rejectsTraversalAndRemovesOnlyTheFailedNewImport() throws Exception {
        File root = temporary.newFolder("traversal");
        File keep = new File(root, "keep-user-files");
        assertTrue(keep.mkdir());
        for (String name : new String[]{"../escape.mp3", "audio/../../escape.mp3", "C:/escape.mp3", "\\escape.mp3"}) {
            try {
                LocalPlaylistStore.importArchive(root, new ByteArrayInputStream(archive("{}", name)));
                fail("Accepted unsafe path: " + name);
            } catch (java.io.IOException expected) {
                assertEquals(1, root.list().length);
                assertTrue(keep.isDirectory());
            }
        }
    }

    @Test public void rejectsArchivesWithoutAPlayableManifest() throws Exception {
        File root = temporary.newFolder("invalid");
        for (String manifest : new String[]{null, "{}", "{\"tracks\":[{\"fileName\":\"missing.mp3\"}]}"}) {
            try {
                LocalPlaylistStore.importArchive(root, new ByteArrayInputStream(archive(manifest, "song.mp3")));
                fail("Accepted unusable manifest");
            } catch (java.io.IOException expected) { assertEquals(0, root.list().length); }
        }
    }
    @Test public void undoRestoresOnlyTheRemovedManifestEntryWithoutDeletingAudioOrOverwritingNewEntries() throws Exception {
        File root = temporary.newFolder("undo");
        String manifest = "{\"format\":1,\"generator\":\"vutron-desktop-export\",\"name\":\"Local\",\"tracks\":[{\"fileName\":\"song.mp3\",\"name\":\"Original title\"}]}";
        JSONObject imported = LocalPlaylistStore.importArchive(root, new ByteArrayInputStream(archive(manifest, "song.mp3")));
        String id = imported.getString("id"); File directory = LocalPlaylistStore.directory(root, id), metadata = new File(directory, "manifest.json");
        JSONObject local = imported.getJSONArray("localTracks").getJSONObject(0); File audio = new File(new java.net.URI(local.getString("localUri")));
        JSONArray inverse = LocalRemovalRows.capture(imported.getJSONArray("tracks"), row -> true, LocalPlaylistStore::removalIdentity);
        LocalPlaylistStore.removeTracks(root, id, java.util.List.of(local)); assertTrue(audio.isFile());
        JSONObject later = LocalPlaylistStore.load(directory); later.put("name", "Later playlist name").put("tracks", new JSONArray().put(new JSONObject().put("onlineOnly", true).put("neteaseId", 99).put("name", "Later song")));
        later.remove("localTracks"); LibraryFiles.writeJson(metadata, later);
        LocalPlaylistStore.restoreRemoved(root, id, inverse);
        JSONObject restored = LocalPlaylistStore.load(directory); assertEquals("Later playlist name", restored.getString("name")); assertEquals(2, restored.getJSONArray("tracks").length()); assertTrue(audio.isFile());
        assertTrue(metadata.setLastModified(1234000)); LocalPlaylistStore.restoreRemoved(root, id, inverse); assertEquals(1234000, metadata.lastModified());
    }
}
