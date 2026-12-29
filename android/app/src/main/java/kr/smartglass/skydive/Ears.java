package kr.smartglass.skydive;

import android.content.Context;
import android.content.Intent;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Log;
import java.io.OutputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.concurrent.LinkedBlockingQueue;

/**
 * Listens through the glasses microphone (Bluetooth), or the tablet's own when no glasses are connected, and turns speech into text.
 * The microphone stays open between sentences: what is said while the recogniser restarts is kept and given to the next session.
 * All methods and callbacks run on the main thread; only the reader and writer threads touch audio.
 */
final class Ears {
    interface Events { void on(int id, String type, String value); }
    static final String TAG = "Skydive";
    private static final int RATE = 16000, CHUNK = 3200; // 0.1 s of 16-bit mono
    private static final int KEEP = 30; // chunks kept between sessions
    private static final long IDLE_MS = 15_000, ANSWER_MS = 3_000; // ANSWER_MS: how long the recogniser may think after the sentence has ended
    private static final byte[] END = new byte[0];

    private final Context context;
    private final Events events;
    private final AudioManager audio;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ArrayDeque<byte[]> kept = new ArrayDeque<>(); // guarded by itself
    private volatile LinkedBlockingQueue<byte[]> feed; // audio for the session now running
    private volatile Thread reader;
    private volatile boolean muted; // while the app itself is speaking
    private volatile int loudest; // of the session now running, for the log
    private SpeechRecognizer recognizer;
    private int session = 0;
    private boolean glasses, wanted;
    private final Runnable idle = this::close;

    Ears(Context context, Events events) {
        this.context = context; this.events = events; audio = context.getSystemService(AudioManager.class);
        audio.addOnCommunicationDeviceChangedListener(context.getMainExecutor(), d -> { if (reader != null && wanted) { boolean now = sco(d); if (now != glasses) { Log.i(TAG, "microphone changed"); reopen(); } } });
        // The glasses offer their microphone only while they are worn, so it can appear at any time.
        audio.registerAudioDeviceCallback(new AudioDeviceCallback() {
            @Override public void onAudioDevicesAdded(AudioDeviceInfo[] added) { for (AudioDeviceInfo d : added) if (sco(d) && reader != null && wanted && !glasses) { Log.i(TAG, "glasses microphone appeared"); main.postDelayed(() -> { if (reader != null && !glasses) reopen(); }, 500); return; } }
        }, main);
    }
    private static boolean sco(AudioDeviceInfo d) { return d != null && (d.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || d.getType() == AudioDeviceInfo.TYPE_BLE_HEADSET); }
    boolean onGlasses() { return glasses && reader != null; }
    void mute(boolean on) { muted = on; if (on) synchronized (kept) { kept.clear(); } }

    /** Takes the glasses' microphone if they are connected. */
    private void open() {
        if (reader != null) return;
        glasses = false;
        for (AudioDeviceInfo d : audio.getAvailableCommunicationDevices()) if (sco(d)) { audio.setMode(AudioManager.MODE_IN_COMMUNICATION); glasses = audio.setCommunicationDevice(d); break; }
        if (!glasses) release();
        events.on(0, "mic", glasses ? "글라스 마이크" : "태블릿 마이크");
        final boolean viaGlasses = glasses;
        Thread t = new Thread(() -> read(viaGlasses), "microphone"); reader = t; t.start();
    }
    private void release() { audio.clearCommunicationDevice(); audio.setMode(AudioManager.MODE_NORMAL); }
    void close() {
        waiting = 0; main.removeCallbacks(idle); wanted = false; Thread t = reader; reader = null; if (t != null) t.interrupt();
        synchronized (kept) { kept.clear(); } if (glasses) release(); glasses = false;
    }
    private void reopen() { Thread t = reader; reader = null; if (t != null) t.interrupt(); open(); }

