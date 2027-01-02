package app.ryuu.downloader;

import android.app.Activity;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;

/** Lets a video fill the whole screen. Capacitor itself closes full screen again at once. */
final class FullScreen extends BridgeWebChromeClient {

    /** The one in use, for the page to say what it shows. */
    private static FullScreen here;

    private final Bridge bridge;
    private FrameLayout shown;
    private CustomViewCallback ended;
    private int before;

    FullScreen(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
        here = this;
    }

    /** A wide video is turned to fill the screen; a tall one, such as a reel, and a photo stay upright. */
    static void turn(boolean wide) {
        if (here == null || here.shown == null) return;
        here.bridge.getActivity().setRequestedOrientation(wide ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : here.before);
    }

    @Override
    public void onShowCustomView(View view, CustomViewCallback callback) {
        if (shown != null) { callback.onCustomViewHidden(); return; }
        Activity activity = bridge.getActivity();
        shown = new FrameLayout(activity);
        shown.setBackgroundColor(Color.BLACK);
        shown.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ended = callback;
        before = activity.getRequestedOrientation();
        ((ViewGroup) activity.getWindow().getDecorView()).addView(shown, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        activity.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(activity.getWindow(), shown);
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(WindowInsetsCompat.Type.systemBars());
        // The page only knows that it is in full screen a moment after this call.
        bridge.getWebView().postDelayed(() -> bridge.getWebView().evaluateJavascript("(() => { const f = document.fullscreenElement, v = f && (f.matches('video') ? f : f.querySelector('video')); return !!v && v.videoWidth > v.videoHeight })()", (wide) -> {
            if ("true".equals(wide)) turn(true);
        }), 250);
    }

    @Override
    public void onHideCustomView() {
        if (shown == null) return;
        Activity activity = bridge.getActivity();
        WindowCompat.getInsetsController(activity.getWindow(), shown).show(WindowInsetsCompat.Type.systemBars());
        ((ViewGroup) activity.getWindow().getDecorView()).removeView(shown);
        shown.removeAllViews();
        shown = null;
        activity.getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        activity.setRequestedOrientation(before);
        ended.onCustomViewHidden();
        ended = null;
    }
}
