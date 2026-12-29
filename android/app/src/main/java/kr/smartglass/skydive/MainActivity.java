package kr.smartglass.skydive;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONObject;

/** The laptop's pages full screen, plus what a browser cannot do: the glasses microphone, spoken answers in the glasses, and their photos. */
public class MainActivity extends Activity {
    private static final String LOCAL = "http://localhost:8787"; // joined by "adb reverse"
    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView web; private Ears ears; private Photos photos; private TextToSpeech voice; private boolean voiceReady; private SharedPreferences prefs;
    private ValueCallback<Uri[]> picked; private volatile String base; private byte[] test;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved); prefs = getSharedPreferences("app", MODE_PRIVATE); settings(getIntent());
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this); web.setBackgroundColor(getColor(R.color.bg)); setContentView(web); web.setKeepScreenOn(true);
        web.getSettings().setJavaScriptEnabled(true); web.getSettings().setDomStorageEnabled(true); web.getSettings().setMediaPlaybackRequiresUserGesture(false); web.getSettings().setAllowFileAccess(false); web.getSettings().setAllowContentAccess(false);
        WebView.setWebContentsDebuggingEnabled(debuggable());
        web.addJavascriptInterface(new Bridge(), "Skydive");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return base == null || !r.getUrl().toString().startsWith(base + "/"); } // only our own pages get the microphone
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) { if (r.isForMainFrame()) away(); }
        });
        web.setWebChromeClient(new WebChromeClient() { // "STP 파일 열기": the tablet's own file picker
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> to, FileChooserParams how) {
                if (picked != null) picked.onReceiveValue(null); picked = to;
                try { startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), 2); } catch (Exception e) { picked = null; return false; } // the tablet knows no file type for .stp
                return true;
            }
        });
        web.setDownloadListener((url, agent, disposition, type, size) -> { if (base != null && url.startsWith(base + "/parts/")) new Thread(() -> download(url)).start(); });
        ears = new Ears(this, this::tell);
        voice = new TextToSpeech(this, status -> { voiceReady = status == TextToSpeech.SUCCESS && voice.setLanguage(Locale.KOREA) >= 0; });
        voice.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) { }
            @Override public void onDone(String id) { main.postDelayed(MainActivity.this::spoken, 250); }
            @Override public void onError(String id) { main.post(MainActivity.this::spoken); }
            @Override public void onStop(String id, boolean cut) { main.post(MainActivity.this::spoken); }
        });
        List<String> ask = new ArrayList<>();
        for (String p : new String[] { Manifest.permission.RECORD_AUDIO, Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO }) if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) ask.add(p);
        if (ask.isEmpty()) begin(); else requestPermissions(ask.toArray(new String[0]), 1);
    }
    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) { begin(); }
    private void begin() { if (photos == null) photos = new Photos(this, () -> base, (pcm, result) -> main.post(() -> ears.transcribe(pcm, result))); away(); }
    @Override protected void onActivityResult(int code, int result, Intent data) { if (code == 2 && picked != null) { picked.onReceiveValue(result == RESULT_OK && data != null && data.getData() != null ? new Uri[] { data.getData() } : null); picked = null; } }
    private boolean debuggable() { return (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0; }

    /** adb shell am start -n kr.smartglass.skydive/.MainActivity --es server https://... : the address used when the laptop is not joined by adb. */
    private void settings(Intent i) {
        String server = i.getStringExtra("server"); if (server != null && server.matches("https://[A-Za-z0-9.-]+")) prefs.edit().putString("server", server).apply();
        String film = i.getStringExtra("film"); if (film != null && debuggable() && ears != null && film.matches("[a-z0-9]+\\.(mp4|m4a)")) new Thread(() -> { // tries the reading of a video without sending anything
            try (java.io.FileInputStream in = new java.io.FileInputStream(new File(getExternalFilesDir(null), film))) { byte[] b = Sound.of(in.getFD()); android.util.Log.i(Ears.TAG, "film " + (b == null ? "without sound" : b.length / 32_000 + " s")); if (b != null) main.post(() -> ears.transcribe(b, t -> android.util.Log.i(Ears.TAG, "film said: " + t))); } catch (Exception e) { android.util.Log.w(Ears.TAG, "film", e); }
        }).start();
        String pcm = i.getStringExtra("test"); if (pcm != null && debuggable() && pcm.matches("[a-z0-9]+\\.pcm")) try { test = Files.readAllBytes(new File(getExternalFilesDir(null), pcm).toPath()); } catch (Exception ignored) { test = null; }
    }
    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); settings(i); }
    @Override public void onWindowFocusChanged(boolean on) { super.onWindowFocusChanged(on); if (on) { WindowInsetsController c = getWindow().getInsetsController(); c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE); c.hide(WindowInsets.Type.systemBars()); } }
    @Override protected void onResume() { super.onResume(); web.onResume(); if (photos != null) photos.soon(0); }
    @Override protected void onPause() { super.onPause(); web.onPause(); voice.stop(); ears.abort(); ears.close(); } // out of sight: the microphone is off
    @Override protected void onDestroy() { super.onDestroy(); main.removeCallbacksAndMessages(null); ears.close(); voice.shutdown(); if (photos != null) photos.close(); web.destroy(); }
    @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }

    /** Looks for the laptop until it answers, then opens the page. */
    private void away() {
        base = null; web.loadData("<meta name=viewport content='width=device-width'><body style='background:#16181a;color:#f2f3f1;font:20px sans-serif;display:grid;place-content:center;height:90vh;text-align:center'>노트북을 찾는 중입니다.<br>노트북이 켜져 있고 서버가 실행 중인지 확인해 주세요.", "text/html; charset=utf-8", null); find();
    }
    private void find() {
        new Thread(() -> {
            for (String s : new String[] { LOCAL, prefs.getString("server", null) }) if (s != null && base == null) try {
                HttpURLConnection c = (HttpURLConnection) new URL(s + "/api/state").openConnection(); c.setConnectTimeout(3000); c.setReadTimeout(5000); boolean ok = c.getResponseCode() == 200; c.disconnect();
                if (ok) { base = s; main.post(() -> { web.loadUrl(s + "/app"); web.clearHistory(); if (photos != null) photos.soon(0); }); return; }
            } catch (Exception ignored) { }
            main.postDelayed(this::find, 3000);
        }).start();
    }
    private void tell(int id, String type, String value) { web.evaluateJavascript("window.skydiveEvent?.(" + id + "," + JSONObject.quote(type) + "," + JSONObject.quote(value) + ")", null); }
    private void spoken() { ears.mute(false); tell(0, "spoken", ""); }
    private void download(String url) {
        String name = "part-" + url.replaceAll("^.*/parts/(\\d+)/program(-2)?\\.nc$", "$1$2") + ".nc", said = "내려받지 못했습니다";
        try {
            ContentValues v = new ContentValues(); v.put(MediaStore.Downloads.DISPLAY_NAME, name); v.put(MediaStore.Downloads.MIME_TYPE, "application/octet-stream");
            Uri to = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            try (InputStream in = new URL(url).openStream(); OutputStream out = getContentResolver().openOutputStream(to)) { in.transferTo(out); }
            said = "내 파일 > 다운로드에 저장했습니다";
        } catch (Exception ignored) { }
        String text = said; main.post(() -> Toast.makeText(this, text, Toast.LENGTH_LONG).show());
    }

    /** Called by the page. */
    private final class Bridge {
        @JavascriptInterface public void listen(int id) { main.post(() -> { byte[] t = test; test = null; ears.listen(id, t); }); }
        @JavascriptInterface public void stop() { main.post(() -> ears.stop()); }
        @JavascriptInterface public void abort() { main.post(() -> ears.abort()); }
        @JavascriptInterface public void hush() { main.post(() -> { voice.stop(); spoken(); }); }
        /** One step up or down; returns the new loudness in percent. */
        @JavascriptInterface public int louder(boolean up) {
            float v = prefs.getFloat("loudness", 1f); v = Math.max(0.1f, Math.min(1f, up ? v / 0.6f : v * 0.6f)); prefs.edit().putFloat("loudness", v).apply(); return Math.round(v * 100);
        }
        @JavascriptInterface public void speak(String text) {
            main.post(() -> {
                if (!voiceReady) { spoken(); return; }
                ears.mute(true); // the glasses must not hear the answer as an instruction
                voice.setAudioAttributes(new AudioAttributes.Builder().setUsage(ears.onGlasses() ? AudioAttributes.USAGE_VOICE_COMMUNICATION : AudioAttributes.USAGE_ASSISTANT).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
                Bundle how = new Bundle(); how.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, prefs.getFloat("loudness", 1f));
                if (voice.speak(text, TextToSpeech.QUEUE_FLUSH, how, "answer") != TextToSpeech.SUCCESS) spoken();
            });
        }
    }
}
