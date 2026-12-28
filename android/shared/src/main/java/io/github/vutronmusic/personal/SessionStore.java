package io.github.vutronmusic.personal;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** The account session belongs only to this Android installation. */
public final class SessionStore {
    private static final String ALIAS = "vutron.personal.session.v1";
    private SessionStore() { }

    /** Request-local identity. Saves replace both values and backup rollback restores them together. */
    static final class Version {
        private final SharedPreferences preferences;
        private final String data, iv;

        Version(SharedPreferences preferences) {
            this.preferences = preferences;
            data = field("data");
            iv = field("iv");
        }

        private String field(String key) {
            try { return preferences.getString(key, ""); }
            catch (ClassCastException malformed) { return ""; } // load() treats unreadable storage as signed out.
        }

        boolean hasData() { return !data.isEmpty(); }

        boolean current() {
            synchronized (SessionStore.class) {
                return data.equals(field("data")) && iv.equals(field("iv"));
            }
        }

        /** Open the session once on the worker. Queued work must not read a later login. */
        String loadIfCurrent(Context context) throws java.io.IOException {
            synchronized (SessionStore.class) {
                if (!current()) throw new java.io.InterruptedIOException("登录状态已变化，请重试");
                return SessionStore.load(context);
            }
        }

        String groupKey() {
            if (!hasData() && iv.isEmpty()) return "";
            try {
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                digest.update(iv.getBytes(StandardCharsets.UTF_8));
                digest.update((byte) 0);
                return java.util.Base64.getEncoder().encodeToString(digest.digest(data.getBytes(StandardCharsets.UTF_8)));
            } catch (NoSuchAlgorithmException impossible) { throw new AssertionError(impossible); }
        }
    }

    static synchronized Version version(Context context) {
        return new Version(context.getSharedPreferences("session", Context.MODE_PRIVATE));
    }

    private static SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    public static synchronized void save(Context context, String cookie) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        String iv = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP);
        String data = Base64.encodeToString(cipher.doFinal(cookie.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
        if (!context.getSharedPreferences("session", Context.MODE_PRIVATE).edit()
                .putString("iv", iv).putString("data", data).commit()) {
            throw new java.io.IOException("无法保存登录状态，请检查手机存储空间");
        }
    }

    public static synchronized String load(Context context) {
        try { return readForBackup(context); }
        catch (Exception invalidKey) { return ""; }
    }

    // Normal startup tolerates an invalidated keystore. Explicit backups must report unreadable credentials.
    public static synchronized String readForBackup(Context context) throws Exception {
        android.content.SharedPreferences prefs = context.getSharedPreferences("session", Context.MODE_PRIVATE);
        String data = prefs.getString("data", "");
        if (data.isEmpty()) return "";
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128,
                Base64.decode(prefs.getString("iv", ""), Base64.NO_WRAP)));
            return new String(cipher.doFinal(Base64.decode(data, Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception failure) {
            throw new java.io.IOException("无法解密此设备的网易云登录信息，请重新登录后导出", failure);
        }
    }

    public static synchronized void clear(Context context) {
        context.getSharedPreferences("session", Context.MODE_PRIVATE).edit().clear().apply();
    }
}
