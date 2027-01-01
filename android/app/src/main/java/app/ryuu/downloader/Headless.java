package app.ryuu.downloader;

import android.annotation.SuppressLint;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.lang.reflect.Method;
import java.util.Map;
import org.json.JSONObject;

/**
 * Runs the same page as the app, without a screen, so shared files are saved and sorted while Ryuu is closed.
 * It has the same address as the page in the app and so the same saved list. Only one of the two is ever at work.
 */
final class Headless {

    private static final String HOME = "https://localhost/";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static Headless live;

    final Context context;
    private final RyuuPlugin plugin = new RyuuPlugin();
    private WebView web;
    private volatile boolean closing;

    private Headless(Context context) { this.context = context.getApplicationContext(); }

    /** A page that starts looks at everything by itself; one that is already there is told what is new. */
    static void start(Context context, String event) {
        MAIN.post(() -> {
            if (live != null) { live.event(event, new JSObject()); return; }
            live = new Headless(context);
            live.show();
        });
    }

    static void stop() {
        MAIN.post(() -> {
            Headless old = live;
            live = null;
            if (old == null) return;
            // No new work from here on; a moment is left for the last change to be written to the list.
            old.closing = true;
            MAIN.postDelayed(() -> old.web.destroy(), 1000);
        });
    }

    @SuppressLint({ "SetJavaScriptEnabled", "AddJavascriptInterface" })
    private void show() {
        plugin.loadFor(this);
        web = new WebView(context);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.addJavascriptInterface(this, "ryuuHeadless");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (!url.startsWith(HOME)) return null;
                String path = request.getUrl().getPath();
                if (path == null || path.equals("/")) path = "/index.html";
                String ending = path.substring(path.lastIndexOf('.') + 1);
                String type = ending.equals("js") ? "text/javascript" : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ending);
                try {
                    return new WebResourceResponse(type, "utf-8", context.getAssets().open("public" + path));
                } catch (IOException e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", Map.of(), new ByteArrayInputStream(new byte[0]));
                }
            }

            /** Nothing but Ryuu's own page is ever opened here. */
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
        });
        web.loadUrl(HOME);
    }

    private void script(String code) { MAIN.post(() -> { if (!closing) web.evaluateJavascript(code, null); }); }

    void event(String name, JSObject data) { script("window.ryuuEvent?.(" + JSONObject.quote(name) + "," + data + ")"); }

    private void answer(String id, boolean good, String value) { script("window.ryuuAnswer(" + JSONObject.quote(id) + "," + good + "," + value + ")"); }

    @JavascriptInterface
    public void call(String id, String name, String options) {
        if (closing) return;
        try {
            Method method = RyuuPlugin.class.getMethod(name, PluginCall.class);
            if (method.getAnnotation(PluginMethod.class) == null) throw new NoSuchMethodException(name);
            method.invoke(plugin, new PluginCall(null, "Ryuu", id, name, new JSObject(options)) {
                @Override
                public void resolve(JSObject data) { answer(id, true, data.toString()); }

                @Override
                public void resolve() { answer(id, true, "undefined"); }

                @Override
                public void reject(String message, String code, Exception e, JSObject data) { answer(id, false, JSONObject.quote(message)); }
            });
        } catch (Exception e) {
            Log.w("Ryuu", name + " failed", e);
            answer(id, false, JSONObject.quote(String.valueOf(e.getMessage())));
        }
    }
}
