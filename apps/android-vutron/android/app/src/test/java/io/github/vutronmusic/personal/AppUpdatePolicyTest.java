package io.github.vutronmusic.personal;

import org.junit.Test;
import java.io.File;
import java.nio.file.Files;
import java.security.MessageDigest;
import static org.junit.Assert.*;

public class AppUpdatePolicyTest {
    @Test public void onlyPublicEditionMayDownloadOrInstallPublicUpdates() {
        assertTrue(AppUpdateManager.allowsInstall("mobile"));
        assertFalse(AppUpdateManager.allowsInstall("personal"));
        assertFalse(AppUpdateManager.allowsInstall(""));
        assertFalse(AppUpdateManager.allowsInstall(null));
    }
    @Test public void localModeAllowsOnlyExplicitManualChecks() {
        assertFalse(AppUpdateManager.allowsCheck(false, true));
        assertTrue(AppUpdateManager.allowsCheck(true, true));
        assertTrue(AppUpdateManager.allowsCheck(false, false));
        assertTrue(AppUpdateManager.allowsCheck(true, false));
    }
    @Test public void defaultAndDisabledNeverAutomaticallyCheck() {
        assertFalse(AppUpdateManager.shouldCheck(false, false, 0, 100, false));
        assertFalse(AppUpdateManager.shouldCheck(false, false, 1, Long.MAX_VALUE, false));
        assertTrue(AppUpdateManager.shouldCheck(true, false, 99, 100, false));
    }
    @Test public void automaticChecksRespectIntervalAndBusyState() {
        long interval = AppUpdateManager.AUTO_INTERVAL_MS;
        assertTrue(AppUpdateManager.shouldCheck(false, true, 0, 100, false));
        assertFalse(AppUpdateManager.shouldCheck(false, true, 100, 100 + interval - 1, false));
        assertTrue(AppUpdateManager.shouldCheck(false, true, 100, 100 + interval, false));
        assertFalse(AppUpdateManager.shouldCheck(true, true, 0, 100, true));
        assertTrue(AppUpdateManager.shouldCheck(false, true, 200, 100, false));
    }
    @Test public void rateLimitUsesServerClockAndDistinguishesAccessDenied() {
        assertEquals(0, AppUpdateManager.rateLimitRetryAt(403, "54", 200, 0, 100000, 400000));
        assertEquals(0, AppUpdateManager.rateLimitRetryAt(200, "0", 200, 0, 100000, 400000));
        assertEquals(500000, AppUpdateManager.rateLimitRetryAt(403, "0", 200, 0, 100000, 400000));
        assertEquals(520000, AppUpdateManager.rateLimitRetryAt(429, "0", 200, 120, 100000, 400000));
        assertEquals(460000, AppUpdateManager.rateLimitRetryAt(429, null, 0, 0, 0, 400000));
    }
    @Test public void releasePageHintIsStableAndRepositoryBound() {
        String path = "https://github.com/" + GithubReleaseUpdate.REPOSITORY + "/releases/tag/mobile-v";
        assertEquals("1.5.0", GithubReleaseUpdate.stableVersionFromLocation(path + "1.5.0"));
        for (String other : new String[]{null, path + "1.5.0-preview.1", path + "1.5.0?a", path + "bad",
                path.replace("github.com", "example.org") + "1.5.0", path.replace("EBG-bg", "other") + "1.5.0"})
            assertEquals("", GithubReleaseUpdate.stableVersionFromLocation(other));
    }
    @Test public void signerSetsMustMatchAndCannotBeEmpty() {
        assertTrue(AppUpdateManager.sameSignerDigests(new String[]{"a", "b"}, new String[]{"b", "a"}));
        assertFalse(AppUpdateManager.sameSignerDigests(new String[]{"a"}, new String[]{"b"}));
        assertFalse(AppUpdateManager.sameSignerDigests(new String[0], new String[0]));
        assertFalse(AppUpdateManager.sameSignerDigests(new String[]{""}, new String[]{""}));
        assertFalse(AppUpdateManager.sameSignerDigests(new String[]{"a"}, null));
    }
    @Test public void downloadedBytesMustMatchBothSizeAndSha256() throws Exception {
        File file = File.createTempFile("mobile-update-test", ".apk");
        try {
            byte[] bytes = new byte[]{0, 1, 2, 3};
            Files.write(file.toPath(), bytes);
            StringBuilder sha = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(bytes)) sha.append(String.format("%02x", b & 255));
            AppUpdateManager.verifyDownloadedFile(file, sha.toString(), bytes.length);
            assertThrows(java.io.IOException.class, () -> AppUpdateManager.verifyDownloadedFile(file, sha.toString(), 5));
            assertThrows(java.io.IOException.class, () -> AppUpdateManager.verifyDownloadedFile(file, "0".repeat(64), 4));
            assertThrows(java.io.IOException.class, () -> AppUpdateManager.verifyDownloadedFile(file, "bad", 4));
            Files.write(file.toPath(), new byte[]{0, 1, 2, 4});
            assertThrows(java.io.IOException.class, () -> AppUpdateManager.verifyDownloadedFile(file, sha.toString(), 4));
        } finally { Files.deleteIfExists(file.toPath()); }
    }
}
