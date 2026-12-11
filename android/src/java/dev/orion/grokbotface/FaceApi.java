// SPDX-License-Identifier: MIT
// Copyright (c) 2026 David Winter
package dev.orion.grokbotface;

import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * v1.20 Face API: a tiny HTTP server so an agent can drive the face live (see API_TOOLS in
 * index.html). Off unless the build sets FACE_API_TOKEN. Every request except /v1/health needs
 * "Authorization: Bearer <token>". Bodies are parsed as JSON and re-serialized before they reach
 * the page, so request text is never evaluated as code by the bridge itself. The fixed tools only
 * write face state. The scene tool, in FACE_API_CODE=1 builds, runs the caller's JavaScript in the page
 * with its full privileges: token-gated remote code execution, so keep the token secret.
 *
 *   GET  /v1/health   -> {"ok":true,"version":..,"attached":bool}
 *   GET  /v1/tools    -> tool list
 *   GET  /v1/state    -> face state
 *   POST /v1/call     -> {"tool":"animate","args":{...}}
 *   GET  /v1/voice    -> 101, then the v1.22 voice link (see VoiceLink)
 */
final class FaceApi {
    private static final String TAG = "GrokBotFaceApi";
    private static final int MAX_BODY = 3 * 1024 * 1024;   // say.audio_base64 up to ~2 MB
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final ExecutorService pool = Executors.newFixedThreadPool(4);
    private static volatile WebView target;
    private static ServerSocket server;
    private static String version = "";

    private FaceApi() {}

    static boolean enabled() { return !Config.FACE_API_TOKEN.isEmpty(); }

    /** The surface on screen (activity or dream) registers itself; the newest one wins. */
    static synchronized void attach(WebView wv) {
        if (!enabled()) return;
        if (version.isEmpty()) {
            try { android.content.Context c = wv.getContext(); version = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName; }
            catch (Exception e) { version = "?"; }
        }
        target = wv; start();
    }
    static synchronized void detach(WebView wv) { if (target == wv) target = null; }

    private static synchronized void start() {
        if (server != null) return;
        try {
            ServerSocket s = new ServerSocket();
            s.setReuseAddress(true);
            s.bind(new InetSocketAddress(Config.FACE_API_PORT));
            server = s;
        } catch (IOException e) {
            Log.w(TAG, "face api: port " + Config.FACE_API_PORT + " unavailable: " + e.getMessage());
            return;
        }
        Thread t = new Thread(() -> {
            while (true) {
                try { final Socket c = server.accept(); pool.execute(() -> handle(c)); }
                catch (IOException e) { Log.w(TAG, "face api accept: " + e.getMessage()); }
            }
        }, "face-api");
        t.setDaemon(true);
        t.start();
        Log.i(TAG, "face api listening on " + Config.FACE_API_PORT);
    }

    private static void handle(Socket c) {
        try (Socket sock = c) {
            sock.setSoTimeout(5000);
            InputStream in = new BufferedInputStream(sock.getInputStream());
            String head = readHead(in);
            if (head == null) return;
            String[] lines = head.split("\r\n");
            String[] req = lines[0].split(" ");
            if (req.length < 2) { send(sock, 400, err("bad request")); return; }
            String method = req[0], path = req[1];
            int len = 0; String auth = "";
            for (int i = 1; i < lines.length; i++) {
                int k = lines[i].indexOf(':'); if (k < 0) continue;
                String name = lines[i].substring(0, k).trim().toLowerCase(), val = lines[i].substring(k + 1).trim();
                if (name.equals("content-length")) { try { len = Integer.parseInt(val); } catch (NumberFormatException e) { len = -1; } }
                else if (name.equals("authorization")) auth = val;
            }
            if (path.equals("/v1/health")) {
                send(sock, 200, new JSONObject().put("ok", true).put("version", version).put("attached", target != null).toString());
                return;
            }
            if (!authorized(auth)) { send(sock, 401, err("unauthorized")); return; }
            if (method.equals("GET") && path.equals("/v1/voice")) { VoiceLink.serve(sock, new java.io.DataInputStream(in)); return; }
            if (len < 0 || len > MAX_BODY) { send(sock, 413, err("body too large")); return; }
            byte[] body = new byte[len];
            int got = 0; while (got < len) { int n = in.read(body, got, len - got); if (n < 0) break; got += n; }
            JSONObject call;
            if (method.equals("GET") && path.equals("/v1/tools")) call = new JSONObject().put("tool", "tools");
            else if (method.equals("GET") && path.equals("/v1/state")) call = new JSONObject().put("tool", "state");
            else if (method.equals("POST") && path.equals("/v1/call")) {
                JSONObject j;
                try { j = new JSONObject(new String(body, 0, got, StandardCharsets.UTF_8)); } catch (Exception e) { send(sock, 400, err("body must be a JSON object")); return; }
                String tool = j.optString("tool", "");
                if (!tool.matches("[a-z_]{1,24}")) { send(sock, 400, err("tool must be a lowercase name")); return; }
                JSONObject args = j.optJSONObject("args");
                call = new JSONObject().put("tool", tool).put("args", args != null ? args : new JSONObject());
            } else { send(sock, 404, err("not found")); return; }
            String result = callPage(call.toString());
            if (result == null) { send(sock, 503, err("face is not on screen")); return; }
            send(sock, 200, result);
        } catch (Exception e) {
            Log.w(TAG, "face api: " + e);
        }
    }

    private static boolean authorized(String header) {
        String want = "Bearer " + Config.FACE_API_TOKEN;
        return MessageDigest.isEqual(want.getBytes(StandardCharsets.UTF_8), header.getBytes(StandardCharsets.UTF_8));
    }

    /** Runs grokbotApi.call(json) on the UI thread and waits up to 3 s for its JSON string result. */
    private static String callPage(String json) throws InterruptedException {
        final WebView wv = target;
        if (wv == null) return null;
        final String[] out = { null };
        final CountDownLatch done = new CountDownLatch(1);
        final String js = "window.grokbotApi ? grokbotApi.call(" + JSONObject.quote(json) + ") : null";
        main.post(() -> {
            try { wv.evaluateJavascript(js, v -> { out[0] = v; done.countDown(); }); }
            catch (Exception e) { done.countDown(); }
        });
        if (!done.await(3, TimeUnit.SECONDS) || out[0] == null || out[0].equals("null")) return null;
        try { return new JSONArray("[" + out[0] + "]").getString(0); }   // evaluateJavascript returns a JSON-encoded string
        catch (Exception e) { return null; }
    }

    private static String readHead(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int state = 0, ch;
        while ((ch = in.read()) >= 0) {
            b.write(ch);
            if (b.size() > 16384) return null;
            state = (ch == '\r' && (state == 0 || state == 2)) ? state + 1 : (ch == '\n' && (state == 1 || state == 3)) ? state + 1 : 0;
            if (state == 4) return b.toString("US-ASCII");
        }
        return null;
    }

    private static String err(String m) {
        try { return new JSONObject().put("ok", false).put("error", m).toString(); } catch (Exception e) { return "{\"ok\":false}"; }
    }

    private static void send(Socket s, int code, String body) throws IOException {
        byte[] b = body.getBytes(StandardCharsets.UTF_8);
        String reason = code == 200 ? "OK" : code == 401 ? "Unauthorized" : code == 404 ? "Not Found" : code == 503 ? "Unavailable" : "Error";
        OutputStream o = s.getOutputStream();
        o.write(("HTTP/1.1 " + code + " " + reason + "\r\nContent-Type: application/json\r\nContent-Length: " + b.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        o.write(b);
        o.flush();
    }
}
