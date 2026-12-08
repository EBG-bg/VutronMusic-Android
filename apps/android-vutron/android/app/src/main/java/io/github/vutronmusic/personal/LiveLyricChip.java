package io.github.vutronmusic.personal;

/** Fits the current lyric line into the narrow Android 16 status chip by advancing a word window. */
final class LiveLyricChip {
    /** Chip budget in half-width units; a full-width character costs two. */
    static final int WIDTH = 12;

    private LiveLyricChip() { }

    static String window(String line, int sungCharacters) { return window(line, sungCharacters, WIDTH); }

    /** Returns the part of the line around the already sung position that fits the chip budget. */
    static String window(String line, int sungCharacters, int budget) {
        String text = line == null ? "" : line.trim();
        if (text.isEmpty() || budget <= 0) return "";
        if (width(text, 0, text.length()) <= budget) return text;
        int sung = Math.max(0, Math.min(sungCharacters, text.length() - 1));
        int start = tokenStart(text, sung);
        int end = fillEnd(text, start, budget);
        // Near the end of a line the forward window would shrink to a character or two;
        // keep the chip readable by showing the closing phrase instead.
        if (end >= text.length()) start = backfillStart(text, end, budget);
        return text.substring(start, end).trim();
    }

    /** Display width in half-width units; only used to decide how much text the chip can hold. */
    static int width(CharSequence text) { return width(text, 0, text.length()); }

    private static int width(CharSequence text, int from, int to) {
        int total = 0;
        for (int offset = from; offset < to; ) {
            int point = Character.codePointAt(text, offset);
            total += wide(point) ? 2 : 1;
            offset += Character.charCount(point);
        }
        return total;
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

    /** Start of the word, character or combined grapheme that contains the sung position. */
    private static int tokenStart(String text, int position) {
        for (int start = 0; start < text.length(); ) {
            int end = tokenEnd(text, start);
            if (position < end) return start;
            start = end;
        }
        return text.length() - 1;
    }

    /** Wide characters and combined graphemes stand alone; half-width words stay together. */
    private static int tokenEnd(String text, int start) {
        int offset = start + Character.charCount(Character.codePointAt(text, start));
        while (offset < text.length()) {
            int point = Character.codePointAt(text, offset);
            int type = Character.getType(point);
            boolean combined = type == Character.NON_SPACING_MARK || type == Character.COMBINING_SPACING_MARK
                    || type == Character.ENCLOSING_MARK || point == 0x200d
                    || point >= 0xfe00 && point <= 0xfe0f || point >= 0x1f3fb && point <= 0x1f3ff;
            if (!combined && (wide(point) || space(point))) break;
            offset += Character.charCount(point);
        }
        while (offset < text.length() && space(Character.codePointAt(text, offset)))
            offset += Character.charCount(Character.codePointAt(text, offset));
        return offset;
    }

    private static int fillEnd(String text, int start, int budget) {
        int end = start, used = 0, offset = start;
        while (offset < text.length()) {
            int stop = tokenEnd(text, offset);
            int tokenWidth = width(text, offset, stop);
            if (used + tokenWidth > budget) break;
            used += tokenWidth;
            offset = stop;
            end = stop;
        }
        return end > start ? end : hardCut(text, start, budget);
    }

    /** Walks back over whole tokens so the closing phrase fills the chip. */
    private static int backfillStart(String text, int end, int budget) {
        int start = end, used = 0;
        while (start > 0) {
            int previous = previousTokenStart(text, start);
            int tokenWidth = width(text, previous, start);
            if (used + tokenWidth > budget) break;
            used += tokenWidth;
            start = previous;
        }
        return start;
    }

    private static int previousTokenStart(String text, int end) {
        for (int offset = 0; offset < end; ) {
            int stop = tokenEnd(text, offset);
            if (stop >= end) return offset;
            offset = stop;
        }
        return 0;
    }

    /** A single word wider than the whole chip still shows its own characters. */
    private static int hardCut(String text, int start, int budget) {
        int end = start, used = 0;
        while (end < text.length()) {
            int point = Character.codePointAt(text, end);
            int step = wide(point) ? 2 : 1;
            if (used + step > budget) break;
            used += step;
            end += Character.charCount(point);
        }
        if (end > start) return end;
        return start + Character.charCount(Character.codePointAt(text, start));
    }

    private static boolean space(int point) {
        return Character.isWhitespace(point) || Character.isSpaceChar(point) || point == 0xfeff;
    }
}