    @SuppressWarnings("MissingPermission")
    private void read(boolean viaGlasses) {
        Thread me = Thread.currentThread(); AudioRecord in = null; long lastSound = SystemClock.elapsedRealtime(); boolean reported = false; int shown = 0, count = 0;
        try {
            int size = Math.max(AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), CHUNK * 10);
            in = new AudioRecord(viaGlasses ? MediaRecorder.AudioSource.VOICE_COMMUNICATION : MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size);
            if (in.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException("microphone not available");
            if (viaGlasses) for (AudioDeviceInfo d : audio.getDevices(AudioManager.GET_DEVICES_INPUTS)) if (sco(d)) in.setPreferredDevice(d);
            in.startRecording();
            while (reader == me) {
                byte[] b = new byte[CHUNK]; int n = in.read(b, 0, CHUNK); if (n < 0) throw new IllegalStateException("read " + n); if (n < CHUNK) continue;
                int peak = 0; for (int i = 0; i < CHUNK; i += 2) peak = Math.max(peak, Math.abs((short) ((b[i] & 255) | b[i + 1] << 8)));
                long now = SystemClock.elapsedRealtime(); if (peak > 0) lastSound = now;
                if (!reported && peak > 0) { reported = true; AudioDeviceInfo r = in.getRoutedDevice(); Log.i(TAG, "hearing through " + (r == null ? "?" : r.getProductName() + " type " + r.getType())); }
                if (now - lastSound > 6000) throw new IllegalStateException("only silence"); // the Bluetooth link opened but carries nothing
                shown = Math.max(shown, peak); loudest = Math.max(loudest, peak);
                if (++count % 3 == 0) { int level = muted ? 0 : level(shown); shown = 0; main.post(() -> { if (reader == me) events.on(0, "level", String.valueOf(level)); }); }
                if (muted) continue;
                LinkedBlockingQueue<byte[]> f = feed; if (f != null) { f.offer(b); continue; }
                synchronized (kept) { kept.add(b); while (kept.size() > KEEP) kept.poll(); }
            }
        } catch (Exception e) {
            Log.w(TAG, "microphone: " + e.getMessage());
            main.post(() -> { if (reader == me) { reader = null; int id = session; close(); fail(id, "audio-capture"); } });
        } finally { if (in != null) { try { in.stop(); } catch (IllegalStateException ignored) { } in.release(); } }
    }

    /** Loudness 0 to 100: silence of a quiet room (-54 dB) to a voice close by (-6 dB). */
    private static int level(int peak) { return (int) Math.max(0, Math.min(100, (20 * Math.log10(Math.max(1, peak) / 32768.0) + 54) / 48 * 100)); }

