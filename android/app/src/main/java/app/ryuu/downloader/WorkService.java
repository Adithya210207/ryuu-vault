package app.ryuu.downloader;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;
import android.widget.Toast;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Shows Android that Ryuu is working, so it is not stopped while another app is in front, and takes in what is shared. */
public class WorkService extends Service {

    static final String SHARED = "app.ryuu.downloader.SHARED";
    static final String LINK = "link";
    private static final String TEXT = "text";
    private static final String CHANNEL = "saving";
    private static volatile boolean running;

    private final ExecutorService reader = Executors.newSingleThreadExecutor();

    static void show(Context context, String text, boolean inFront) {
        if (running) {
            context.getSystemService(NotificationManager.class).notify(1, note(context, text));
        } else if (inFront) {
            // Android only allows starting this while Ryuu is in front.
            try {
                ContextCompat.startForegroundService(context, new Intent(context, WorkService.class).putExtra(TEXT, text));
            } catch (IllegalStateException e) {
                Log.i("Ryuu", "Not shown as running", e);
            }
        }
    }

    private static Notification note(Context context, String text) {
        context.getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL, "Saving files", NotificationManager.IMPORTANCE_LOW));
        return new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("Ryuu Vault")
            .setContentText(text == null ? "Processing your file" : text)
            .setContentIntent(PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE))
            .setOngoing(true)
            .build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ServiceCompat.startForeground(this, 1, note(this, intent == null ? null : intent.getStringExtra(TEXT)), Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC : 0);
        running = true;
        if (intent != null && SHARED.equals(intent.getAction())) {
            String link = intent.getStringExtra(LINK);
            ClipData clip = intent.getClipData();
            reader.execute(() -> {
                if (link != null) {
                    RyuuPlugin.receive(getApplicationContext(), new JSObject().put("text", link));
                } else if (clip != null) {
                    List<Uri> files = new ArrayList<>();
                    for (int i = 0; i < clip.getItemCount(); i++) files.add(clip.getItemAt(i).getUri());
                    JSArray read = RyuuPlugin.bringIn(this, files);
                    if (read.length() < files.size()) new Handler(Looper.getMainLooper()).post(() -> Toast.makeText(getApplicationContext(), "Ryuu could not read " + (files.size() == 1 ? "that file" : "some of those files"), Toast.LENGTH_LONG).show());
                    RyuuPlugin.receive(getApplicationContext(), new JSObject().put("files", read));
                }
            });
        }
        return START_NOT_STICKY;
    }

    /** Android 15 and newer give this kind of work a daily time limit. */
    @Override
    public void onTimeout(int startId, int type) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        running = false;
        reader.shutdown();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
