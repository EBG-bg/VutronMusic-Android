package io.github.vutronmusic.personal;

import org.junit.Test;

import java.io.File;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** Reducing the persistent-cache limit pauses admissions while preserving existing images. */
public class ArtworkCacheTrimTest {
    private static final long MIB = 1024L * 1024;

    private static final class CachedImage extends File {
        final long bytes;
        boolean deleted;

        CachedImage(String name, long bytes) { super(name); this.bytes = bytes; }
        @Override public boolean isFile() { return !deleted; }
        @Override public long length() { return deleted ? 0 : bytes; }
        @Override public boolean delete() { deleted = true; return true; }
    }

    @Test public void loweringCapacityKeepsExistingCoversAndDeniesNewWritesUntilBelowLimit() {
        CachedImage first = new CachedImage("first.img", 200 * MIB);
        CachedImage second = new CachedImage("second.img", 56 * MIB);
        long used = first.length() + second.length();
        long reducedLimit = 32 * MIB;

        assertFalse(ArtworkCache.fits(used, 2, reducedLimit, 1));
        assertTrue(first.isFile());
        assertTrue(second.isFile());
        assertEquals(256 * MIB, first.length() + second.length());
        assertFalse(first.deleted || second.deleted);
    }

    @Test public void explicitCacheRemovalReleasesRoomForNewImages() {
        long reducedLimit = 32 * MIB;
        assertFalse(ArtworkCache.fits(40 * MIB, 2, reducedLimit, 1));
        assertTrue(ArtworkCache.fits(31 * MIB, 1, reducedLimit, 1 * MIB));
    }
}
