package app.ryuu.downloader;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.spec.ECGenParameterSpec;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.security.auth.x500.X500Principal;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Who may look into this library. A laptop is let in once: it shows a QR code, this phone scans it, and the user accepts
 * on the laptop. What is in the code is never sent: each side only proves that it knows it, together with the phone's own
 * certificate, so nobody in between on the Wi-Fi can pass as the phone or the laptop.
 */
final class Pairing {

    private static final String KEY = "ryuu-link";
    private static final long OPEN_FOR = 5 * 60_000;

    private static String code;
    private static long codeUntil;
    private static int triesLeft;
    private static JSONObject waiting;
    private static long waitingUntil;

    private final SharedPreferences saved;

    Pairing(Context context) { saved = context.getSharedPreferences("link", Context.MODE_PRIVATE); }

    private static KeyStore keys() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (!store.containsAlias(KEY)) {
            KeyPairGenerator maker = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
            maker.initialize(new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_SIGN).setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512)
                .setCertificateSubject(new X500Principal("CN=Ryuu Vault")).build());
            maker.generateKeyPair();
        }
        return store;
    }

    /** An encrypted door; its private key never leaves this phone's secure storage. */
    ServerSocket socket(int port) throws Exception {
        KeyManagerFactory factory = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        factory.init(keys(), null);
        SSLContext secure = SSLContext.getInstance("TLS");
        secure.init(factory.getKeyManagers(), null, null);
        return secure.getServerSocketFactory().createServerSocket(port, 20);
    }

    String id() {
        String id = saved.getString("id", null);
        if (id == null) saved.edit().putString("id", id = UUID.randomUUID().toString()).apply();
        return id;
    }

    /** The secret read from the QR code on the laptop's screen. That laptop alone may come in, for a few minutes. */
    static void open(String secret) {
        if (!secret.matches("[\\w-]{32,64}")) throw new IllegalArgumentException("That is not a Ryuu Vault code.");
        synchronized (Pairing.class) {
            code = secret;
            codeUntil = System.currentTimeMillis() + OPEN_FOR;
            triesLeft = 5;
        }
    }

    private static String hex(byte[] bytes) {
        StringBuilder text = new StringBuilder();
        for (byte b : bytes) text.append(String.format("%02x", b));
        return text.toString();
    }
    private static byte[] sha(byte[] bytes) throws Exception { return MessageDigest.getInstance("SHA-256").digest(bytes); }
    private static String sign(byte[] key, String text) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        return hex(mac.doFinal(text.getBytes(StandardCharsets.UTF_8)));
    }

    /** The answer for the laptop whose code was scanned, or null. */
    String join(String name, String proof, String own) throws Exception {
        String now;
        synchronized (Pairing.class) {
            if (code == null || System.currentTimeMillis() > codeUntil || triesLeft-- <= 0) return null;
            now = code;
        }
        String print = hex(sha(keys().getCertificate(KEY).getEncoded()));
        byte[] key = now.getBytes(StandardCharsets.UTF_8);
        if (!MessageDigest.isEqual(sign(key, "laptop " + print).getBytes(StandardCharsets.UTF_8), proof.getBytes(StandardCharsets.UTF_8))) return null;
        synchronized (Pairing.class) {
            if (!now.equals(code)) return null;
            code = null;
        }
        byte[] secret = new byte[32];
        new SecureRandom().nextBytes(secret);
        String token = Base64.encodeToString(secret, Base64.NO_WRAP | Base64.URL_SAFE);
        String called = name.replaceAll("\\p{Cntrl}", "").trim();
        // Only kept once the laptop comes back with the token, which it does when its user has accepted.
        synchronized (Pairing.class) {
            waiting = new JSONObject().put("id", UUID.randomUUID().toString()).put("name", called.isEmpty() ? "Laptop" : called.substring(0, Math.min(40, called.length()))).put("hash", hex(sha(token.getBytes(StandardCharsets.UTF_8))));
            waitingUntil = System.currentTimeMillis() + OPEN_FOR;
        }
        return new JSONObject().put("proof", sign(key, "phone " + print)).put("token", token).put("id", id()).put("name", own).toString();
    }

    private JSONArray list() {
        try { return new JSONArray(saved.getString("laptops", "[]")); } catch (JSONException e) { return new JSONArray(); }
    }

    boolean knows(String header) throws Exception {
        if (!header.startsWith("Bearer ")) return false;
        byte[] hash = hex(sha(header.substring(7).getBytes(StandardCharsets.UTF_8))).getBytes(StandardCharsets.UTF_8);
        JSONArray all = list();
        for (int i = 0; i < all.length(); i++) if (MessageDigest.isEqual(hash, all.getJSONObject(i).getString("hash").getBytes(StandardCharsets.UTF_8))) return true;
        synchronized (Pairing.class) {
            if (waiting == null || System.currentTimeMillis() > waitingUntil || !MessageDigest.isEqual(hash, waiting.getString("hash").getBytes(StandardCharsets.UTF_8))) return false;
            saved.edit().putString("laptops", list().put(waiting).toString()).apply();
            waiting = null;
            return true;
        }
    }

    JSArray laptops() {
        JSArray names = new JSArray();
        JSONArray all = list();
        for (int i = 0; i < all.length(); i++) names.put(new JSObject().put("id", all.optJSONObject(i).optString("id")).put("name", all.optJSONObject(i).optString("name")));
        return names;
    }

    void remove(String id) {
        synchronized (Pairing.class) {
            JSONArray all = list();
            JSONArray left = new JSONArray();
            for (int i = 0; i < all.length(); i++) if (!id.equals(all.optJSONObject(i).optString("id"))) left.put(all.optJSONObject(i));
            saved.edit().putString("laptops", left.toString()).apply();
        }
    }
}
