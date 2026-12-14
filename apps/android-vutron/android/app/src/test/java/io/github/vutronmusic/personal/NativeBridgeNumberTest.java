package io.github.vutronmusic.personal;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import org.junit.Test;
import static org.junit.Assert.*;

/** Reproduce WebView JSON decoding, including the exact Integer-to-zero bug. */
public class NativeBridgeNumberTest {
    private PluginCall call(String json) throws Exception {
        return new PluginCall(null, "VutronMusic", "test", "getPlaylists", new JSObject(json));
    }

    @Test public void publicCatalogIsReadOnlyAndRequiresAutomaticOnlineMode() {
        for (String category : new String[]{"tracks", "albums", "artists"}) {
            assertTrue(LocalOnlyMode.publicCatalog(false, true, false, category));
            assertFalse(LocalOnlyMode.publicCatalog(true, true, false, category));
            assertFalse(LocalOnlyMode.publicCatalog(false, false, false, category));
            assertFalse(LocalOnlyMode.publicCatalog(false, true, true, category));
        }
        for (String category : new String[]{"playlists", "mvs", "like", "comments", ""})
            assertFalse(LocalOnlyMode.publicCatalog(false, true, false, category));
    }

    @Test public void artistsStayAlignedAcrossCatalogAndQueue() throws Exception {
        JSObject song = new JSObject("{\"id\":123,\"ar\":[{\"id\":7,\"name\":\"One\"},{\"name\":\"\"},{\"name\":\"Two\"},{\"id\":42,\"name\":\"Three\"}]}");
        JSObject row = VutronMusicPlugin.catalogTrack(song, null, true);
        assertTrue(row.getBoolean("guestCatalog"));
        assertEquals("[7,0,42]", row.getJSONArray("artistIds").toString());
        assertEquals("[7,0,42]", VutronMusicPlugin.catalogTrack(row, null, false).getJSONArray("artistIds").toString());
    }

    @Test public void ordinaryUserIdIsNotSilentlyZeroed() throws Exception {
        PluginCall request = call("{\"userId\":123456789}");
        assertTrue(request.getData().opt("userId") instanceof Integer);
        assertEquals(Long.valueOf(0), request.getLong("userId", 0L));
        assertEquals(123456789L, VutronMusicPlugin.longArg(request, "userId", 0));
    }

    @Test public void longIdsAndJavascriptNumericNotationRemainExact() throws Exception {
        assertEquals(4294967296L, VutronMusicPlugin.longArg(call("{\"id\":4294967296}"), "id", 0));
        assertEquals(1800000L, VutronMusicPlugin.longArg(call("{\"id\":1800000.0}"), "id", 0));
        assertEquals(4294967296L, VutronMusicPlugin.longArg(call("{\"id\":\"4294967296\"}"), "id", 0));
        assertEquals(-2500L, VutronMusicPlugin.longArg(call("{\"id\":-2500}"), "id", 0));
    }

    @Test public void malformedNumbersCannotBecomeValidSettings() throws Exception {
        for (String value : new String[]{"null", "true", "1.5", "1e40", "\"abc\""}) {
            assertEquals(-1L, VutronMusicPlugin.longArg(call("{\"id\":" + value + "}"), "id", -1));
        }
        assertEquals(-1L, VutronMusicPlugin.longArg(call("{}"), "id", -1));
    }
    @Test public void sourceIdsUseTheSameExactIntegerParsingForLookupAndSave() throws Exception {
        assertEquals(12345678L, VutronMusicPlugin.sourceTrackId(call("{\"trackId\":12345678}")));
        assertEquals(3400000000L, VutronMusicPlugin.sourceTrackId(call("{\"trackId\":3400000000}")));
        assertEquals(123L, VutronMusicPlugin.sourceTrackId(call("{\"trackId\":\"123\"}")));
        for (String value : new String[]{"0","-2","null","1.25","9007199254740992","\"123abc\"","true"}) {
            try {
                VutronMusicPlugin.sourceTrackId(call("{\"trackId\":" + value + "}"));
                org.junit.Assert.fail(value);
            } catch (IllegalArgumentException expected) { }
        }
    }
}
