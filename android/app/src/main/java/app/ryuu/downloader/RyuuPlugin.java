package app.ryuu.downloader;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageDecoder;
import android.media.MediaMetadataRetriever;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.yausername.ffmpeg.FFmpeg;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import kotlin.Unit;

/** Android's answers to the calls listed in src/lib/native.ts. */
@CapacitorPlugin(name = "Ryuu", permissions = {
    @Permission(alias = "storage", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }), @Permission(alias = "network", strings = { RyuuPlugin.LOCAL_NETWORK }),
})
public class RyuuPlugin extends Plugin {

    private static final String TAG = "Ryuu";
    /** Asked for since Android 17. */
    static final String LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK";
    private static final String GEMINI = "https://generativelanguage.googleapis.com/v1beta/interactions";
    private static final long MOST = 4L * 1024 * 1024 * 1024;

    private interface Work { void run() throws Exception; }

    private final ExecutorService workers = Executors.newCachedThreadPool();
    private final Set<String> cancelled = ConcurrentHashMap.newKeySet();
    private static boolean engineReady;
    private Secret secret;

    /** The page inside the open app, when there is one. */
    private static volatile RyuuPlugin open;
    /** Shared links and files that no page has taken yet. */
    private static final List<JSObject> WAITING = new ArrayList<>();
    /** Set when this plugin works for the page that runs while the app is closed. */
    private Headless headless;

    @Override
    public void load() {
        begin();
        open = this;
        // The app takes over from the background page: both read the same saved list.
        Headless.stop();
        synchronized (WAITING) { for (Asked one : ASKED.values()) WAITING.add(new JSObject().put("ask", one.ask)); }
        LinkService.start(getContext());
        main.post(() -> music = new Music(getContext(), (state) -> notifyListeners("player", state)));
    }

    void loadFor(Headless page) {
        headless = page;
        begin();
    }

    private void begin() {
        secret = new Secret(getContext());
        Files.clearOld(new File(cache(), "jobs"));
        Files.clearOld(saving());
        Files.clearOld(new File(cache(), "work"));
    }

    @Override
    protected void handleOnDestroy() {
        if (open == this) open = null;
        if (music != null) music.leave();
    }

    @Override
    public Context getContext() { return headless == null ? super.getContext() : headless.context; }

    private void tell(String event, JSObject data) {
        if (headless == null) notifyListeners(event, data);
        else headless.event(event, data);
    }

    // ---- shared from other apps

    /** Keeps what was shared and wakes a page to deal with it. */
    static void receive(Context context, JSObject shared) {
        synchronized (WAITING) { WAITING.add(shared); }
        RyuuPlugin page = open;
        if (page != null) { page.awaken(); page.tell("shared", new JSObject()); }
        else Headless.start(context, "shared");
    }

    @PluginMethod
    public void take(PluginCall call) {
        JSArray all = new JSArray();
        synchronized (WAITING) {
            for (JSObject one : WAITING) all.put(one);
            WAITING.clear();
        }
        call.resolve(new JSObject().put("shared", all));
    }

    // ---- the lock on private files

    /** Fingerprint or face, or the screen lock for a phone without them. */
    private static final int OWNER = BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;

    @PluginMethod
    public void lockReady(PluginCall call) {
        call.resolve(new JSObject().put("ready", BiometricManager.from(getContext()).canAuthenticate(OWNER) == BiometricManager.BIOMETRIC_SUCCESS));
    }

