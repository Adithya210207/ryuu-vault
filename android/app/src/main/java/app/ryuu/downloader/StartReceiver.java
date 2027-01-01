package app.ryuu.downloader;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** After the phone was restarted or Ryuu was updated, the laptop link is there again if the user had it on. */
public class StartReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) { LinkService.start(context); }
}
