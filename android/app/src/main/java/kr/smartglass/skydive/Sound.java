package kr.smartglass.skydive;

import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import java.io.ByteArrayOutputStream;
import java.io.FileDescriptor;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.ShortBuffer;

/** The sound track of a video as 16 kHz mono 16-bit samples. */
final class Sound {
    private static final int RATE = 16_000, LIMIT = 10 * 60 * RATE * 2; // ten minutes
    static byte[] of(FileDescriptor file) throws IOException {
        MediaExtractor in = new MediaExtractor(); MediaCodec codec = null;
        try {
            in.setDataSource(file); MediaFormat f = null;
            for (int t = 0; t < in.getTrackCount() && f == null; t++) if (in.getTrackFormat(t).getString(MediaFormat.KEY_MIME).startsWith("audio/")) { f = in.getTrackFormat(t); in.selectTrack(t); }
            if (f == null) return null;
            codec = MediaCodec.createDecoderByType(f.getString(MediaFormat.KEY_MIME)); codec.configure(f, null, null, 0); codec.start();
            int rate = f.getInteger(MediaFormat.KEY_SAMPLE_RATE), channels = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT); boolean fed = false; MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            ByteArrayOutputStream out = new ByteArrayOutputStream(); long sum = 0; int n = 0, phase = 0; long quiet = System.nanoTime();
            while (out.size() < LIMIT) {
                if (!fed) { int i = codec.dequeueInputBuffer(5_000); if (i >= 0) { int size = in.readSampleData(codec.getInputBuffer(i), 0); if (size < 0) { fed = true; codec.queueInputBuffer(i, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM); } else { codec.queueInputBuffer(i, 0, size, in.getSampleTime(), 0); in.advance(); } } }
                int o = codec.dequeueOutputBuffer(info, 5_000);
                if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) { MediaFormat g = codec.getOutputFormat(); rate = g.getInteger(MediaFormat.KEY_SAMPLE_RATE); channels = g.getInteger(MediaFormat.KEY_CHANNEL_COUNT); if (g.getInteger(MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT) != AudioFormat.ENCODING_PCM_16BIT) throw new IOException("sample format"); }
                if (o < 0) { if (System.nanoTime() - quiet > 10_000_000_000L) throw new IOException("decoder stopped"); continue; }
                quiet = System.nanoTime(); ByteBuffer b = codec.getOutputBuffer(o); b.position(info.offset); b.limit(info.offset + info.size); ShortBuffer s = b.order(ByteOrder.nativeOrder()).asShortBuffer();
                while (s.remaining() >= channels) { // the mean of the samples between two steps of 1/16000 s
                    for (int c = 0; c < channels; c++) sum += s.get(); n += channels; phase += RATE;
                    if (phase >= rate) { int v = (int) (sum / n); while (phase >= rate) { out.write(v); out.write(v >> 8); phase -= rate; } sum = 0; n = 0; }
                }
                codec.releaseOutputBuffer(o, false); if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break;
            }
            return out.toByteArray();
        } finally { if (codec != null) codec.release(); in.release(); }
    }
}
