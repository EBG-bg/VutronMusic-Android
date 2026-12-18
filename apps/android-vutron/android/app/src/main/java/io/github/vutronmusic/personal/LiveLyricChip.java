package io.github.vutronmusic.personal;

import java.util.Collections;
import java.util.List;

/** Fits the current lyric line into the narrow Android 16 status chip by advancing a word window. */
final class LiveLyricChip {
    /** Chip budget in half-width units; a full-width character costs two. */
    static final int WIDTH = 12;

    private final String text;
    private final List<Integer> ends;
    private final int[] columns;

    LiveLyricChip(String text) {
        this.text = text;
        ends = LyricTimeline.graphemeEnds(text);
        columns = new int[ends.size() + 1];
        for (int i = 0; i < ends.size(); i++)
            columns[i + 1] = columns[i] + graphemeWidth(offset(i), ends.get(i));
    }

    /** Reuse the same line's grapheme boundaries and widths as the playback position changes. */
    String window(int sungCharacters) { return slice(sungCharacters, WIDTH); }

    static String window(String line, int sungCharacters) { return window(line, sungCharacters, WIDTH); }

    /** Keep the original UTF-16 positions from the lyric clock, including any leading spaces. */
    static String window(String line, int sungCharacters, int budget) {
        if (line == null || line.isEmpty() || budget <= 0) return "";
        return new LiveLyricChip(line).slice(sungCharacters, budget);
    }

    private String slice(int sung, int budget) {
        int first = 0, last = ends.size();
        while (first < last && space(first)) first++;
        while (last > first && space(last - 1)) last--;
        if (columns[last] - columns[first] <= budget) return text.substring(offset(first), offset(last));

        int found = Collections.binarySearch(ends, sung);
        int current = Math.max(first, Math.min(last - 1, found >= 0 ? found + 1 : -found - 1));
        while (current > first && space(current)) current--;

        int start = current, end = current + 1;
        while (start > first && insideWord(start)) start--;
        while (end < last && insideWord(end)) end++;
        if (columns[end] - columns[start] > budget) {
            // Only a long narrow word may be split. Even a tiny budget keeps a wide glyph intact.
            start = Math.min(current, end - budget);
            return text.substring(offset(start), offset(start + budget));
        }

        // Fill forward, then discard any partial word. At the end, backfill the closing phrase.
        while (end < last && columns[end + 1] - columns[start] <= budget) end++;
        if (end < last) {
            while (insideWord(end)) end--;
            while (space(end - 1)) end--;
        } else {
            while (start > first && columns[end] - columns[start - 1] <= budget) start--;
            while (start > first && insideWord(start)) start++;
            while (space(start)) start++;
        }
        return text.substring(offset(start), offset(end));
    }

    private int offset(int index) { return index == 0 ? 0 : ends.get(index - 1); }

    /** A word continues only between two non-space graphemes that each take one column. */
    private boolean insideWord(int boundary) {
        return columns[boundary + 1] - columns[boundary - 1] == 2
                && !space(boundary - 1) && !space(boundary);
    }

    private boolean space(int index) {
        int point = text.codePointAt(offset(index));
        return Character.isWhitespace(point) || Character.isSpaceChar(point) || point == 0xfeff;
    }

    /** Display width in half-width units, counted once per visible grapheme. */
    static int width(CharSequence text) {
        LiveLyricChip line = new LiveLyricChip(text.toString());
        return line.columns[line.ends.size()];
    }

    private int graphemeWidth(int start, int end) {
        for (int offset = start; offset < end; ) {
            int point = text.codePointAt(offset);
            if (wide(point) || point >= 0x1f1e6 && point <= 0x1f1ff || point == 0xfe0f || point == 0x20e3)
                return 2;
            offset += Character.charCount(point);
        }
        return 1;
    }

    /** East Asian wide and emoji characters take two columns in the status bar. */
    private static boolean wide(int point) {
        return point >= 0x1100 && (point <= 0x115f || point == 0x2329 || point == 0x232a
                || point >= 0x2e80 && point <= 0xa4cf && point != 0x303f
                || point >= 0xac00 && point <= 0xd7a3
                || point >= 0xf900 && point <= 0xfaff
                || point >= 0xfe30 && point <= 0xfe6f
                || point >= 0xff00 && point <= 0xff60
                || point >= 0xffe0 && point <= 0xffe6
                || point >= 0x1f300 && point <= 0x1faff
                || point >= 0x20000 && point <= 0x3fffd);
    }
}
