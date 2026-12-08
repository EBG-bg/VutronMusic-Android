package io.github.vutronmusic.personal;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class LiveLyricChipTest {
    private static final String LINE = "春风又绿江南岸";
    private static final String LONG_LINE = "一二三四五六七八九十";

    @Test public void aLineThatFitsKeepsItsWholeText() {
        assertEquals("雨失落在窗外", LiveLyricChip.window(" 雨失落在窗外 ", 0));
        assertEquals("雨失落在窗外", LiveLyricChip.window("雨失落在窗外", 4));
        assertEquals("ab", LiveLyricChip.window("ab", 0));
    }

    @Test public void aLongLineScrollsWithTheSungCharacter() {
        assertEquals("春风又绿江南", LiveLyricChip.window(LINE, 0));
        assertEquals("风又绿江南岸", LiveLyricChip.window(LINE, 3));
        assertEquals("一二三四五六", LiveLyricChip.window(LONG_LINE, 0));
        assertEquals("四五六七八九", LiveLyricChip.window(LONG_LINE, 3));
        assertEquals("五六七八九十", LiveLyricChip.window(LONG_LINE, 5));
    }

    @Test public void theEndOfALineKeepsTheChipFilled() {
        for (int sung = 4; sung < LONG_LINE.length(); sung++) {
            String chip = LiveLyricChip.window(LONG_LINE, sung);
            assertTrue(LiveLyricChip.width(chip) >= LiveLyricChip.WIDTH - 1);
            assertTrue(LONG_LINE.contains(chip));
        }
        assertEquals("风又绿江南岸", LiveLyricChip.window(LINE, 6));
    }

    @Test public void halfWidthWordsAreNeverSplit() {
        assertEquals("wonderful", LiveLyricChip.window("hello wonderful world", 7));
        assertEquals("world", LiveLyricChip.window("hello wonderful world", 16));
    }

    @Test public void aSingleWideWordIsCutToTheChipBudget() {
        assertEquals("abcdefghijkl", LiveLyricChip.window("abcdefghijklmnop", 0));
        assertEquals(12, LiveLyricChip.width(LiveLyricChip.window("abcdefghijklmnop", 0)));
    }

    @Test public void combinedEmojiAreNeverSplit() {
        String emoji = "\uD83C\uDFB5";
        String line = emoji + emoji + emoji + emoji + emoji + emoji + emoji;
        String chip = LiveLyricChip.window(line, 0);
        assertEquals(emoji + emoji + emoji + emoji + emoji + emoji, chip);
        assertEquals(12, chip.length());
        for (int index = 0; index < chip.length(); index++)
            assertFalse(Character.isHighSurrogate(chip.charAt(index)) && index == chip.length() - 1);
    }

    @Test public void blankLinesProduceNoChip() {
        assertEquals("", LiveLyricChip.window("", 0));
        assertEquals("", LiveLyricChip.window("   ", 2));
        assertEquals("", LiveLyricChip.window(null, 0));
    }

    @Test public void everyWindowStaysInsideTheChipBudget() {
        for (int sung = -3; sung < LINE.length() + 3; sung++) {
            String chip = LiveLyricChip.window(LINE, sung);
            assertFalse(chip.isEmpty());
            assertTrue(LiveLyricChip.width(chip) <= LiveLyricChip.WIDTH);
            assertTrue(LINE.contains(chip));
        }
    }
}
