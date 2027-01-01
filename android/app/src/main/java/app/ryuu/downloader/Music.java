package app.ryuu.downloader;

import android.content.ComponentName;
import android.content.Context;
import android.net.Uri;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.google.common.util.concurrent.ListenableFuture;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The page's hand on the player service. Everything here runs on the main thread. */
final class Music implements Player.Listener {

    interface Tell { void state(JSObject state); }

    private final Context context;
    private final Tell tell;
    private ListenableFuture<MediaController> tie;
    private ExoPlayer heard;
    private int failed;

    Music(Context context, Tell tell) {
        this.context = context;
        this.tell = tell;
        // Music may still be playing from before this page was opened.
        if (PlayerService.player != null) tie(() -> {});
    }

    /** Starts the service, or joins the one that is there, and then does the work. */
    private void tie(Runnable then) {
        if (tie == null) tie = new MediaController.Builder(context, new SessionToken(context, new ComponentName(context, PlayerService.class))).buildAsync();
        tie.addListener(() -> {
            if (PlayerService.player == null) return;
            if (heard != PlayerService.player) {
                heard = PlayerService.player;
                heard.addListener(this);
            }
            then.run();
        }, ContextCompat.getMainExecutor(context));
    }

    /** The page is gone; the service stays as long as it plays. */
    void leave() {
        if (heard != null) heard.removeListener(this);
        heard = null;
        if (tie != null) MediaController.releaseFuture(tie);
        tie = null;
    }

    static File picture(Context context, String id) { return new File(new File(context.getCacheDir(), "covers"), id.replaceAll("[^\\w-]", "") + ".jpg"); }

    static void keepPicture(Context context, String id, String data) throws IOException {
        File file = picture(context, id);
        File folder = file.getParentFile();
        if (folder != null && !folder.isDirectory() && !folder.mkdirs()) return;
        try (OutputStream out = new FileOutputStream(file)) { out.write(Base64.decode(data, Base64.DEFAULT)); }
    }

    private MediaItem item(JSONObject song) throws JSONException, IOException {
        String id = song.getString("id");
        return new MediaItem.Builder().setMediaId(id).setUri(Uri.fromFile(RyuuPlugin.readable(song.getString("path"))))
            .setMediaMetadata(new MediaMetadata.Builder().setTitle(song.optString("title")).setArtist(song.optString("artist"))
                .setArtworkUri(Uri.fromFile(picture(context, id))).setIsPlayable(true).setIsBrowsable(false).build()).build();
    }

    void play(JSONArray songs, int index, boolean shuffle, String loop) throws JSONException, IOException {
        List<MediaItem> items = new ArrayList<>();
        for (int i = 0; i < songs.length(); i++) items.add(item(songs.getJSONObject(i)));
        failed = 0;
        tie(() -> {
            heard.setShuffleModeEnabled(shuffle);
            loop(loop);
            heard.setMediaItems(items, Math.max(0, Math.min(index, items.size() - 1)), 0);
            heard.prepare();
            heard.play();
        });
    }

    private void loop(String how) { heard.setRepeatMode("one".equals(how) ? Player.REPEAT_MODE_ONE : "all".equals(how) ? Player.REPEAT_MODE_ALL : Player.REPEAT_MODE_OFF); }

    void act(String what, JSObject value) {
        if (heard == null) return;
        switch (what) {
            case "play":
                if (heard.getPlaybackState() == Player.STATE_ENDED) heard.seekToDefaultPosition(0);
                if (heard.getPlaybackState() == Player.STATE_IDLE) heard.prepare();
                heard.play();
                break;
            case "pause": heard.pause(); break;
            // The buttons always go to another song, also while one song is on repeat.
            case "next": skip(true); break;
            case "previous": if (heard.getCurrentPosition() > 4000) heard.seekTo(0); else skip(false); break;
            case "jump": heard.seekToDefaultPosition(Math.max(0, Math.min(value.optInt("value"), heard.getMediaItemCount() - 1))); heard.play(); break;
            case "seek": heard.seekTo((long) (value.optDouble("value", 0) * 1000)); break;
            case "shuffle": heard.setShuffleModeEnabled(value.optBoolean("value")); break;
            case "loop": loop(value.optString("value")); break;
            case "sleep": PlayerService.sleep(value.optInt("value")); break;
            case "stop": PlayerService.sleep(0); heard.stop(); heard.clearMediaItems(); break;
            default: return;
        }
        tell.state(state());
    }

