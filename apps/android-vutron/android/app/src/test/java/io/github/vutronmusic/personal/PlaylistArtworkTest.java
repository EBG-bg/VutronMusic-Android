package io.github.vutronmusic.personal;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.*;

public class PlaylistArtworkTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();
    private static final String UNIQUE = "http://p1.music.126.net/unique.jpg";
    private static final String SHARED = "http://p1.music.126.net/shared.jpg";
    private static final long MIB = 1024L * 1024;

    @Test public void cachedCoversRemainUntilTheirPlaylistIsExplicitlyRemoved() throws Exception {
        File root = temporary.newFolder();
        File full = image(root, ArtworkSource.requestUrl(UNIQUE), 2 * MIB, 1000);
        File shared = image(root, ArtworkSource.requestUrl(SHARED), 29 * MIB, 2000);
        File small = image(root, ArtworkCache.thumbnailKey(UNIQUE, 192), MIB / 2, 3000);
        File sized = image(root, ArtworkSource.requestUrl(UNIQUE, 96), MIB / 4, 4000);
        File legacy = image(root, UNIQUE, MIB / 4, 5000);
        File other = image(root, "https://unrelated.test/other", 2 * MIB, 6000);
        File partial = new File(small + ".part");
        assertTrue(partial.createNewFile());
        File audio = new File(root, "recording.audio");
        assertTrue(audio.createNewFile());
        assertTrue(full.exists() && shared.exists() && small.exists() && sized.exists() && legacy.exists());
        assertEquals(34 * MIB, bytes(root));
        PlaylistArtwork candidates = new PlaylistArtwork();
        candidates.collect(UNIQUE);
        candidates.collect(SHARED);
        candidates.collect(UNIQUE);
        candidates.retain(ArtworkSource.requestUrl(SHARED, 320));
        Set<String> ids = candidates.fingerprints();
        assertTrue(ArtworkCache.removeFiles(root, ids));
        assertEquals(31 * MIB, bytes(root));
        assertFalse(full.exists() || small.exists() || sized.exists() || legacy.exists());
        assertTrue(shared.exists() && other.exists() && audio.exists() && partial.exists());
        assertFalse(ArtworkCache.removeFiles(root, ids));
        assertEquals(31 * MIB, bytes(root));
    }

    @Test public void mixedAndAudioReferencesProtectTheirOwnArtworkOnly() throws Exception {
        PlaylistArtwork candidates = new PlaylistArtwork();
        candidates.collect(UNIQUE);
        candidates.collect(SHARED);
        candidates.retainTrack(null, new JSONObject().put("al", new JSONObject().put("picUrl", SHARED)));
        assertFalse(candidates.fingerprints().contains(ArtworkCache.ownedFingerprint(ArtworkSource.requestUrl(SHARED))));
        String local = ArtworkCache.ownedFingerprint(ArtworkSource.requestUrl(UNIQUE));
        assertTrue(candidates.fingerprints().contains(local));
        candidates.retainTrack(null, new JSONObject().put("picLocalUri", "file:///cache/" + local + ".img"));
        assertFalse(candidates.fingerprints().contains(local));
        candidates.retainTrack(null, new JSONObject().put("album", new JSONObject().put("picUrl", UNIQUE)));
        assertTrue(candidates.empty());
    }

    @Test public void pluginReferencesIgnoreManualCoversAndInvalidFingerprints() throws Exception {
        PlaylistArtwork candidates = new PlaylistArtwork();
        JSONObject shared = new JSONObject().put("coverFingerprint", "a".repeat(64));
        candidates.pluginImage(shared, true);
        candidates.pluginImage(new JSONObject().put("coverFingerprint", "b".repeat(64)), true);
        candidates.pluginImage(new JSONObject().put("coverFingerprint", "../bad"), true);
        candidates.collect("data:image/png;base64,custom");
        candidates.collect("file:///local/cover.jpg");
        candidates.pluginImage(shared, false);
        assertEquals(Set.of("b".repeat(64)), candidates.fingerprints());
    }

    @Test public void removalSupersedesOnlyTheOverlappingSaveAndNextTaskCanRestore() throws Exception {
        CountDownLatch started = new CountDownLatch(1), proceed = new CountDownLatch(1), first = new CountDownLatch(1), last = new CountDownLatch(1);
        AtomicReference<Throwable> failure = new AtomicReference<>();
        LibraryTaskRunner tasks = new LibraryTaskRunner(state -> {
            if (!state.optBoolean("running")) { if (first.getCount() != 0) first.countDown(); else last.countDown(); }
        });
        try {
            tasks.execute("cachePlaylists", null, () -> {
                try {
                    started.countDown();
                    assertTrue(proceed.await(5, TimeUnit.SECONDS));
                    assertThrows(IOException.class, () -> LibraryTaskRunner.requirePlaylist("7:42"));
                    LibraryTaskRunner.requirePlaylist("7:43");
                    LibraryTaskRunner.requirePlaylist("8:42");
                } catch (Throwable problem) { failure.set(problem); }
            });
            assertTrue(started.await(5, TimeUnit.SECONDS));
            tasks.playlistRemoved("7:42");
            proceed.countDown();
            assertTrue(first.await(5, TimeUnit.SECONDS));
            tasks.execute("cachePlaylists", null, () -> {
                try { LibraryTaskRunner.requirePlaylist("7:42"); }
                catch (Throwable problem) { failure.set(problem); }
            });
            assertTrue(last.await(5, TimeUnit.SECONDS));
            assertNull(failure.get());
        } finally { proceed.countDown(); tasks.close(); }
    }

    private static File image(File directory, String key, long length, long time) throws Exception {
        File file = new File(directory, ArtworkCache.ownedFingerprint(key) + ".img");
        try (RandomAccessFile output = new RandomAccessFile(file, "rw")) { output.setLength(length); }
        assertTrue(file.setLastModified(time));
        return file;
    }

    private static long bytes(File directory) {
        long bytes = 0;
        for (File file : directory.listFiles()) if (file.getName().endsWith(".img")) bytes += file.length();
        return bytes;
    }
}
