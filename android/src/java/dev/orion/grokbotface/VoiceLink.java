// SPDX-License-Identifier: MIT
// Copyright (c) 2026 David Winter
package dev.orion.grokbotface;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.SystemClock;
import android.util.Log;

import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

/**
 * v1.22 voice link: the tablet as mic and speaker for a speech-to-speech session that runs on the
 * companion Mac (the model and its credentials stay there). The Mac opens it with an authenticated
 * GET /v1/voice on the Face API (Upgrade: omni-voice); the socket then carries frames
 *
 *   [type:1][length:3, big-endian][payload]
 *
 *   tablet -> Mac   'S' start {"reason":"wake"|"addressed"|"kick"}   'A' mic PCM16 16 kHz mono
 *                   'E' ended here                                    'P' pong
 *   Mac -> tablet   'A' reply PCM16 24 kHz mono (played at once)      'E' session over
 *                   'K' kick: start a session as if woken; payload = reason (tests)   'F' flush playback
 *                   'P' ping
 *
 * Mic audio is sent only between 'S' and 'E', never otherwise. While a reply is playing the mic is
 * replaced by silence (half duplex), so the model never hears its own voice. One link at a time;
 * when none is up, the wake word and addressed speech open the Grok Bot app as before.
 */
final class VoiceLink {
    private static final String TAG = "GrokBotVoice";
    static final int OUT_RATE = 24000;
    private static final int MAX_FRAME = 1 << 20;
    private static final double SESSION_CAP_S = 300;

    private static final Object lock = new Object();
    private static Socket sock;
    private static OutputStream out;
    private static AudioTrack track;
    private static volatile boolean streaming;
    private static volatile double startedAt;
    private static volatile long framesWritten;
    private static volatile double level;      // reply loudness 0..1, for the talking animation
    static volatile int sessions;
    static volatile String lastEnd = "";
    private static volatile NativeMic mic;
    static volatile boolean wantPreroll;     // addressed speech: send the last 1.5 s first, so his opening words count

    private VoiceLink() {}

    static double now() { return SystemClock.elapsedRealtime() / 1000.0; }

    static void bindMic(NativeMic m) { mic = m; }

    static boolean connected() { synchronized (lock) { return sock != null && !sock.isClosed(); } }

    static boolean streaming() { return streaming; }

    /** True while queued reply audio is still playing. */
    static boolean playing() {
        AudioTrack t = track;
        if (t == null) return false;
        try { return framesWritten - (t.getPlaybackHeadPosition() & 0xffffffffL) > OUT_RATE / 50; }
        catch (Exception e) { return false; }
    }

    static double level() { return playing() ? level : 0; }

    /** Called by FaceApi for an authorized GET /v1/voice; takes over the socket until it closes. */
    static void serve(Socket s, DataInputStream in) throws IOException {
        s.setSoTimeout(45000);                  // the Mac pings every 15 s
        s.setTcpNoDelay(true);
        OutputStream o = s.getOutputStream();
        o.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: omni-voice\r\nConnection: Upgrade\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
        o.flush();
        Socket old;
        synchronized (lock) { old = sock; sock = s; out = o; }
        if (old != null) { try { old.close(); } catch (IOException ignored) {} }
        Log.i(TAG, "voice link up");
        try {
            while (true) {
                int type = in.readUnsignedByte();
                int len = (in.readUnsignedByte() << 16) | (in.readUnsignedByte() << 8) | in.readUnsignedByte();
                if (len > MAX_FRAME) throw new IOException("frame too large");
                byte[] p = new byte[len];
                in.readFully(p);
                switch (type) {
                    case 'A':
                        try { play(p); }
                        catch (RuntimeException e) { Log.w(TAG, "playback: " + e); flush(); }   // keep the link up
                        break;
                    case 'E': endLocal("mac", false); break;
                    case 'K': begin(p.length > 0 ? new String(p, StandardCharsets.UTF_8) : "kick"); break;   // optional reason, e.g. addressed
                    case 'F': flush(); break;
                    case 'P': send('P', new byte[0]); break;
                    default: break;
                }
            }
        } catch (IOException e) {
            Log.i(TAG, "voice link down: " + e.getMessage());
        } finally {
            synchronized (lock) { if (sock == s) { sock = null; out = null; } }
            if (streaming) endLocal("link down", false);
        }
    }