    private void skip(boolean on) {
        int mode = heard.getRepeatMode();
        if (mode == Player.REPEAT_MODE_ONE) heard.setRepeatMode(Player.REPEAT_MODE_ALL);
        if (on) { if (heard.hasNextMediaItem()) heard.seekToNextMediaItem(); } else if (heard.hasPreviousMediaItem()) heard.seekToPreviousMediaItem(); else heard.seekTo(0);
        heard.setRepeatMode(mode);
    }

    /** A song was given another theme or name while it waits or plays. */
    void moved(JSONObject song) throws JSONException, IOException {
        if (heard == null) return;
        MediaItem now = item(song);
        for (int i = 0; i < heard.getMediaItemCount(); i++) {
            if (!heard.getMediaItemAt(i).mediaId.equals(now.mediaId)) continue;
            long at = i == heard.getCurrentMediaItemIndex() ? heard.getCurrentPosition() : -1;
            heard.replaceMediaItem(i, now);
            if (at >= 0) heard.seekTo(i, at);
        }
    }

    /** Songs that were deleted are not played any more. */
    void dropped(String id) {
        if (heard == null) return;
        for (int i = heard.getMediaItemCount() - 1; i >= 0; i--) if (heard.getMediaItemAt(i).mediaId.equals(id)) heard.removeMediaItem(i);
    }

    JSObject state() {
        JSObject state = new JSObject();
        ExoPlayer now = heard;
        if (now == null || now.getMediaItemCount() == 0) return state.put("songs", new JSArray()).put("index", 0).put("playing", false).put("at", 0).put("length", 0).put("shuffle", false).put("loop", "off").put("sleep", 0);
        JSArray songs = new JSArray();
        for (int i = 0; i < now.getMediaItemCount(); i++) songs.put(now.getMediaItemAt(i).mediaId);
        long length = now.getDuration();
        return state.put("songs", songs).put("index", now.getCurrentMediaItemIndex()).put("playing", now.getPlayWhenReady() && now.getPlaybackState() != Player.STATE_ENDED && now.getPlaybackState() != Player.STATE_IDLE)
            .put("at", now.getCurrentPosition() / 1000.0).put("length", length > 0 ? length / 1000.0 : 0).put("shuffle", now.getShuffleModeEnabled())
            .put("sleep", PlayerService.sleepAt).put("loop", now.getRepeatMode() == Player.REPEAT_MODE_ONE ? "one" : now.getRepeatMode() == Player.REPEAT_MODE_ALL ? "all" : "off");
    }

    @Override
    public void onEvents(Player player, Player.Events events) {
        if (events.containsAny(Player.EVENT_MEDIA_ITEM_TRANSITION, Player.EVENT_PLAY_WHEN_READY_CHANGED, Player.EVENT_PLAYBACK_STATE_CHANGED, Player.EVENT_POSITION_DISCONTINUITY,
            Player.EVENT_TIMELINE_CHANGED, Player.EVENT_REPEAT_MODE_CHANGED, Player.EVENT_SHUFFLE_MODE_ENABLED_CHANGED)) tell.state(state());
        if (events.contains(Player.EVENT_IS_PLAYING_CHANGED) && player.isPlaying()) failed = 0;
    }

    /** One missing or broken file does not end the music, but if none can be played it stops. */
    @Override
    public void onPlayerError(PlaybackException error) {
        if (heard == null) return;
        JSObject state = state().put("problem", "That song could not be played.");
        if (++failed < heard.getMediaItemCount() && heard.hasNextMediaItem()) {
            skip(true);
            heard.prepare();
        } else {
            heard.pause();
        }
        tell.state(state);
    }
}
