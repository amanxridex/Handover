package com.handover.app.audio;

import android.content.Context;
import android.content.SharedPreferences;
import android.text.TextUtils;

import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKey;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Encrypted persistent state store for active persistent audio sessions (Rooms & Calls),
 * offline/cold-start pending notification actions, and authenticated REST fallbacks
 * when the Capacitor WebView is suspended or uninitialized.
 */
public final class NativeAudioStateStore {
    private static final String PREF_NAME = "handover_audio_session_secure_store";
    private static final String KEY_SUPABASE_URL = "supabase_url";
    private static final String KEY_SUPABASE_ANON_KEY = "supabase_anon_key";
    private static final String KEY_SESSION_TOKEN = "session_token";
    private static final String KEY_USER_ID = "user_id";
    private static final String KEY_API_BASE = "api_base_url";
    private static final String KEY_ACTIVE_SESSION = "active_audio_session_json";
    private static final String KEY_PENDING_ACTION = "pending_audio_action_json";

    private static final ExecutorService IO_EXEC = Executors.newSingleThreadExecutor();
    private static volatile SharedPreferences cachedPrefs;

    private NativeAudioStateStore() {}

    public static SharedPreferences prefs(Context context) {
        if (cachedPrefs != null) return cachedPrefs;
        synchronized (NativeAudioStateStore.class) {
            if (cachedPrefs != null) return cachedPrefs;
            Context app = context.getApplicationContext();
            try {
                MasterKey masterKey = new MasterKey.Builder(app)
                        .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                        .build();
                cachedPrefs = EncryptedSharedPreferences.create(
                        app,
                        PREF_NAME,
                        masterKey,
                        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
                );
            } catch (Exception e) {
                cachedPrefs = app.getSharedPreferences(PREF_NAME + "_fallback", Context.MODE_PRIVATE);
            }
            return cachedPrefs;
        }
    }

    public static void saveAuthContext(
            Context ctx,
            String supabaseUrl,
            String supabaseAnonKey,
            String sessionToken,
            String userId,
            String apiBaseUrl
    ) {
        prefs(ctx).edit()
                .putString(KEY_SUPABASE_URL, supabaseUrl == null ? "" : supabaseUrl.trim())
                .putString(KEY_SUPABASE_ANON_KEY, supabaseAnonKey == null ? "" : supabaseAnonKey.trim())
                .putString(KEY_SESSION_TOKEN, sessionToken == null ? "" : sessionToken.trim())
                .putString(KEY_USER_ID, userId == null ? "" : userId.trim())
                .putString(KEY_API_BASE, apiBaseUrl == null ? "" : apiBaseUrl.trim())
                .apply();
    }

    public static void saveActiveSession(Context ctx, JSONObject session) {
        prefs(ctx).edit().putString(KEY_ACTIVE_SESSION, session != null ? session.toString() : "").apply();
    }

    public static JSONObject getActiveSession(Context ctx) {
        String raw = prefs(ctx).getString(KEY_ACTIVE_SESSION, "");
        if (TextUtils.isEmpty(raw)) return null;
        try {
            return new JSONObject(raw);
        } catch (Exception e) {
            return null;
        }
    }

    public static void clearActiveSession(Context ctx) {
        prefs(ctx).edit().remove(KEY_ACTIVE_SESSION).apply();
    }

    public static void savePendingAction(Context ctx, String action, JSONObject extras) {
        try {
            JSONObject obj = extras != null ? new JSONObject(extras.toString()) : new JSONObject();
            obj.put("action", action);
            obj.put("timestamp", System.currentTimeMillis());
            prefs(ctx).edit().putString(KEY_PENDING_ACTION, obj.toString()).apply();
        } catch (Exception ignored) {}
    }

    public static JSONObject consumePendingAction(Context ctx) {
        String raw = prefs(ctx).getString(KEY_PENDING_ACTION, "");
        prefs(ctx).edit().remove(KEY_PENDING_ACTION).apply();
        if (TextUtils.isEmpty(raw)) return null;
        try {
            return new JSONObject(raw);
        } catch (Exception e) {
            return null;
        }
    }

    public static boolean isSpeakerRole(String role) {
        if (role == null) return false;
        String r = role.toLowerCase();
        return "host".equals(r) || "admin".equals(r) || "speaker".equals(r);
    }

    /**
     * Direct authenticated Supabase RPC call for updating room mic mute state
     * when notification Mute/Unmute is pressed while WebView is backgrounded.
     */
    public static void sendRoomMicStateAsync(Context ctx, String roomId, boolean muted) {
        if (TextUtils.isEmpty(roomId)) return;
        SharedPreferences p = prefs(ctx);
        String supabaseUrl = p.getString(KEY_SUPABASE_URL, "");
        String anonKey = p.getString(KEY_SUPABASE_ANON_KEY, "");
        String token = p.getString(KEY_SESSION_TOKEN, "");
        if (TextUtils.isEmpty(supabaseUrl) || TextUtils.isEmpty(anonKey) || TextUtils.isEmpty(token)) {
            return;
        }
        String base = supabaseUrl.endsWith("/") ? supabaseUrl.substring(0, supabaseUrl.length() - 1) : supabaseUrl;
        IO_EXEC.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(base + "/rest/v1/rpc/update_audio_room_mic_state");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(6000);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("apikey", anonKey);
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setDoOutput(true);

                JSONObject body = new JSONObject();
                body.put("p_session_token", token);
                body.put("p_room_id", roomId);
                body.put("p_muted", muted);
                body.put("p_speaking", false);
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    /**
     * Direct authenticated Supabase RPC call for leaving an audio room from a notification.
     * Note: Notification handler blocks this path when role == "host" and participantCount > 1.
     */
    public static void sendRoomLeaveAsync(Context ctx, String roomId) {
        if (TextUtils.isEmpty(roomId)) return;
        SharedPreferences p = prefs(ctx);
        String supabaseUrl = p.getString(KEY_SUPABASE_URL, "");
        String anonKey = p.getString(KEY_SUPABASE_ANON_KEY, "");
        String token = p.getString(KEY_SESSION_TOKEN, "");
        if (TextUtils.isEmpty(supabaseUrl) || TextUtils.isEmpty(anonKey) || TextUtils.isEmpty(token)) {
            return;
        }
        String base = supabaseUrl.endsWith("/") ? supabaseUrl.substring(0, supabaseUrl.length() - 1) : supabaseUrl;
        IO_EXEC.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(base + "/rest/v1/rpc/leave_audio_room");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(6000);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("apikey", anonKey);
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setDoOutput(true);

                JSONObject body = new JSONObject();
                body.put("p_session_token", token);
                body.put("p_room_id", roomId);
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    /**
     * Direct authenticated Lightsail call mutation when notification Mute/End Call is tapped.
     */
    public static void sendCallMediaStateAsync(Context ctx, String callId, boolean muted) {
        if (TextUtils.isEmpty(callId)) return;
        SharedPreferences p = prefs(ctx);
        String base = p.getString(KEY_API_BASE, "");
        String token = p.getString(KEY_SESSION_TOKEN, "");
        if (TextUtils.isEmpty(base) || TextUtils.isEmpty(token)) return;
        String cleanBase = base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
        IO_EXEC.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(cleanBase + "/api/calls/" + callId + "/media-state");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(6000);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setDoOutput(true);

                JSONObject body = new JSONObject();
                body.put("isMuted", muted);
                body.put("muted", muted);
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }
}
