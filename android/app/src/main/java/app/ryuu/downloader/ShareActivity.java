package app.ryuu.downloader;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.widget.Toast;
import androidx.core.content.ContextCompat;
import androidx.core.content.IntentCompat;
import java.util.ArrayList;
import java.util.List;

/** What the Share button in other apps opens: nothing to see, only a short message, and the user stays where they were. */
public class ShareActivity extends Activity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent intent = getIntent();
        List<Uri> files = new ArrayList<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            List<Uri> several = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (several != null) files.addAll(several);
        } else {
            Uri one = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (one != null) files.add(one);
        }
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        String message = "There is no file or link in that.";
        Intent work = new Intent(this, WorkService.class).setAction(WorkService.SHARED);
        if (!files.isEmpty() && !Own.allowed(this)) {
            // Needed once. Without it Ryuu would have to keep a copy of every file.
            if (Build.VERSION.SDK_INT >= 30) Own.ask(this); else startActivity(new Intent(this, MainActivity.class));
            work = null;
            message = "Allow Ryuu access to your files once, then share again.";
        } else if (!files.isEmpty()) {
            ClipData clip = ClipData.newRawUri(null, files.get(0));
            for (int i = 1; i < files.size(); i++) clip.addItem(new ClipData.Item(files.get(i)));
            // Lends the service this screen's permission to read these files.
            work.setClipData(clip);
            work.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            message = files.size() == 1 ? "Ryuu is processing your file" : "Ryuu is processing your " + files.size() + " files";
        } else if (text != null && text.matches("(?is).*(https?://|www\\.)\\S+.*")) {
            work.putExtra(WorkService.LINK, text);
            message = "Ryuu is processing your file";
        } else {
            work = null;
        }
        try {
            if (work != null) ContextCompat.startForegroundService(this, work);
        } catch (RuntimeException e) {
            message = "Ryuu could not read that file.";
        }
        Toast.makeText(getApplicationContext(), message, Toast.LENGTH_LONG).show();
        finish();
    }
}
