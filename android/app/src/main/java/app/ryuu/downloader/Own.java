package app.ryuu.downloader;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.Settings;
import android.system.Os;
import android.util.Log;
import androidx.core.content.ContextCompat;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/** The user's own files, which stay where they are: Ryuu keeps their address instead of a copy. */
final class Own {

    static final String LINKED = "linked:";

    private Own() {}

    /** Android lends a shared file only for a moment; reading it again later needs this. */
    static boolean allowed(Context context) {
        return Build.VERSION.SDK_INT >= 30 ? Environment.isExternalStorageManager()
            : ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    /** Opens Android's own screen for it. */
    static void ask(Activity activity) {
        if (Build.VERSION.SDK_INT >= 30) {
            activity.startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + activity.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } else {
            activity.requestPermissions(new String[] { Manifest.permission.WRITE_EXTERNAL_STORAGE }, 1);
        }
    }

    /** An address the page gives back. Only shared storage is ever reached this way, never an app's private space. */
    static File file(String path) throws IOException {
        File file = new File(path.substring(LINKED.length())).getCanonicalFile();
        if (!shared(file)) throw new IOException("Not a file in shared storage");
        return file;
    }

    private static boolean shared(File file) {
        String path = file.getPath();
        return path.matches("/storage/[^/]+/.+") && !path.startsWith("/storage/self/") && !path.matches("/storage/(emulated/\\d+|[^/]+)/Android/(data|obb)/.*");
    }

    /** Where the file behind another app's address really is, or null when it has no lasting place on this phone. */
    static File find(Context context, Uri uri) {
        if (!allowed(context)) return null;
        long size = -1;
        List<String> places = new ArrayList<>();
        try (ParcelFileDescriptor file = context.getContentResolver().openFileDescriptor(uri, "r")) {
            if (file != null) {
                size = file.getStatSize();
                places.add(Os.readlink("/proc/self/fd/" + file.getFd()));
            }
        } catch (Exception e) {
            Log.i("Ryuu", "No direct place for a shared file");
        }
        places.add(listed(context, uri));
        try {
            if (Build.VERSION.SDK_INT >= 29 && DocumentsContract.isDocumentUri(context, uri)) places.add(listed(context, MediaStore.getMediaUri(context, uri)));
        } catch (Exception e) {
            Log.i("Ryuu", "Not in the media list");
        }
        // Android's photo picker hides the place, but gives the same number as the media list.
        String last = uri.getLastPathSegment();
        if (MediaStore.AUTHORITY.equals(uri.getAuthority()) && last != null && last.matches("\\d+")) places.add(listed(context, MediaStore.Files.getContentUri("external", Long.parseLong(last))));
        for (String place : places) {
            if (place == null) continue;
            try {
                // The same storage goes by several names inside Android.
                File file = new File(place.replaceFirst("^(/mnt/user/\\d+|/mnt/pass_through/\\d+|/data/media)(?=/)", "/storage").replaceFirst("^/storage/(\\d+)/", "/storage/emulated/$1/")).getCanonicalFile();
                // Hidden and cache folders hold passing copies that other apps clear away.
                boolean passing = file.getPath().contains("/.") || file.getPath().matches("(?i).*/(cache|temp|tmp)/.*");
                if (shared(file) && !passing && file.isFile() && file.canRead() && (size < 0 || file.length() == size)) return file;
            } catch (IOException e) {
                Log.i("Ryuu", "Place not usable");
            }
        }
        return null;
    }

    private static String listed(Context context, Uri uri) {
        if (uri == null) return null;
        try (Cursor row = context.getContentResolver().query(uri, new String[] { MediaStore.MediaColumns.DATA }, null, null, null)) {
            return row != null && row.moveToFirst() ? row.getString(0) : null;
        } catch (RuntimeException e) {
            return null;
        }
    }
}
