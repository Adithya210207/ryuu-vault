package app.ryuu.downloader;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/**
 * Lets the user's own laptop look into this library over Wi-Fi. It only answers: the list with titles and pictures,
 * and a single file when it is opened there. Nothing can be changed or sent to the phone this way.
 */
public class LinkService extends Service {

    static final int PORT = 47615;
    private static final String CHANNEL = "laptop";
    private static final String HELLO = "RYUU-VAULT?";

    private static volatile LinkService live;
    /** Files opened a moment ago, so that skipping through a video does not ask the page each time. */
    private static final Map<String, String[]> OPENED = new ConcurrentHashMap<>();

    private final ThreadPoolExecutor workers = new ThreadPoolExecutor(0, 16, 30, TimeUnit.SECONDS, new SynchronousQueue<>());
    private volatile boolean closing;
    private ServerSocket server;
    private DatagramSocket finder;
    private WifiManager.MulticastLock hearing;
    private PowerManager.WakeLock awake;
    private Pairing pairing;

    private final BroadcastReceiver screen = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) { hear(Intent.ACTION_SCREEN_ON.equals(intent.getAction())); }
    };

    private static SharedPreferences saved(Context context) { return context.getSharedPreferences("link", MODE_PRIVATE); }

    static boolean allowed(Context context) {
        return Build.VERSION.SDK_INT < 37 || ContextCompat.checkSelfPermission(context, RyuuPlugin.LOCAL_NETWORK) == PackageManager.PERMISSION_GRANTED;
    }
    static boolean on(Context context) { return saved(context).getBoolean("on", false) && allowed(context); }

    static void turn(Context context, boolean on) {
        saved(context).edit().putBoolean("on", on).apply();
        if (on) start(context); else context.stopService(new Intent(context, LinkService.class));
    }

    /** Starts when the user has turned this on; otherwise nothing of it ever runs. */
    static void start(Context context) {
        if (live != null || !on(context)) return;
        try {
            ContextCompat.startForegroundService(context, new Intent(context, LinkService.class));
        } catch (IllegalStateException e) {
            Log.i("Ryuu", "The laptop link starts when Ryuu is opened", e);
        }
    }

    /** The laptop only asks for the list again when this number is a new one. */
    static void changed(Context context) {
        saved(context).edit().putLong("stamp", System.currentTimeMillis()).apply();
        OPENED.clear();
    }

    static String name(Context context) {
        String name = Settings.Global.getString(context.getContentResolver(), Settings.Global.DEVICE_NAME);
        return name == null || name.isEmpty() ? Build.MODEL : name;
    }

    /** This phone's address on the Wi-Fi, for when the laptop cannot find it by itself. */
    static String address() {
        try {
            String found = "";
            for (NetworkInterface net : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                for (InetAddress one : Collections.list(net.getInetAddresses())) {
                    if (!(one instanceof Inet4Address) || !one.isSiteLocalAddress()) continue;
                    if (net.getName().startsWith("wlan") || net.getName().startsWith("ap") || net.getName().startsWith("swlan")) return one.getHostAddress();
                    if (!net.getName().startsWith("rmnet") && !net.getName().startsWith("tun")) found = one.getHostAddress();
                }
            }
            return found;
        } catch (IOException e) {
            return "";
        }
    }

    @Override
    public void onCreate() {
        live = this;
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL, "Laptop link", NotificationManager.IMPORTANCE_MIN));
        Notification note = new NotificationCompat.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.stat_sys_upload_done).setContentTitle("Ryuu Vault")
            .setContentText("Your laptop can open files from this phone").setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE)).setOngoing(true).build();
        ServiceCompat.startForeground(this, 2, note, Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE : 0);
        pairing = new Pairing(this);
        awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ryuu:laptop");
        hearing = getApplicationContext().getSystemService(WifiManager.class).createMulticastLock("ryuu");
        hearing.setReferenceCounted(false);
        IntentFilter both = new IntentFilter(Intent.ACTION_SCREEN_ON);
        both.addAction(Intent.ACTION_SCREEN_OFF);
        registerReceiver(screen, both);
        hear(getSystemService(PowerManager.class).isInteractive());
        new Thread(this::listen, "ryuu-link").start();
        new Thread(this::beFound, "ryuu-find").start();
    }

    /** Being found costs battery, so only while the screen is on. A laptop that knows the address does not need it. */
    private void hear(boolean on) { if (on) hearing.acquire(); else hearing.release(); }

    private void listen() {
        while (!closing) {
            try (ServerSocket open = pairing.socket(PORT)) {
                server = open;
                while (!closing) {
                    Socket one = open.accept();
                    try { workers.execute(() -> serve(one)); } catch (RejectedExecutionException e) { one.close(); }
                }
            } catch (Exception e) {
                if (closing) return;
                Log.w("Ryuu", "The laptop link stopped and tries again", e);
                try { Thread.sleep(10_000); } catch (InterruptedException stop) { return; }
            }
        }
    }

    private void beFound() {
        byte[] room = new byte[64];
        while (!closing) {
            try (DatagramSocket open = new DatagramSocket(PORT)) {
                finder = open;
                while (!closing) {
                    DatagramPacket asked = new DatagramPacket(room, room.length);
                    open.receive(asked);
                    if (!near(asked.getAddress()) || !HELLO.equals(new String(asked.getData(), 0, asked.getLength(), StandardCharsets.UTF_8))) continue;
                    byte[] answer = ("RYUU-VAULT! " + pairing.id()).getBytes(StandardCharsets.UTF_8);
                    open.send(new DatagramPacket(answer, answer.length, asked.getSocketAddress()));
                }
            } catch (IOException e) {
                if (closing) return;
                try { Thread.sleep(10_000); } catch (InterruptedException stop) { return; }
            }
        }
    }

    /** Only the same network, never the internet. */
    private static boolean near(InetAddress from) {
        return from.isSiteLocalAddress() || from.isLinkLocalAddress() || from.isLoopbackAddress() || (from.getAddress().length == 16 && (from.getAddress()[0] & 0xfe) == 0xfc);
    }

    // ---- answering

    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream text = new ByteArrayOutputStream();
        for (int c; (c = in.read()) != '\n'; ) {
            if (c < 0) throw new IOException("ended");
            if (text.size() > 8000) throw new IOException("too long");
            if (c != '\r') text.write(c);
        }
        return new String(text.toByteArray(), StandardCharsets.UTF_8);
    }

    private static void head(OutputStream out, int status, String type, long length, String more) throws IOException {
        out.write(("HTTP/1.1 " + status + " Ryuu\r\nContent-Type: " + type + "\r\nContent-Length: " + length + "\r\nConnection: close\r\n" + more + "\r\n").getBytes(StandardCharsets.UTF_8));
    }
    private static void say(OutputStream out, int status, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        head(out, status, "application/json", bytes.length, "");
        out.write(bytes);
    }

    private void serve(Socket socket) {
        try (Socket one = socket) {
            if (!near(one.getInetAddress())) return;
            one.setSoTimeout(15_000);
            InputStream in = new BufferedInputStream(one.getInputStream());
            String[] asked = line(in).split(" ");
            Map<String, String> headers = new HashMap<>();
            for (String line; !(line = line(in)).isEmpty() && headers.size() < 40; ) {
                int colon = line.indexOf(':');
                if (colon > 0) headers.put(line.substring(0, colon).trim().toLowerCase(Locale.ROOT), line.substring(colon + 1).trim());
            }
            int length = Integer.parseInt(headers.getOrDefault("content-length", "0"));
            if (asked.length < 2 || length < 0 || length > 64 * 1024) return;
            byte[] body = new byte[length];
            for (int at = 0, n; at < length; at += n) if ((n = in.read(body, at, length - at)) < 0) return;

            awake.acquire(15 * 60_000);
            OutputStream out = new BufferedOutputStream(one.getOutputStream(), 64 * 1024);
            try {
                answer(asked[0], asked[1], headers, new String(body, StandardCharsets.UTF_8), out);
                out.flush();
            } finally {
                if (awake.isHeld()) awake.release();
            }
        } catch (Exception e) {
            Log.i("Ryuu", "A laptop request ended early: " + e.getMessage());
        }
    }

    private void answer(String method, String path, Map<String, String> headers, String body, OutputStream out) throws Exception {
        if (method.equals("POST") && path.equals("/pair")) {
            JSONObject got = new JSONObject(body);
            String answer = pairing.join(got.optString("name"), got.optString("proof"), name(this));
            say(out, answer == null ? 403 : 200, answer == null ? "{}" : answer);
            return;
        }
        // Everything else is for connected laptops only.
        if (!pairing.knows(headers.getOrDefault("authorization", ""))) { say(out, 401, "{}"); return; }
        if (path.equals("/hello")) {
            say(out, 200, new JSONObject().put("name", name(this)).put("stamp", saved(this).getLong("stamp", 1)).toString());
        } else if (method.equals("POST") && path.equals("/ask")) {
            JSONObject got = new JSONObject(body);
            JSObject ask = new JSObject().put("what", got.optString("what").matches("cards|library") ? got.optString("what") : "index");
            if (got.has("ids")) ask.put("ids", got.getJSONArray("ids"));
            say(out, 200, RyuuPlugin.askPage(this, ask));
        } else if (path.matches("/file/[\\w-]{1,64}/\\d{1,3}")) {
            file(path, headers.get("range"), headers.containsKey("x-original"), out);
        } else {
            say(out, 404, "{}");
        }
    }

    private void file(String path, String range, boolean original, OutputStream out) throws Exception {
        String[] known = OPENED.get(path);
        if (known == null) {
            String[] parts = path.split("/");
            // Only the page knows what is in the library, so nothing else on this phone can be asked for.
            JSONObject found = new JSONObject(RyuuPlugin.askPage(this, new JSObject().put("what", "file").put("ids", new org.json.JSONArray().put(parts[2])).put("n", Integer.parseInt(parts[3]))));
            if (!found.has("path")) { say(out, 404, "{}"); return; }
            known = new String[] { found.getString("path"), found.optString("mime", "application/octet-stream") };
            if (OPENED.size() > 200) OPENED.clear();
            OPENED.put(path, known);
        }
        File file = RyuuPlugin.readable(known[0]);
        if (!file.isFile()) { say(out, 404, "{}"); return; }
        if (!original && known[1].matches("image/hei[cf]")) {
            // Windows cannot show this kind of photo. A backup still gets the real one.
            byte[] picture = RyuuPlugin.small(file, 2560);
            head(out, 200, "image/jpeg", picture.length, "");
            out.write(picture);
            return;
        }
        long size = file.length();
        long from = 0;
        long to = size - 1;
        boolean part = range != null && range.matches("bytes=\\d{1,15}-\\d{0,15}");
        if (part) {
            String[] ends = range.substring(6).split("-");
            from = Long.parseLong(ends[0]);
            if (ends.length > 1) to = Math.min(to, Long.parseLong(ends[1]));
            if (from > to) { head(out, 416, "text/plain", 0, "Content-Range: bytes */" + size + "\r\n"); return; }
        }
        head(out, part ? 206 : 200, known[1].matches("[\\w.+-]+/[\\w.+-]+") ? known[1] : "application/octet-stream", to - from + 1, "Accept-Ranges: bytes\r\n" + (part ? "Content-Range: bytes " + from + "-" + to + "/" + size + "\r\n" : ""));
        try (FileInputStream in = new FileInputStream(file)) {
            in.getChannel().position(from);
            byte[] buffer = new byte[128 * 1024];
            long left = to - from + 1;
            for (int n; left > 0 && (n = in.read(buffer, 0, (int) Math.min(buffer.length, left))) > 0; left -= n) out.write(buffer, 0, n);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) { return START_STICKY; }

    @Override
    public void onDestroy() {
        closing = true;
        live = null;
        unregisterReceiver(screen);
        if (hearing.isHeld()) hearing.release();
        try { if (server != null) server.close(); } catch (IOException e) { Log.i("Ryuu", "Already closed"); }
        if (finder != null) finder.close();
        workers.shutdownNow();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
