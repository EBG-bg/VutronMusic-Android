package io.github.vutronmusic.personal;

import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class LocalAudioChoiceTest {
    @Test public void cueSegmentsSurviveIndexMergeAndBackupWithoutDuplicateSelections() throws Exception {
        JSONObject one = new JSONObject().put("localUri", "content://test/disc")
                .put("cueTrackNo", 1).put("cueOffsetMs", 0).put("localFolderId", "folder");
        JSONObject two = new JSONObject(one.toString()).put("cueTrackNo", 2).put("cueOffsetMs", 30000);
        two.remove("localFolderId");
        org.json.JSONArray folder = new org.json.JSONArray().put(one);
        org.json.JSONArray selected = new org.json.JSONArray().put(one).put(two).put(two);
        org.json.JSONArray rows = LocalTrackStore.combinedIndex(folder, selected);
        assertEquals(2, rows.length());
        assertEquals(2, rows.getJSONObject(1).getInt("cueTrackNo"));
        assertEquals(1, folder.length());
        assertEquals(rows.toString(), LibraryBackup.aggregateBackupRows(folder, selected, true).toString());
        assertNotEquals(LocalAudioChoice.nativeKey(one, 7), LocalAudioChoice.nativeKey(two, 7));
    }

    @Test public void localSelectionReopensUsingTheOriginalFileIdentity() throws Exception {
        JSONObject original = new JSONObject().put("id", 7).put("localUri","content://test/one");
        JSONObject other = new JSONObject().put("id", 8).put("localUri","content://test/two");
        JSONObject selected = LocalAudioChoice.attach(original, other);
        assertEquals(LocalAudioChoice.nativeKey(original, 10), LocalAudioChoice.nativeKey(selected, 10));
        assertNotEquals(LocalAudioChoice.nativeKey(other, 10), LocalAudioChoice.nativeKey(selected, 10));
        assertEquals("content://test/two", selected.getString("localUri"));
    }
    @Test public void linkedFileAndMatchedOnlineSongKeepSeparateBindings() throws Exception {
        JSONObject file = new JSONObject().put("id", 777).put("neteaseId", 88).put("localUri", "content://test/linked");
        JSONObject online = new JSONObject().put("id", 88);
        JSONObject matched = new JSONObject(online.toString()).put("neteaseId", 88).put("localUri", "content://test/linked")
                .put("matchedLocalAudio", true);
        assertNotEquals(LocalAudioChoice.nativeKey(file, 1), LocalAudioChoice.nativeKey(online, 1));
        assertEquals(LocalAudioChoice.nativeKey(matched, 1), LocalAudioChoice.nativeKey(online, 1));
        assertEquals(LocalAudioChoice.nativeKey(file, 1), LocalAudioChoice.nativeKey(file, 2));
        assertEquals(LocalAudioChoice.nativeKey(online, 1), LocalAudioChoice.nativeKey(new JSONObject().put("id", 88).put("source", "cache").put("localUri", "file:///cache"), 1));
        assertThrows(java.io.IOException.class, () -> LocalAudioChoice.nativeKey(new JSONObject().put("id", 88.5), 1));
    }

    @Test public void restoringAutomaticResolutionDiscardsTheManualUriAndRestoresCueMetadata() throws Exception {
        JSONObject original = new JSONObject().put("id", 1).put("localUri", "content://test/disc")
                .put("duration", 45000).put("cueTrackNo", 2).put("cueOffsetMs", 20000).put("cueDurationMs", 45000);
        JSONObject file = new JSONObject().put("localUri", "content://test/other").put("duration", 99000);
        JSONObject chosen = LocalAudioChoice.attach(original, file);
        assertFalse(chosen.has("cueTrackNo"));
        JSONObject restored = LocalAudioChoice.restore(null, new JSONObject(chosen.toString()));
        assertEquals(LocalAudioChoice.nativeKey(original, 1), LocalAudioChoice.nativeKey(restored, 1));
        assertEquals(45000, restored.getInt("duration"));
        assertEquals(2, restored.getInt("cueTrackNo"));
        assertFalse(restored.has("audioBeforeChoice"));
        JSONObject online = new JSONObject().put("id", 78).put("duration", 35000);
        restored = LocalAudioChoice.restore(null, LocalAudioChoice.attach(online, original));
        assertEquals(35000, restored.getInt("duration"));
        assertFalse(restored.has("localUri"));
        assertFalse(restored.has("cueOffsetMs"));
        assertFalse(restored.has("manualLocalAudio"));
    }

    @Test public void choicePreservesRemoteIdentityAndOnlyUsesSelectedSegment() throws Exception {
        JSONObject song = new JSONObject().put("id", 77).put("name", "online").put("duration", 10000);
        JSONObject file = new JSONObject().put("localUri","content://sample/album").put("cueTrackNo",2)
                .put("cueOffsetMs",20000).put("cueDurationMs",180000);
        assertNotEquals(LocalAudioChoice.nativeKey(song,1), LocalAudioChoice.nativeKey(song,2));
        String key = LocalLibraryIds.key(file);
        JSONObject chosen = LocalAudioChoice.attach(song, file);
        assertEquals(77, chosen.getLong("id"));
        assertEquals(180000, chosen.getLong("duration"));
        assertEquals(2, chosen.getInt("cueTrackNo"));
        assertFalse(song.has("localUri"));
        assertEquals(LocalAudioChoice.nativeKey(song,1), LocalAudioChoice.nativeKey(chosen,1));
        file.put("cueTrackNo",3);
        assertNotEquals(key, LocalLibraryIds.key(file));
        JSONObject plugin = song.put("pluginId","test").put("pluginTrackId","item");
        assertEquals("item",LocalAudioChoice.attach(plugin, file).getString("pluginTrackId"));
        assertFalse(LocalAudioChoice.attach(plugin, file).has("neteaseId"));
    }
}
