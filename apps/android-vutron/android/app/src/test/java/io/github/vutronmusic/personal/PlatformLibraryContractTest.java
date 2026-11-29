package io.github.vutronmusic.personal;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class PlatformLibraryContractTest {
    private JSONObject playlist(JSONObject... tracks) throws Exception {
        JSONArray entries = new JSONArray();
        for (int i = 0; i < tracks.length; i++) entries.put(new JSONObject()
                .put("id", String.format("00000000-0000-0000-0000-%012d", i + 1)).put("track", tracks[i]));
        return new JSONObject().put("id", "mixed:00000000-0000-0000-0000-000000000001")
                .put("name", "Mixed library").put("entries", entries);
    }

    @Test public void radioPlaybackAndBackupUseMainSongIdentityRatherThanProgramId() throws Exception {
        JSONObject program = NeteaseRadioLibrary.program(null, new JSONObject().put("id", 42).put("name", "Episode")
                .put("duration", 120000).put("mainSong", new JSONObject().put("id", 99))
                .put("radio", new JSONObject().put("id", 7).put("name", "Radio")));
        assertTrue(program.getBoolean("canAttemptPlayback"));
        JSONObject track = program.getJSONObject("track");
        assertEquals(99, track.getLong("id"));
        assertEquals(42, track.getLong("radioProgramId"));
        assertEquals(7, track.getLong("radioId"));
        JSONObject restored = MixedPlaylistStore.validateBackup(new JSONArray().put(playlist(track)))
                .getJSONObject(0).getJSONArray("entries").getJSONObject(0);
        assertEquals("netease:99", restored.getString("identity"));
        assertTrue(NeteaseRadioLibrary.isProgram(restored.getJSONObject("track")));
        assertEquals(42, restored.getJSONObject("track").getLong("radioProgramId"));
    }

    @Test public void anUnavailableProgramNeverInventsAnAudioId() throws Exception {
        JSONObject row = NeteaseRadioLibrary.program(null, new JSONObject().put("id", 42).put("name", "Unavailable"));
        assertFalse(row.getBoolean("canAttemptPlayback"));
        assertFalse(row.has("track"));
        assertEquals("RADIO_AUDIO_UNAVAILABLE", row.getString("reason"));
    }

    @Test public void mixedBackupKeepsProviderIdentityAndOmitsOpaqueCredentials() throws Exception {
        String scope = "a".repeat(64), video = "BV1234567890:p2";
        JSONObject plugin = new JSONObject().put("id", PluginTrackAdapter.id("bilibili", scope + "\0" + video))
                .put("pluginId", "bilibili").put("pluginAccountScope", scope).put("pluginTrackId", video)
                .put("name", "Same title").put("mixedSourceKind", "plugin")
                .put("pluginSourceContext", new JSONObject().put("cookie", "secret"));
        JSONObject cloud = new JSONObject().put("id", 99).put("name", "Same title").put("mixedSourceKind", "netease");
        JSONArray entries = MixedPlaylistStore.validateBackup(new JSONArray().put(playlist(plugin, cloud)))
                .getJSONObject(0).getJSONArray("entries");
        assertEquals(2, entries.length());
        assertNotEquals(entries.getJSONObject(0).getString("identity"), entries.getJSONObject(1).getString("identity"));
        JSONObject restored = entries.getJSONObject(0).getJSONObject("track");
        assertEquals(scope, restored.getString("pluginAccountScope"));
        assertEquals(video, restored.getString("pluginTrackId"));
        assertTrue(restored.getBoolean("mixedNeedsSourceContext"));
        assertFalse(entries.toString().contains("secret"));
    }

    @Test public void duplicatePlaylistAndEntryIdentifiersAreRejectedBeforeRestore() throws Exception {
        JSONObject row = playlist(new JSONObject().put("id", 99).put("name", "Song"));
        assertThrows(MixedPlaylistStore.Failure.class, () -> MixedPlaylistStore.validateBackup(new JSONArray().put(row).put(row)));
        row.getJSONArray("entries").put(row.getJSONArray("entries").getJSONObject(0));
        assertThrows(MixedPlaylistStore.Failure.class, () -> MixedPlaylistStore.validateBackup(new JSONArray().put(row)));
    }
}
