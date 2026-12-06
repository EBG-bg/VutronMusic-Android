package io.github.vutronmusic.personal;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.net.Uri;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.Base64;

/** User-selected artwork is copied, resized and stripped of source metadata/URI permissions. */
final class PlaylistCoverImage {
    static final int MAX_IMAGE_BYTES = 64 * 1024;
    static final int MAX_TOTAL_CHARS = 2 * 1024 * 1024;
    private static final String PREFIX = "data:image/jpeg;base64,";
    private PlaylistCoverImage() { }

    static boolean hasAutomaticArtwork(String uri) {
        return !uri.isBlank() && !uri.startsWith("vutron://get-default-pic")
                && !uri.startsWith("http://localhost:41830/local-asset/default-cover");
    }

    static String pick(Context context, Uri uri) throws Exception {
        byte[] source;
        try (InputStream input = context.getContentResolver().openInputStream(uri);
             ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            if (input == null) throw new IOException("COVER_READ_FAILED");
            byte[] buffer = new byte[8192]; int count;
            while ((count = input.read(buffer)) != -1) {
                if (bytes.size() + count > 16 * 1024 * 1024) throw new IOException("COVER_IMAGE_TOO_LARGE");
                bytes.write(buffer, 0, count);
            }
            source = bytes.toByteArray();
        }
        Bitmap bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(source)), (decoder, info, unused) -> {
            int width = info.getSize().getWidth(), height = info.getSize().getHeight();
            double scale = Math.min(1d, 512d / Math.max(width, height));
            decoder.setTargetSize(Math.max(1, (int) (width * scale)), Math.max(1, (int) (height * scale)));
            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
        });
        try {
            for (int quality : new int[]{88, 76, 62, 48}) {
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                if (!bitmap.compress(Bitmap.CompressFormat.JPEG, quality, output)) throw new IOException("COVER_INVALID_IMAGE");
                if (output.size() <= MAX_IMAGE_BYTES) return validate(PREFIX + Base64.getEncoder().encodeToString(output.toByteArray()));
            }
            throw new IOException("COVER_IMAGE_TOO_LARGE");
        } finally { bitmap.recycle(); }
    }

    /** Also validates imported backup images without decoding unbounded bitmaps. Empty means automatic. */
    static String validate(String value) throws IOException {
        if (value.isEmpty()) return "";
        if (!value.startsWith(PREFIX) || value.length() > PREFIX.length() + (MAX_IMAGE_BYTES + 2) / 3 * 4)
            throw new IOException("COVER_INVALID_IMAGE");
        byte[] bytes;
        try { bytes = Base64.getDecoder().decode(value.substring(PREFIX.length())); }
        catch (IllegalArgumentException bad) { throw new IOException("COVER_INVALID_IMAGE", bad); }
        if (bytes.length < 12 || bytes.length > MAX_IMAGE_BYTES || u(bytes, 0) != 255 || u(bytes, 1) != 216
                || u(bytes, bytes.length - 2) != 255 || u(bytes, bytes.length - 1) != 217) throw new IOException("COVER_INVALID_IMAGE");
        boolean dimensions = false;
        for (int at = 2; at + 3 < bytes.length;) {
            if (u(bytes, at++) != 255) throw new IOException("COVER_INVALID_IMAGE");
            while (at < bytes.length && u(bytes, at) == 255) at++;
            if (at + 2 >= bytes.length) throw new IOException("COVER_INVALID_IMAGE");
            int marker = u(bytes, at++), length = u(bytes, at) * 256 + u(bytes, at + 1);
            if (length < 2 || at + length > bytes.length) throw new IOException("COVER_INVALID_IMAGE");
            if (marker == 192 || marker == 194) {
                if (length < 8) throw new IOException("COVER_INVALID_IMAGE");
                int height = u(bytes, at + 3) * 256 + u(bytes, at + 4), width = u(bytes, at + 5) * 256 + u(bytes, at + 6);
                if (width < 1 || height < 1 || width > 512 || height > 512) throw new IOException("COVER_INVALID_IMAGE");
                dimensions = true;
            }
            if (marker == 218) {
                if (!dimensions) throw new IOException("COVER_INVALID_IMAGE");
                return PREFIX + Base64.getEncoder().encodeToString(bytes);
            }
            at += length;
        }
        throw new IOException("COVER_INVALID_IMAGE");
    }
    private static int u(byte[] bytes, int at) { return bytes[at] & 255; }
}