    @PluginMethod
    public void unlock(PluginCall call) {
        if (getActivity() == null) { call.reject("Open Ryuu Vault first."); return; }
        getActivity().runOnUiThread(() -> new BiometricPrompt(getActivity(), ContextCompat.getMainExecutor(getContext()), new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) { call.resolve(new JSObject().put("ok", true)); }
            @Override
            public void onAuthenticationError(int code, @NonNull CharSequence message) { call.resolve(new JSObject().put("ok", false)); }
        }).authenticate(new BiometricPrompt.PromptInfo.Builder().setTitle(call.getString("title", "Ryuu Vault")).setAllowedAuthenticators(OWNER).setConfirmationRequired(false).build()));
    }

    /** Screenshots still work; only the small picture among the recent apps is left out. */
    @PluginMethod
    public void hidePreview(PluginCall call) {
        Activity activity = getActivity();
        if (activity != null && Build.VERSION.SDK_INT >= 33) activity.runOnUiThread(() -> activity.setRecentsScreenshotEnabled(!Boolean.TRUE.equals(call.getBoolean("on", false))));
        call.resolve();
    }

    // ---- playing songs

    private Music music;

    private interface Play { void with(Music music) throws Exception; }
    private void onMusic(PluginCall call, Play play) {
        main.post(() -> {
            try {
                if (music != null) play.with(music);
                if (music != null) call.resolve(music.state()); else call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "That song could not be played." : e.getMessage());
            }
        });
    }

    @PluginMethod
    public void playSongs(PluginCall call) {
        onMusic(call, (m) -> m.play(call.getArray("songs"), call.getInt("index", 0), Boolean.TRUE.equals(call.getBoolean("shuffle", false)), call.getString("loop", "off")));
    }

    @PluginMethod
    public void playAct(PluginCall call) { onMusic(call, (m) -> m.act(call.getString("what", ""), call.getData())); }

    @PluginMethod
    public void playState(PluginCall call) { onMusic(call, (m) -> {}); }

    @PluginMethod
    public void playMoved(PluginCall call) { onMusic(call, (m) -> m.moved(call.getData())); }

    @PluginMethod
    public void playDropped(PluginCall call) { onMusic(call, (m) -> m.dropped(call.getString("id", ""))); }

    /** The picture for the lock screen. */
    @PluginMethod
    public void playPicture(PluginCall call) {
        work(call, () -> {
            Music.keepPicture(getContext(), call.getString("id", ""), call.getString("data", ""));
            call.resolve();
        });
    }

    // ---- questions from the user's laptop

    private static final class Asked {
        final JSObject ask;
        final CompletableFuture<String> answer = new CompletableFuture<>();
        Asked(JSObject ask) { this.ask = ask; }
    }
    private static final Map<String, Asked> ASKED = new ConcurrentHashMap<>();
    private static volatile long lastAsked;
    private static final long LINGER = 30_000;

    /** Only the page knows the library, so it answers, in the app or without a screen. */
    static String askPage(Context context, JSObject ask) throws Exception {
        String id = UUID.randomUUID().toString();
        Asked one = new Asked(ask.put("id", id));
        ASKED.put(id, one);
        lastAsked = System.currentTimeMillis();
        try {
            receive(context, new JSObject().put("ask", ask));
            return one.answer.get(20, TimeUnit.SECONDS);
        } finally {
            ASKED.remove(id);
        }
    }

    @PluginMethod
    public void answer(PluginCall call) {
        Asked one = ASKED.get(call.getString("id", ""));
        if (one != null) one.answer.complete(call.getString("body", "{}"));
        call.resolve();
    }

    /** The library is different from before. */
    @PluginMethod
    public void changed(PluginCall call) {
        LinkService.changed(getContext());
        call.resolve();
    }

    @PluginMethod
    public void hostInfo(PluginCall call) {
        call.resolve(new JSObject().put("on", LinkService.on(getContext())).put("address", LinkService.address()).put("laptops", new Pairing(getContext()).laptops()));
    }

    @PluginMethod
    public void hostOn(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        if (on && !LinkService.allowed(getContext())) { requestPermissionForAlias("network", call, "networkAllowed"); return; }
        LinkService.turn(getContext(), on);
        call.resolve();
    }

    @PermissionCallback
    private void networkAllowed(PluginCall call) {
        if (!LinkService.allowed(getContext())) { call.reject("Allow Ryuu to find devices on your Wi-Fi, then turn this on again."); return; }
        LinkService.turn(getContext(), true);
        call.resolve();
    }

    @PluginMethod
    public void hostScan(PluginCall call) {
        try {
            Pairing.open(call.getString("secret", ""));
            call.resolve();
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void hostRemove(PluginCall call) {
        new Pairing(getContext()).remove(call.getString("id", ""));
        call.resolve();
    }

    /** Work is going on in the page, so it must not fall asleep. */
    private volatile boolean working;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable rest = () -> {
        if (headless != null || getBridge().getApp().isActive()) return;
        if (working || !ASKED.isEmpty()) awaken();
        else getBridge().getWebView().dispatchWindowVisibilityChanged(View.GONE);
    };

    /**
     * Android stops the page of an app that has been in the background for five minutes: nothing in it runs any more,
     * and whoever asks it something waits for ever. Telling the page that it can be seen keeps it going; a minute after
     * the last reason for it, it may rest again.
     */
    private void awaken() {
        if (headless != null) return;
        main.post(() -> {
            if (getBridge().getApp().isActive()) return;
            getBridge().getWebView().dispatchWindowVisibilityChanged(View.VISIBLE);
            main.removeCallbacks(rest);
            main.postDelayed(rest, 60_000);
        });
    }

    /** The app was put away in the middle of saving or sorting. */
    @Override
    protected void handleOnStop() { if (working) main.postDelayed(this::awaken, 1000); }

    /** The time to go on with waiting files has come. */
    static void wake(Context context) {
        RyuuPlugin page = open;
        if (page != null) { page.awaken(); page.tell("wake", new JSObject()); }
        else Headless.start(context, "wake");
    }

    @PluginMethod
    public void wakeAt(PluginCall call) {
        WakeJob.plan(getContext(), call.getData().optLong("at", 0));
        call.resolve();
    }

    /** The background page has nothing left to do. */
    @PluginMethod
    public void finished(PluginCall call) {
        boolean more;
        synchronized (WAITING) { more = !WAITING.isEmpty(); }
        call.resolve();
        if (more) { tell("shared", new JSObject()); return; }
        WakeJob.done();
        if (headless != null) {
            // A laptop often asks several things in a row; starting the page each time would be slow.
            if (System.currentTimeMillis() - lastAsked < LINGER) new Handler(Looper.getMainLooper()).postDelayed(() -> tell("shared", new JSObject()), LINGER + 1000);
            else Headless.stop();
        }
        getContext().stopService(new Intent(getContext(), WorkService.class));
    }

    private File cache() { return getContext().getCacheDir(); }
    static File root() { return new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Ryuu"); }
    private File library(PluginCall call, String field) throws IOException { return Files.inside(root(), call.getString(field, "")); }

    /** A file to read: in the library, or one of the user's own that stays where it is. */
    static File readable(String path) throws IOException {
        return path.startsWith(Own.LINKED) ? Own.file(path) : Files.inside(root(), path);
    }
    private static File readable(PluginCall call) throws IOException { return readable(call.getString("path", "")); }

    private File loose(PluginCall call) throws IOException {
        String path = call.getString("temp", "");
        File file = Files.inside(saving(), path);
        // Before Android 10's storage permission was given, work was done in the app's own space.
        return file.exists() ? file : Files.inside(new File(cache(), "jobs"), path);
    }

    /** Work in progress sits next to the library, so a finished file only has to be renamed: it is never written twice. */
    private static File saving() { return new File(root(), ".saving"); }

    static boolean mayWrite(Context context) {
        return Build.VERSION.SDK_INT > 29 || ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private void work(PluginCall call, Work work) {
        workers.execute(() -> {
            try {
                work.run();
            } catch (Throwable e) {
                Log.w(TAG, call.getMethodName() + " failed", e);
                call.reject(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            }
        });
    }

    // ---- downloading

    private YoutubeDL engine() throws Exception {
        synchronized (RyuuPlugin.class) {
            if (!engineReady) {
                YoutubeDL.getInstance().init(getContext());
                FFmpeg.getInstance().init(getContext());
                engineReady = true;
            }
        }
        return YoutubeDL.getInstance();
    }

    private static YoutubeDLRequest request(List<String> args) {
        return new YoutubeDLRequest(Collections.<String>emptyList()).addCommands(args);
    }

    private static List<String> strings(JSArray array) throws Exception {
        List<String> all = new ArrayList<>();
        for (int i = 0; array != null && i < array.length(); i++) all.add(array.getString(i));
        return all;
    }

    @PluginMethod
    public void ask(PluginCall call) {
        work(call, () -> call.resolve(new JSObject().put("out", engine().execute(request(strings(call.getArray("args"))), UUID.randomUUID().toString()).getOut())));
    }

    @PluginMethod
    public void download(PluginCall call) {
        String job = call.getString("job", "");
        cancelled.remove(job);
        work(call, () -> {
            File folder = jobFolder();
            List<String> args = new ArrayList<>(Arrays.asList("--paths", folder.getPath()));
            args.addAll(strings(call.getArray("args")));
            try {
                engine().execute(request(args), job, (percent, eta, line) -> {
                    progress(job, percent);
                    return Unit.INSTANCE;
                });
                call.resolve(new JSObject().put("files", describe(folder)));
            } catch (Exception e) {
                Files.clear(folder);
                throw cancelled.remove(job) ? new IOException("cancelled") : e;
            }
        });
    }

    @PluginMethod
    public void fetchFile(PluginCall call) {
        String job = call.getString("job", "");
        cancelled.remove(job);
        work(call, () -> {
            File folder = jobFolder();
            try {
                Files.fetch(call.getString("url", ""), Files.inside(folder, call.getString("name", "file")), MOST, (done, total) -> {
                    if (cancelled.contains(job)) throw new IllegalStateException("cancelled");
                    if (total > 0) progress(job, 100f * done / total);
                });
                call.resolve(new JSObject().put("files", describe(folder)));
            } catch (Exception e) {
                Files.clear(folder);
                throw e;
            }
        });
    }

    private long lastProgress;

    private void progress(String job, float percent) {
        long now = System.currentTimeMillis();
        if (percent < 0 || (now - lastProgress < 250 && percent < 100)) return;
        lastProgress = now;
        tell("progress", new JSObject().put("job", job).put("percent", Math.round(percent)));
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String job = call.getString("job", "");
        cancelled.add(job);
        YoutubeDL.getInstance().destroyProcessById(job);
        call.resolve();
    }

    @PluginMethod
    public void fetchText(PluginCall call) {
        work(call, () -> {
            HttpURLConnection web = Files.open(call.getString("url", ""));
            try (InputStream in = web.getInputStream()) {
                call.resolve(new JSObject().put("text", text(in)));
            } finally {
                web.disconnect();
            }
        });
    }

    @PluginMethod
    public void readPage(PluginCall call) {
        work(call, () -> call.resolve(new JSObject().put("text", HiddenPage.read(getContext(), call.getString("url", ""), call.getString("script", "")))));
    }

    private static String text(InputStream in) throws IOException {
        if (in == null) return "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        Files.copy(in, out, 0, 32 * 1024 * 1024, null);
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private File jobFolder() throws IOException { return jobFolder(getContext()); }

    private static File jobFolder(Context context) throws IOException {
        File all = mayWrite(context) ? saving() : new File(context.getCacheDir(), "jobs");
        File folder = new File(all, UUID.randomUUID().toString());
        if (!folder.mkdirs()) throw new IOException("no space");
        // Keeps half-finished files out of the gallery.
        new File(all, ".nomedia").createNewFile();
        return folder;
    }

    private JSArray describe(File folder) throws Exception {
        File[] found = folder.listFiles((dir, name) -> !name.endsWith(".part") && !name.endsWith(".ytdl"));
        if (found == null || found.length == 0) throw new IOException("no media");
        Arrays.sort(found);
        JSArray all = new JSArray();
        for (File file : found) {
            all.put(new JSObject().put("temp", folder.getName() + "/" + file.getName()).put("name", file.getName())
                .put("mime", mime(file.getName())).put("size", file.length()).put("hash", Files.hash(file)));
        }
        return all;
    }

    private static String mime(String name) {
        String ending = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String known = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ending);
        return known == null ? "application/octet-stream" : known;
    }

    // ---- library

    @PluginMethod
    public void place(PluginCall call) {
        if (mayWrite(getContext())) placeNow(call);
        else if (headless != null) call.reject("Open Ryuu Vault once and allow it to save files, then try again.");
        else requestPermissionForAlias("storage", call, "placeAllowed");
    }

    @PermissionCallback
    private void placeAllowed(PluginCall call) {
        if (getPermissionState("storage") == PermissionState.GRANTED) placeNow(call);
        else call.reject("Ryuu needs permission to save files.");
    }

    private void placeNow(PluginCall call) {
        work(call, () -> {
            File from = loose(call);
            File to = library(call, "path");
            Files.place(from, to);
            Files.clear(from.getParentFile());
            scan(to);
            call.resolve();
        });
    }

    @PluginMethod
    public void move(PluginCall call) {
        work(call, () -> {
            File from = readable(call.getString("from", ""));
            File to = library(call, "to");
            Files.place(from, to);
            Files.sweep(from.getParentFile(), root().getCanonicalFile());
            scan(from, to);
            call.resolve();
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        work(call, () -> {
            File file = library(call, "path");
            if (file.exists() && !file.delete()) throw new IOException("Could not delete the file");
            Files.sweep(file.getParentFile(), root().getCanonicalFile());
            scan(file);
            call.resolve();
        });
    }

    @PluginMethod
    public void discard(PluginCall call) {
        work(call, () -> {
            Files.clear(loose(call).getParentFile());
            call.resolve();
        });
    }

    @PluginMethod
    public void missing(PluginCall call) {
        work(call, () -> {
            JSArray gone = new JSArray();
            for (String path : strings(call.getArray("paths"))) if (!readable(path).exists()) gone.put(path);
            call.resolve(new JSObject().put("paths", gone));
        });
    }

    /** Tells the gallery about a new, moved or deleted file. */
    private void scan(File... files) {
        String[] paths = new String[files.length];
        for (int i = 0; i < files.length; i++) paths[i] = files[i].getPath();
        MediaScannerConnection.scanFile(getContext(), paths, null, null);
    }

    // ---- reading files for Gemini and previews

    private void ffmpeg(List<String> args) throws Exception {
        engine();
        File packages = new File(getContext().getNoBackupFilesDir(), "youtubedl-android/packages");
        List<String> command = new ArrayList<>(Arrays.asList(getContext().getApplicationInfo().nativeLibraryDir + "/libffmpeg.so", "-hide_banner", "-loglevel", "error", "-nostdin", "-y"));
        command.addAll(args);
        ProcessBuilder builder = new ProcessBuilder(command).redirectErrorStream(true);
        builder.environment().put("LD_LIBRARY_PATH", packages + "/python/usr/lib:" + packages + "/ffmpeg/usr/lib");
        Process process = builder.start();
        String said = text(process.getInputStream());
        if (!process.waitFor(5, TimeUnit.MINUTES)) { process.destroyForcibly(); throw new IOException("ffmpeg timed out"); }
        if (process.exitValue() != 0) throw new IOException("ffmpeg: " + said);
    }

    private File workFile(String ending) throws IOException {
        File folder = new File(cache(), "work");
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("no space");
        return new File(folder, UUID.randomUUID() + ending);
    }

    private static String base64(byte[] bytes) { return Base64.encodeToString(bytes, Base64.NO_WRAP); }

    @PluginMethod
    public void sound(PluginCall call) {
        work(call, () -> {
            File file = readable(call);
            if (!has(file, MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO)) { call.resolve(new JSObject().put("data", "")); return; }
            File out = workFile(".mp3");
            try {
                ffmpeg(Arrays.asList("-ss", String.valueOf(call.getInt("from", 0)), "-t", String.valueOf(call.getInt("seconds", 60)), "-i", file.getPath(),
                    "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k", out.getPath()));
                call.resolve(new JSObject().put("data", base64(Files.bytes(out))));
            } finally {
                out.delete();
            }
        });
    }

    @PluginMethod
    public void frames(PluginCall call) {
        work(call, () -> {
            File file = readable(call);
            JSArray at = call.getArray("at");
            JSArray frames = new JSArray();
            for (int i = 0; i < at.length(); i++) {
                File out = workFile(".jpg");
                try {
                    ffmpeg(Arrays.asList("-ss", String.valueOf(at.getDouble(i)), "-i", file.getPath(), "-frames:v", "1", "-vf", "scale='min(" + call.getInt("width", 768) + ",iw)':-2", "-q:v", "4", out.getPath()));
                    // Asking for a moment after the last picture gives no file, which is fine.
                    if (out.length() > 0) frames.put(new JSObject().put("at", at.getDouble(i)).put("data", base64(Files.bytes(out))));
                } finally {
                    out.delete();
                }
            }
            call.resolve(new JSObject().put("frames", frames));
        });
    }

    @PluginMethod
    public void read(PluginCall call) {
        work(call, () -> {
            File file = readable(call);
            Integer width = call.getInt("width");
            if (width == null && file.length() > 40L * 1024 * 1024) throw new IOException("File is too large");
            call.resolve(new JSObject().put("data", base64(width == null ? Files.bytes(file) : small(file, width))));
        });
    }

    @PluginMethod
    public void picture(PluginCall call) {
        work(call, () -> {
            File file = workFile(".img");
            try {
                Files.fetch(call.getString("url", ""), file, 30L * 1024 * 1024, null);
                call.resolve(new JSObject().put("data", base64(small(file, 480))));
            } finally {
                file.delete();
            }
        });
    }

    static byte[] small(File file, int width) throws IOException {
        Bitmap picture;
        if (Build.VERSION.SDK_INT >= 28) {
            // Also turns photos the right way up and reads HEIC.
            picture = ImageDecoder.decodeBitmap(ImageDecoder.createSource(file), (decoder, info, source) -> {
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                int full = info.getSize().getWidth();
                if (full > width) decoder.setTargetSize(width, Math.max(1, Math.round(info.getSize().getHeight() * (width / (float) full))));
            });
        } else {
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(file.getPath(), options);
            options.inSampleSize = Math.max(1, options.outWidth / width);
            options.inJustDecodeBounds = false;
            picture = BitmapFactory.decodeFile(file.getPath(), options);
        }
        if (picture == null) throw new IOException("Not a picture");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        picture.compress(Bitmap.CompressFormat.JPEG, 82, out);
        return out.toByteArray();
    }

    private static boolean has(File file, int what) throws IOException { return "yes".equals(about(file, what)); }

    private static String about(File file, int what) throws IOException {
        MediaMetadataRetriever reader = new MediaMetadataRetriever();
        try {
            reader.setDataSource(file.getPath());
            return reader.extractMetadata(what);
        } catch (RuntimeException e) {
            return null;
        } finally {
            reader.release();
        }
    }

    @PluginMethod
    public void length(PluginCall call) {
        work(call, () -> {
            String length = about(readable(call), MediaMetadataRetriever.METADATA_KEY_DURATION);
            call.resolve(new JSObject().put("seconds", length == null ? 0 : Long.parseLong(length) / 1000));
        });
    }

    // ---- files from other apps

    @PluginMethod
    public void pick(PluginCall call) {
        if (!Own.allowed(getContext())) {
            Own.ask(getActivity());
            call.reject("Allow Ryuu access to your files, then tap + again. It lets Ryuu use them where they are, without a copy.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(call, intent, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        List<Uri> uris = new ArrayList<>();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            ClipData several = data.getClipData();
            if (several != null) for (int i = 0; i < several.getItemCount(); i++) uris.add(several.getItemAt(i).getUri());
            else if (data.getData() != null) uris.add(data.getData());
        }
        work(call, () -> call.resolve(new JSObject().put("files", bringIn(getContext(), uris))));
    }

    /**
     * Notes where files from other apps are. Only what has no place of its own on this phone,
     * such as a photo that is still in the cloud, is fetched, and becomes the one file there is.
     */
    static JSArray bringIn(Context context, List<Uri> uris) {
        JSArray all = new JSArray();
        for (Uri uri : uris) {
            // Another app must not be able to make Ryuu read its own private files.
            if (!"content".equals(uri.getScheme()) || (context.getPackageName() + ".fileprovider").equals(uri.getAuthority())) continue;
            try {
                String name = null;
                try (Cursor row = context.getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                    if (row != null && row.moveToFirst()) name = row.getString(0);
                }
                String type = context.getContentResolver().getType(uri);
                name = name == null ? "file" : name.replaceAll("[/\\\\\\x00-\\x1f]", "_");
                if (!name.contains(".") && type != null && MimeTypeMap.getSingleton().getExtensionFromMimeType(type) != null) name += "." + MimeTypeMap.getSingleton().getExtensionFromMimeType(type);
                String mime = type == null || type.contains("*") ? mime(name) : type;
                File original = Own.find(context, uri);
                if (original != null) {
                    all.put(new JSObject().put("temp", "").put("linked", Own.LINKED + original.getPath()).put("name", original.getName())
                        .put("mime", mime).put("size", original.length()).put("hash", Files.hash(original)));
                    continue;
                }
                File folder = jobFolder(context);
                File file = Files.inside(folder, name);
                try (InputStream in = context.getContentResolver().openInputStream(uri); OutputStream out = new FileOutputStream(file)) {
                    if (in == null) throw new IOException("empty");
                    Files.copy(in, out, 0, MOST, null);
                }
                all.put(new JSObject().put("temp", folder.getName() + "/" + file.getName()).put("name", file.getName())
                    .put("mime", mime).put("size", file.length()).put("hash", Files.hash(file)));
            } catch (Exception e) {
                Log.w(TAG, "Could not read a shared file", e);
            }
        }
        return all;
    }

    // ---- opening and sharing

    private Uri outside(File file) { return FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file); }

    @PluginMethod
    public void open(PluginCall call) {
        try {
            File file = readable(call);
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(outside(file), mime(file.getName())).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No app on this phone opens this kind of file.");
        } catch (Exception e) {
            call.reject("The file could not be opened.");
        }
    }

    @PluginMethod
    public void share(PluginCall call) {
        try {
            ArrayList<Uri> uris = new ArrayList<>();
            String type = null;
            for (String path : strings(call.getArray("paths"))) {
                File file = readable(path);
                uris.add(outside(file));
                type = type == null || type.equals(mime(file.getName())) ? mime(file.getName()) : "*/*";
            }
            Intent send = new Intent(uris.size() > 1 ? Intent.ACTION_SEND_MULTIPLE : Intent.ACTION_SEND).setType(type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (uris.size() > 1) send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            else send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            getActivity().startActivity(Intent.createChooser(send, null));
            call.resolve();
        } catch (Exception e) {
            call.reject("The file could not be shared.");
        }
    }

    @PluginMethod
    public void address(PluginCall call) {
        try {
            call.resolve(new JSObject().put("url", getBridge().getLocalUrl() + Bridge.CAPACITOR_FILE_START + Uri.encode(readable(call).getPath(), "/")));
        } catch (IOException e) {
            call.reject(e.getMessage());
        }
    }

    // ---- Gemini

    @PluginMethod
    public void keySaved(PluginCall call) { work(call, () -> call.resolve(new JSObject().put("saved", !secret.get().isEmpty()))); }

    @PluginMethod
    public void keySet(PluginCall call) {
        work(call, () -> {
            secret.set(call.getString("value", "").trim());
            call.resolve();
        });
    }

    @PluginMethod
    public void gemini(PluginCall call) {
        work(call, () -> {
            byte[] body = call.getString("body", "").getBytes(StandardCharsets.UTF_8);
            HttpURLConnection web = (HttpURLConnection) new URL(GEMINI).openConnection();
            try {
                web.setConnectTimeout(20_000);
                web.setReadTimeout(call.getInt("seconds", 150) * 1000);
                web.setDoOutput(true);
                web.setFixedLengthStreamingMode(body.length);
                web.setRequestProperty("Content-Type", "application/json");
                web.setRequestProperty("Api-Revision", "2026-05-20");
                web.setRequestProperty("x-goog-api-key", secret.get());
                try (OutputStream out = web.getOutputStream()) { out.write(body); }
                int status = web.getResponseCode();
                call.resolve(new JSObject().put("status", status).put("text", text(status < 400 ? web.getInputStream() : web.getErrorStream())));
            } catch (java.net.SocketTimeoutException e) {
                call.resolve(new JSObject().put("status", 504).put("text", ""));
            } catch (IOException e) {
                call.resolve(new JSObject().put("status", 0).put("text", ""));
            } finally {
                web.disconnect();
            }
        });
    }

    // ---- the app itself

    @PluginMethod
    public void updateEngine(PluginCall call) {
        work(call, () -> {
            YoutubeDL engine = engine();
            engine.updateYoutubeDL(getContext(), YoutubeDL.UpdateChannel._STABLE);
            String version = engine.versionName(getContext());
            call.resolve(new JSObject().put("version", version == null ? "" : version));
        });
    }

    @PluginMethod
    public void installUpdate(PluginCall call) {
        if (!getContext().getPackageManager().canRequestPackageInstalls()) {
            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName())));
            call.reject("Allow Ryuu to install apps, then tap Update again.");
            return;
        }
        work(call, () -> {
            String url = call.getString("url", "");
            String sha256 = call.getString("sha256", "");
            if (!url.startsWith("https://github.com/") || sha256.length() != 64) throw new IOException("This update cannot be checked, so it was not installed.");
            File folder = new File(cache(), "updates");
            if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("no space");
            File apk = new File(folder, "update.apk");
            Files.fetch(url, apk, 500L * 1024 * 1024, (done, total) -> { if (total > 0) progress("update", 100f * done / total); });
            if (!Files.hash(apk).equalsIgnoreCase(sha256)) {
                apk.delete();
                throw new IOException("The update did not arrive intact, so it was not installed.");
            }
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(outside(apk), "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
            call.resolve();
        });
    }

    @PluginMethod
    public void info(PluginCall call) {
        work(call, () -> call.resolve(new JSObject().put("version", getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName)
            .put("portable", false).put("folder", "Download/Ryuu")));
    }

    @PluginMethod
    public void chooseFolder(PluginCall call) { call.reject("On the phone, files are kept in Download/Ryuu."); }

    /** Shows, or with an empty text stops showing, that work is going on while another app is in front. */
    @PluginMethod
    public void busy(PluginCall call) {
        String text = call.getString("text", "");
        working = !text.isEmpty();
        if (!text.isEmpty()) WorkService.show(getContext(), text, headless == null && getBridge().getApp().isActive());
        else if (headless == null) {
            getContext().stopService(new Intent(getContext(), WorkService.class));
            WakeJob.done();
        }
        call.resolve();
    }

    /** What fills the screen now has another shape. */
    @PluginMethod
    public void turn(PluginCall call) {
        boolean wide = Boolean.TRUE.equals(call.getBoolean("wide"));
        getActivity().runOnUiThread(() -> FullScreen.turn(wide));
        call.resolve();
    }
}
