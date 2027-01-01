package app.ryuu.downloader;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/** File and web helpers that know nothing about Android screens or Capacitor. */
final class Files {

    static final String AGENT = "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36";

    interface Progress { void at(long done, long total); }

    private Files() {}

    /** A path from the web page, kept strictly inside one folder. */
    static File inside(File root, String path) throws IOException {
        File file = new File(root, path).getCanonicalFile();
        if (path.isEmpty() || !file.getPath().startsWith(root.getCanonicalPath() + File.separator)) throw new IOException("Path outside the folder");
        return file;
    }

    static void copy(InputStream in, OutputStream out, long total, long limit, Progress progress) throws IOException {
        byte[] buffer = new byte[128 * 1024];
        long done = 0;
        for (int n; (n = in.read(buffer)) > 0; ) {
            out.write(buffer, 0, n);
            done += n;
            if (done > limit) throw new IOException("File is too large");
            if (progress != null) progress.at(done, total);
        }
    }

    static byte[] bytes(File file) throws IOException {
        try (InputStream in = new FileInputStream(file); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            copy(in, out, 0, Long.MAX_VALUE, null);
            return out.toByteArray();
        }
    }

    static String hash(File file) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buffer = new byte[128 * 1024];
            for (int n; (n = in.read(buffer)) > 0; ) sha.update(buffer, 0, n);
        }
        StringBuilder text = new StringBuilder();
        for (byte b : sha.digest()) text.append(String.format("%02x", b));
        return text.toString();
    }

    /** Renames, which takes no time and no space. Only between two drives is it copied, and then the old one goes. */
    static void place(File from, File to) throws IOException {
        File folder = to.getParentFile();
        if (folder != null && !folder.isDirectory() && !folder.mkdirs()) throw new IOException("Could not create the folder");
        if (to.exists()) throw new IOException("A file with this name already exists");
        if (from.renameTo(to)) return;
        // Under a temporary name first, so a half-written file never looks finished.
        File part = new File(folder, to.getName() + ".part");
        try {
            try (InputStream in = new FileInputStream(from); OutputStream out = new FileOutputStream(part)) {
                copy(in, out, 0, Long.MAX_VALUE, null);
            }
            if (part.length() != from.length()) throw new IOException("Could not copy the whole file");
            if (!part.renameTo(to)) throw new IOException("Could not name the file");
        } finally {
            if (part.exists()) part.delete();
        }
        if (!from.delete()) {
            // Never two: the one the user already had wins.
            to.delete();
            throw new IOException("Could not move the file");
        }
    }

    /** Removes folders that became empty, but never the library itself. */
    static void sweep(File folder, File root) {
        while (folder != null && !folder.equals(root) && folder.getPath().startsWith(root.getPath() + File.separator)) {
            String[] left = folder.list();
            if (left == null || left.length > 0 || !folder.delete()) return;
            folder = folder.getParentFile();
        }
    }

    static void clear(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) clear(child);
        file.delete();
    }

    /** Leftovers of work that was cut off. Newer ones may still be needed when Ryuu starts again. */
    static void clearOld(File folder) {
        File[] children = folder.listFiles();
        if (children != null) for (File child : children) if (System.currentTimeMillis() - child.lastModified() > 2L * 24 * 60 * 60 * 1000) clear(child);
    }

    static HttpURLConnection open(String address) throws IOException {
        URL url = new URL(address);
        for (int hop = 0; hop < 8; hop++) {
            if (!url.getProtocol().equals("https") && !url.getProtocol().equals("http")) throw new IOException("Unsupported URL");
            HttpURLConnection web = (HttpURLConnection) url.openConnection();
            web.setConnectTimeout(20_000);
            web.setReadTimeout(30_000);
            web.setInstanceFollowRedirects(false);
            web.setRequestProperty("User-Agent", AGENT);
            int status = web.getResponseCode();
            if (status == 200) return web;
            String next = web.getHeaderField("Location");
            web.disconnect();
            if (status < 300 || status > 399 || next == null) throw new IOException("HTTP " + status);
            url = new URL(url, next);
        }
        throw new IOException("Too many redirects");
    }

    static void fetch(String address, File to, long limit, Progress progress) throws IOException {
        HttpURLConnection web = open(address);
        try (InputStream in = web.getInputStream(); OutputStream out = new FileOutputStream(to)) {
            copy(in, out, web.getContentLengthLong(), limit, progress);
        } finally {
            web.disconnect();
        }
    }
}
