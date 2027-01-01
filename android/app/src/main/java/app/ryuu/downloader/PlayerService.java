package app.ryuu.downloader;

import android.app.PendingIntent;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

/**
 * Plays songs the way music apps do: with the screen off, while other apps are open, and with its buttons on the lock
 * screen, on headphones and in the car. Android keeps it going for as long as something plays.
 */
public class PlayerService extends MediaSessionService {

    /** The player, while there is one. Only used on the main thread. */
    static ExoPlayer player;
    private MediaSession session;

    /** When the music stops by itself: a time, -1 after this song, 0 never. It lives here, because the page may be gone by then. */
    static long sleepAt;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final Runnable QUIET = () -> { sleepAt = 0; if (player != null) player.pause(); };

    static void sleep(int minutes) {
        MAIN.removeCallbacks(QUIET);
        sleepAt = minutes > 0 ? System.currentTimeMillis() + minutes * 60_000L : minutes < 0 ? -1 : 0;
        if (player != null) player.setPauseAtEndOfMediaItems(minutes < 0);
        if (minutes > 0) MAIN.postDelayed(QUIET, minutes * 60_000L);
    }

    @Override
    @OptIn(markerClass = UnstableApi.class)
    public void onCreate() {
        super.onCreate();
        player = new ExoPlayer.Builder(this)
            // Goes quiet for a call or another app's sound, and when headphones are pulled out.
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_LOCAL)
            .build();
        player.addListener(new Player.Listener() {
            @Override
            public void onPlayWhenReadyChanged(boolean play, int reason) {
                if (!play && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM) sleep(0);
            }
        });
        session = new MediaSession.Builder(this, player)
            .setSessionActivity(PendingIntent.getActivity(this, 1, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE)).build();
    }

    @Nullable
    @Override
    public MediaSession onGetSession(MediaSession.ControllerInfo controller) { return session; }

    /** The app was swiped away: music that plays goes on, music that is paused is over. */
    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        if (player == null || !player.getPlayWhenReady() || player.getMediaItemCount() == 0) stopSelf();
    }

    @Override
    public void onDestroy() {
        sleep(0);
        session.release();
        player.release();
        player = null;
        super.onDestroy();
    }
}