    // ---------- what is said in a video ----------
    private boolean writing; private int waiting = 0; private static final int FAST = 2; // a recording is given to the recogniser at twice the pace of speech
    /** Turns a recording (16 kHz mono) into text. Listening to people waits until it is done. result: null when it could not be read. */
    void transcribe(byte[] pcm, java.util.function.Consumer<String> result) { abort(); writing = true; main.postDelayed(() -> transcribe(pcm, result, 0), 600); } // the service needs a moment after the last session
    private void transcribe(byte[] pcm, java.util.function.Consumer<String> result, int tried) {
        synchronized (kept) { kept.clear(); } events.on(0, "mic", "영상 속 말을 글로 바꾸는 중"); StringBuilder all = new StringBuilder();
        SpeechRecognizer r = SpeechRecognizer.createSpeechRecognizer(context); boolean[] over = { false }; Runnable[] late = { null };
        java.util.function.Consumer<Boolean> end = ok -> {
            if (over[0]) return; over[0] = true; main.removeCallbacks(late[0]); r.destroy(); writing = false; events.on(0, "mic", glasses ? "글라스 마이크" : "태블릿 마이크"); Log.i(TAG, "recording: " + all.length() + " letters");
            result.accept(ok || all.length() > 0 ? all.toString().trim() : null); int id = waiting; waiting = 0; if (id != 0) main.postDelayed(() -> { if (id == session && wanted && !writing) listen(id); }, 600);
        };
        late[0] = () -> { Log.w(TAG, "recording: no answer"); end.accept(false); }; main.postDelayed(late[0], pcm.length / 32 / FAST + 20_000);
        try {
            ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
            new Thread(() -> { try (OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) { for (int i = 0; i < pcm.length && !over[0]; i += CHUNK) { out.write(pcm, i, Math.min(CHUNK, pcm.length - i)); SystemClock.sleep(100 / FAST); } out.write(new byte[CHUNK * 15]); } catch (Exception ignored) { } }, "recording").start();
            r.setRecognitionListener(new RecognitionListener() {
                private void add(Bundle b) { ArrayList<String> t = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION); if (t != null && !t.isEmpty() && !t.get(0).isBlank()) all.append(all.length() > 0 ? "\n" : "").append(t.get(0).trim()); }
                @Override public void onSegmentResults(Bundle b) { add(b); }
                @Override public void onEndOfSegmentedSession() { end.accept(true); }
                @Override public void onResults(Bundle b) { add(b); end.accept(true); }
                @Override public void onError(int e) {
                    Log.i(TAG, "recording: error " + e); if (over[0]) return;
                    if (tried < 2 && all.length() == 0 && (e == SpeechRecognizer.ERROR_SERVER_DISCONNECTED || e == SpeechRecognizer.ERROR_RECOGNIZER_BUSY || e == SpeechRecognizer.ERROR_CLIENT)) { over[0] = true; main.removeCallbacks(late[0]); r.destroy(); main.postDelayed(() -> transcribe(pcm, result, tried + 1), 1500); return; }
                    end.accept(e == SpeechRecognizer.ERROR_NO_MATCH || e == SpeechRecognizer.ERROR_SPEECH_TIMEOUT); }
                @Override public void onReadyForSpeech(Bundle b) { } @Override public void onBeginningOfSpeech() { } @Override public void onRmsChanged(float v) { } @Override public void onBufferReceived(byte[] b) { } @Override public void onEndOfSpeech() { } @Override public void onPartialResults(Bundle b) { } @Override public void onEvent(int t, Bundle b) { }
            });
            r.startListening(request(pipe[0]).putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE));
        } catch (Exception e) { Log.w(TAG, "recording", e); end.accept(false); }
    }
    /** Words of the trade that a general recogniser tends to mishear. */
    private static final ArrayList<String> WORDS = new ArrayList<>(java.util.List.of("클로드", "부품", "도면", "삼면도", "시뮬레이션", "절삭유", "엔드밀", "볼엔드밀", "페이스밀", "센터드릴", "드릴", "탭", "리머", "포켓", "구멍", "관통", "자리파기", "카운터보어", "모따기", "황삭", "정삭", "이송", "주축", "회전수", "바이스", "평행블록", "소재", "두께", "외곽", "윤곽", "공차", "파이", "밀리", "지코드", "노하우", "자기개선", "뒤집기 가공"));
    private static Intent request(ParcelFileDescriptor source) {
        return new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM).putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ko-KR").putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true).putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, WORDS)
            .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, source).putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
            .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, RATE).putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1);
    }

    void listen(int id) { listen(id, null); }
    /** test: 16 kHz mono PCM used in place of the microphone (debug builds only). */
    void listen(int id, byte[] test) {
        if (writing) { waiting = id; session = id; wanted = true; return; }
        cancel(); session = id; wanted = true; loudest = 0; main.removeCallbacks(idle);
        final LinkedBlockingQueue<byte[]> f = new LinkedBlockingQueue<>();
        if (test == null) { open(); synchronized (kept) { f.addAll(kept); kept.clear(); feed = f; } }
        else new Thread(() -> { // at the pace of speech: the recogniser often refuses a recording that arrives all at once
            for (int i = 0; i < test.length + 25 * CHUNK; i += CHUNK) { f.offer(i + CHUNK <= test.length ? java.util.Arrays.copyOfRange(test, i, i + CHUNK) : new byte[CHUNK]); SystemClock.sleep(100); }
            f.offer(END);
        }, "test recording").start();
        try {
            ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
            new Thread(() -> { try (OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) { for (byte[] b; (b = f.take()) != END; ) out.write(b); } catch (Exception ignored) { /* the recogniser has finished */ } }, "to recogniser").start();
            Intent i = request(pipe[0]).putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L).putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L);
            recognizer = SpeechRecognizer.createSpeechRecognizer(context);
            recognizer.setRecognitionListener(new Listener(id, f, pipe[0]));
            recognizer.startListening(i);
        } catch (Exception e) { Log.w(TAG, "recogniser", e); fail(id, "service-not-allowed"); }
    }
    /** The speaker says the sentence is over: the recogniser answers with what it has. */
    void stop() { LinkedBlockingQueue<byte[]> f = feed; feed = null; if (f != null) f.offer(END); }
    void abort() { if (writing) { waiting = 0; return; } int id = session; boolean running = recognizer != null; cancel(); if (running) fail(id, "aborted"); }
    private void cancel() {
        stop(); SpeechRecognizer r = recognizer; recognizer = null; if (r != null) { r.cancel(); r.destroy(); }
        main.removeCallbacks(idle); main.postDelayed(idle, IDLE_MS); // nobody asks to listen again: let the microphone go
    }
    private void fail(int id, String error) { if (id != session) return; cancel(); events.on(id, "error", error); events.on(id, "end", ""); }

    private final class Listener implements RecognitionListener {
        private final int id; private final LinkedBlockingQueue<byte[]> mine; private final ParcelFileDescriptor source; private String last = "";
        Listener(int id, LinkedBlockingQueue<byte[]> mine, ParcelFileDescriptor source) { this.id = id; this.mine = mine; this.source = source; }
        private boolean live() { return id == session && recognizer != null; }
        private String best(Bundle b) { ArrayList<String> t = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION); return t == null || t.isEmpty() ? "" : t.get(0); }
        private void done() { try { source.close(); } catch (Exception ignored) { } mine.offer(END); if (feed == mine) feed = null; }
        @Override public void onReadyForSpeech(Bundle p) { if (live()) events.on(id, "start", ""); }
        @Override public void onBeginningOfSpeech() { if (live()) events.on(id, "speech", ""); }
        @Override public void onRmsChanged(float v) { }
        @Override public void onBufferReceived(byte[] b) { }
        /** Without an end the recogniser waits for more sound and never answers. What follows is kept for the next session. */
        @Override public void onEndOfSpeech() {
            if (feed == mine) feed = null; mine.offer(END);
            main.postDelayed(() -> { if (live()) { Log.i(TAG, "no answer from the recogniser"); finish(last); } }, ANSWER_MS);
        }
        private void finish(String t) { done(); if (!live()) return; Log.i(TAG, "heard " + t.length() + " letters, loudest " + level(loudest)); cancel(); if (!t.isEmpty()) events.on(id, "text", t); events.on(id, "end", ""); }
        @Override public void onPartialResults(Bundle b) { String t = best(b); if (live() && !t.isEmpty()) { last = t; events.on(id, "text", t); } }
        @Override public void onEvent(int type, Bundle b) { }
        @Override public void onResults(Bundle b) { String t = best(b); finish(t.isEmpty() ? last : t); }
        @Override public void onError(int e) {
            done(); if (!live()) return; Log.i(TAG, "recogniser error " + e + ", loudest " + level(loudest)); if (!last.isEmpty()) { finish(last); return; } // words were heard: use them
            fail(id, switch (e) { case SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"; case SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "network"; case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "not-allowed"; default -> "error " + e; });
        }
    }
}
