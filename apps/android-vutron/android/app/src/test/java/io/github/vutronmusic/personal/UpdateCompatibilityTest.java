package io.github.vutronmusic.personal;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import static org.junit.Assert.*;

public class UpdateCompatibilityTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    private File apk(String manifest) throws Exception {
        File file = temporary.newFile();
        try (ZipOutputStream zip = new ZipOutputStream(new FileOutputStream(file))) {
            if (manifest != null) {
                zip.putNextEntry(new ZipEntry("assets/release-compatibility.json"));
                zip.write(manifest.getBytes(StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        }
        return file;
    }

    @Test public void onlyExplicitlySupportedDataSchemasAllowInPlaceCompatibility() throws Exception {
        File file = apk(new JSONObject().put("format", 1).put("edition", "mobile")
                .put("minReadableSchema", 2).put("maxReadableSchema", 3).toString());
        assertFalse(UpdateCompatibility.canReadData(file, 1));
        assertTrue(UpdateCompatibility.canReadData(file, 2));
        assertTrue(UpdateCompatibility.canReadData(file, 3));
        assertFalse(UpdateCompatibility.canReadData(file, 4));
    }

    @Test public void missingLegacyPersonalAndOversizedDeclarationsRequireReinstallAssessment() throws Exception {
        assertFalse(UpdateCompatibility.canReadData(apk(null), 1));
        assertFalse(UpdateCompatibility.canReadData(apk("{}"), 1));
        assertFalse(UpdateCompatibility.canReadData(apk(" ".repeat(4097)), 1));
        assertFalse(UpdateCompatibility.canReadData(apk(new JSONObject().put("format", 1).put("edition", "personal")
                .put("minReadableSchema", 1).put("maxReadableSchema", 1).toString()), 1));
    }
}
