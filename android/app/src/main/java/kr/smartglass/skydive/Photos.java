package kr.smartglass.skydive;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.ContentObserver;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Handler;
import android.os.HandlerThread;
import android.provider.MediaStore;
import android.provider.MediaStore.Files.FileColumns;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

/** Watches the folder where the Hi Rokid app puts what the glasses took, and sends new photos and videos to the laptop. Older ones stay here. */
final class Photos {
    private static final String FOLDER = "Download/Hi Rokid/";
    private static final int EDGE = 1568, FRAMES = 6;
    private static final Pattern TAKEN = Pattern.compile("(20\\d{6})[-_](\\d{6})");
    interface Server { String base(); }

    /** Turns 16 kHz mono sound into text and calls back with it, or with null when that failed. */
    interface Writer { void write(byte[] pcm, java.util.function.Consumer<String> result); }

    private final Writer writer; private final ContentResolver files; private final SharedPreferences prefs; private final Server server;
    private final HandlerThread thread = new HandlerThread("photos"); private final Handler worker; private final ContentObserver observer;
    private final Runnable scan = this::scan;

    Photos(Context context, Server server, Writer writer) {
        this.server = server; this.writer = writer; files = context.getContentResolver(); prefs = context.getSharedPreferences("photos", Context.MODE_PRIVATE);
        if (!prefs.contains("since")) prefs.edit().putLong("since", System.currentTimeMillis()).apply();
        thread.start(); worker = new Handler(thread.getLooper());
        observer = new ContentObserver(worker) { @Override public void onChange(boolean self) { soon(1500); } };
        files.registerContentObserver(MediaStore.Files.getContentUri("external"), true, observer); soon(0);
    }
    void soon(long ms) { worker.removeCallbacks(scan); worker.postDelayed(scan, ms); }
    void close() { files.unregisterContentObserver(observer); thread.quitSafely(); }

    private record Item(Uri uri, String id, boolean video, String extension, long at, long size) { }

    private void scan() {
        String base = server.base(); if (base == null) { soon(5000); return; }
        Set<String> sent = new HashSet<>(prefs.getStringSet("sent", Set.of())); long since = prefs.getLong("since", 0); List<Item> items = new ArrayList<>();
        try (Cursor c = files.query(MediaStore.Files.getContentUri("external"), new String[] { FileColumns._ID, FileColumns.DISPLAY_NAME, FileColumns.MIME_TYPE, FileColumns.SIZE, FileColumns.DATE_ADDED },
                FileColumns.RELATIVE_PATH + "=? AND " + FileColumns.MEDIA_TYPE + " IN (1,3)", new String[] { FOLDER }, FileColumns.DATE_ADDED)) {
            while (c != null && c.moveToNext()) {
                String name = c.getString(1), mime = c.getString(2); long at = c.getLong(4) * 1000; Matcher m = TAKEN.matcher(name); boolean video = mime.startsWith("video/");
                if (m.find()) try { at = new SimpleDateFormat("yyyyMMddHHmmss", Locale.US).parse(m.group(1) + m.group(2)).getTime(); } catch (java.text.ParseException ignored) { }
                String ext = video ? "mp4" : "image/png".equals(mime) ? "png" : "jpg", id = name.replaceAll("\\.[^.]*$", "").replaceAll("[^A-Za-z0-9_-]", "-"); id = id.substring(0, Math.min(80, id.length()));
                if (at < since || sent.contains(id) || !id.matches("[A-Za-z0-9].*")) continue;
                items.add(new Item(ContentUris.withAppendedId(video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI, c.getLong(0)), id, video, ext, at, c.getLong(3)));
            }
        } catch (SecurityException e) { Log.w(Ears.TAG, "photos not allowed"); return; }
        for (Item i : items) {
            try { send(base, i); sent.add(i.id); prefs.edit().putStringSet("sent", new HashSet<>(sent)).apply(); Log.i(Ears.TAG, "sent " + i.id); if (i.video) speech(base, i); }
            catch (Exception e) { Log.w(Ears.TAG, "not sent " + i.id + ": " + e); soon(10_000); return; } // still being written, or the laptop is away
        }
    }
    private void send(String base, Item i) throws Exception {
        List<Bitmap> looks = new ArrayList<>();
        if (!i.video) looks.add(ImageDecoder.decodeBitmap(ImageDecoder.createSource(files, i.uri), (d, info, s) -> { double k = Math.min(1, EDGE / (double) Math.max(info.getSize().getWidth(), info.getSize().getHeight())); d.setTargetSize((int) Math.max(1, info.getSize().getWidth() * k), (int) Math.max(1, info.getSize().getHeight() * k)); d.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE); }));
        else try (MediaMetadataRetriever r = new MediaMetadataRetriever(); var fd = files.openFileDescriptor(i.uri, "r")) {
            r.setDataSource(fd.getFileDescriptor()); long us = Long.parseLong(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)) * 1000;
            for (int n = 0; n < FRAMES; n++) { Bitmap b = r.getScaledFrameAtTime(us * (2 * n + 1) / (2 * FRAMES), MediaMetadataRetriever.OPTION_CLOSEST, EDGE, EDGE); if (b != null) looks.add(b); }
        }
        if (looks.isEmpty()) throw new IOException("no picture");
        String at = base + "/api/media/" + i.id + "/";
        for (int n = 0; n < looks.size(); n++) { ByteArrayOutputStream o = new ByteArrayOutputStream(); looks.get(n).compress(Bitmap.CompressFormat.JPEG, 88, o); byte[] b = o.toByteArray(); request("PUT", at + "look-" + (n + 1) + ".jpg", "image/jpeg", b.length, out -> out.write(b)); }
        request("PUT", at + "original." + i.extension, "application/octet-stream", i.size, out -> { try (InputStream in = files.openInputStream(i.uri)) { in.transferTo(out); } });
        SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US); iso.setTimeZone(TimeZone.getTimeZone("UTC"));
        byte[] body = new JSONObject().put("id", i.id).put("kind", i.video ? "video" : "photo").put("at", iso.format(new Date(i.at))).toString().getBytes("UTF-8");
        request("POST", base + "/api/media", "application/json", body.length, out -> out.write(body));
    }
    /** The words in a video follow after the pictures: a failure here never holds up the next photo. */
    private void speech(String base, Item i) {
        try {
            byte[] pcm; try (var fd = files.openFileDescriptor(i.uri, "r")) { pcm = Sound.of(fd.getFileDescriptor()); }
            var done = new java.util.concurrent.CompletableFuture<String>(); if (pcm == null) done.complete(""); else writer.write(pcm, done::complete);
            String text = done.get(pcm == null ? 1 : pcm.length / 32_000 + 60, java.util.concurrent.TimeUnit.SECONDS); byte[] body = new JSONObject().put("text", text == null ? JSONObject.NULL : text).toString().getBytes("UTF-8");
            request("POST", base + "/api/media/" + i.id + "/speech", "application/json", body.length, out -> out.write(body));
        } catch (Exception e) { Log.w(Ears.TAG, "speech of " + i.id + ": " + e); }
    }
    private interface Body { void to(OutputStream out) throws IOException; }
    private static void request(String method, String url, String type, long length, Body body) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setRequestMethod(method); c.setConnectTimeout(5000); c.setReadTimeout(60_000); c.setDoOutput(true); c.setFixedLengthStreamingMode(length); c.setRequestProperty("Content-Type", type);
            try (OutputStream out = c.getOutputStream()) { body.to(out); }
            if (c.getResponseCode() != 200) throw new IOException("answer " + c.getResponseCode());
        } finally { c.disconnect(); }
    }
}
