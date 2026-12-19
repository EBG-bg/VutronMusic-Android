package io.github.vutronmusic.personal;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.*;

public class EntityDetailTest {
    @Test public void playerArtistUsesTheSquarePortraitFromTheSameRequestAsTheSongs() throws Exception {
        List<String> requests = new ArrayList<>();
        JSONObject artist = new JSONObject().put("id", 42).put("picUrl", "https://example.test/banner")
                .put("img1v1Url", "https://example.test/square");
        JSONObject data = new JSONObject().put("artist", artist)
                .put("hotSongs", new JSONArray().put(new JSONObject().put("id", 17)).put(new JSONObject()));
        NeteaseApi api = new NeteaseApi("", () -> true, (path, body, weapi) -> {
            requests.add(path);
            assertTrue(weapi);
            return data;
        });
        NeteaseApi.EntityDetail result = api.entityDetail("artists", 42);
        assertEquals(List.of("/api/v1/artist/42"), requests);
        assertEquals(1, result.tracks().size());
        assertEquals(17, result.tracks().get(0).optLong("id"));
        assertEquals("https://example.test/square", result.picUrl());
    }

    @Test public void missingMalformedAndUnrelatedImagesDoNotBreakTracks() throws Exception {
        JSONObject artist = new JSONObject().put("img1v1Url", JSONObject.NULL).put("avatar", "file:///invalid")
                .put("avatarUrl", "https://u@example.test/private").put("picUrl", "null").put("cover", "https://example.test/cover");
        JSONObject data = new JSONObject().put("artist", artist).put("hotSongs", new JSONArray());
        NeteaseApi api = new NeteaseApi("", () -> true, (path, body, weapi) -> data);
        assertEquals("https://example.test/cover", api.entityDetail("artists", 42).picUrl());
        artist.put("avatar", "https://example.test/avatar");
        assertEquals("https://example.test/avatar", api.entityDetail("artists", 42).picUrl());
        artist.put("id", 43);
        assertEquals("", api.entityDetail("artists", 42).picUrl());
        data.remove("artist");
        assertEquals("", api.entityDetail("artists", 42).picUrl());
        assertThrows(IOException.class, () -> api.entityDetail("albums", 42));
        data.put("songs", new JSONArray().put(new JSONObject().put("id", 55))).put("artist", artist);
        assertEquals("", api.entityDetail("albums", 43).picUrl());
        assertEquals(55, api.entityTracks("albums", 43).get(0).optLong("id"));
    }
}