    /** Start streaming the mic to the Mac. Returns false when no link is up (caller falls back). */
    static boolean begin(String reason) {
        if (!connected()) return false;
        if (streaming) return true;
        String r = reason == null ? "" : reason.replaceAll("[^a-z]", "");
        if (!send('S', ("{\"reason\":\"" + r + "\"}").getBytes(StandardCharsets.UTF_8))) return false;
        startedAt = now();
        wantPreroll = "addressed".equals(r);
        streaming = true;
        sessions++;
        NativeMic m = mic;
        if (m != null) m.voiceStarted();
        return true;
    }

    /** Tee from NativeMic's loop: one chunk of 16 kHz mono PCM. */
    static void micChunk(short[] buf, int n) {
        if (!streaming) return;
        if (wantPreroll) {
            wantPreroll = false;
            NativeMic m = mic;
            short[] pre = m != null ? m.preroll() : new short[0];
            if (pre.length > 0) {
                byte[] pb = new byte[pre.length * 2];
                for (int i = 0; i < pre.length; i++) { pb[2 * i] = (byte) pre[i]; pb[2 * i + 1] = (byte) (pre[i] >> 8); }
                if (!send('A', pb)) { endLocal("send failed", false); return; }
            }
        }
        if (now() - startedAt > SESSION_CAP_S) { endLocal("cap", true); return; }
        byte[] b = new byte[n * 2];
        if (!playing()) {
            for (int i = 0; i < n; i++) { b[2 * i] = (byte) buf[i]; b[2 * i + 1] = (byte) (buf[i] >> 8); }
        }                                        // else: zeros, so the model never hears itself
        if (!send('A', b)) endLocal("send failed", false);
    }

    private static void endLocal(String why, boolean tellMac) {
        if (!streaming) return;
        streaming = false;
        lastEnd = why;
        if (tellMac) send('E', new byte[0]);
        NativeMic m = mic;
        if (m != null) m.voiceEnded();
    }

    private static boolean send(int type, byte[] p) {
        synchronized (lock) {
            if (out == null) return false;
            try {
                out.write(new byte[]{(byte) type, (byte) (p.length >> 16), (byte) (p.length >> 8), (byte) p.length});
                out.write(p);
                out.flush();
                return true;
            } catch (IOException e) {
                try { sock.close(); } catch (Exception ignored) {}
                sock = null; out = null;
                return false;
            }
        }
    }

    private static synchronized void play(byte[] pcm) {
        if (pcm.length < 2) return;
        if (track == null) {
            int min = AudioTrack.getMinBufferSize(OUT_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
            track = new AudioTrack.Builder()
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                    .setAudioFormat(new AudioFormat.Builder().setSampleRate(OUT_RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                    .setBufferSizeInBytes(Math.max(min, OUT_RATE * 2 * 4))      // up to 4 s queued
                    .setTransferMode(AudioTrack.MODE_STREAM).build();
            track.play();
            framesWritten = 0;
        }
        double sum = 0; int n = pcm.length / 2;
        for (int i = 0; i < n; i++) { short v = (short) ((pcm[2 * i] & 0xff) | (pcm[2 * i + 1] << 8)); sum += (double) v * v; }
        level = Math.min(1, Math.sqrt(sum / Math.max(1, n)) / 6000);
        track.write(pcm, 0, n * 2);             // blocks when the buffer is full: paces the Mac
        framesWritten += n;
    }

    private static synchronized void flush() {
        if (track == null) return;
        try { track.pause(); track.flush(); track.release(); } catch (Exception ignored) {}
        track = null;
    }

    static String poll() {
        return "{\"link\":" + connected() + ",\"on\":" + streaming + ",\"play\":" + playing()
                + ",\"lvl\":" + String.format(java.util.Locale.US, "%.3f", level()) + ",\"sessions\":" + sessions
                + ",\"lastEnd\":\"" + lastEnd.replaceAll("[^a-z ]", "") + "\"}";
    }
}
