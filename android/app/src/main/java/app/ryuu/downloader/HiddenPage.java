package app.ryuu.downloader;

import android.annotation.SuppressLint;
import android.app.Presentation;
import android.content.Context;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.ImageReader;
import android.os.Handler;
import android.os.Looper;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.IOException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;

/**
 * A public Spotify list on a screen that exists only in memory. A page draws and scrolls only where it has a screen,
 * and this one is there while another app is in front or Ryuu is closed as well. Nothing of Ryuu's is in the page.
 */
final class HiddenPage {

    private static final int WIDTH = 1280;
    private static final int HEIGHT = 2400;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private final CompletableFuture<String> found = new CompletableFuture<>();
    private final String script;
    private ImageReader paper;
    private VirtualDisplay screen;
    private Presentation window;
    private WebView web;

    private HiddenPage(String script) { this.script = script; }

    static String read(Context context, String url, String script) throws Exception {
        if (!url.matches("https://open\\.spotify\\.com/(playlist|album)/[A-Za-z0-9]{10,40}")) throw new IOException("Not allowed");
        HiddenPage page = new HiddenPage(script);
        MAIN.post(() -> {
            try { page.show(context, url); } catch (RuntimeException e) { page.found.completeExceptionally(e); }
        });
        try {
            return page.found.get(10, TimeUnit.MINUTES);
        } finally {
            MAIN.post(page::close);
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void show(Context context, String url) {
        paper = ImageReader.newInstance(WIDTH, HEIGHT, PixelFormat.RGBA_8888, 2);
        // Every picture is thrown away at once, or the page would wait for room to draw the next one.
        paper.setOnImageAvailableListener((reader) -> { var image = reader.acquireLatestImage(); if (image != null) image.close(); }, MAIN);
        screen = context.getSystemService(DisplayManager.class).createVirtualDisplay("Ryuu list", WIDTH, HEIGHT, 160, paper.getSurface(), 0);
        window = new Presentation(context, screen.getDisplay());
        web = new WebView(window.getContext());
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setBlockNetworkImage(true);
        web.getSettings().setUseWideViewPort(true);
        // On a phone's page Spotify shows only a few songs and asks for its own app.
        web.getSettings().setUserAgentString("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                found.completeExceptionally(new IOException("The page stopped"));
                return true;
            }
        });
        window.setContentView(web);
        window.show();
        web.loadUrl(url);
        MAIN.postDelayed(this::step, 1000);
    }

    private void step() {
        if (web == null || found.isDone()) return;
        web.evaluateJavascript(script, (value) -> {
            try {
                // The answer comes as JSON: null while the page is still being read, a text in quotes at the end.
                if (value != null && value.startsWith("\"")) found.complete(new JSONArray("[" + value + "]").getString(0));
                else MAIN.postDelayed(this::step, 250);
            } catch (Exception e) { found.completeExceptionally(e); }
        });
    }

    private void close() {
        if (window != null) window.dismiss();
        if (web != null) web.destroy();
        if (screen != null) screen.release();
        if (paper != null) paper.close();
        web = null;
    }
}
