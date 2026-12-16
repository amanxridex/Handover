package com.handover.app.calling;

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
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Encrypted persistent state store for native VoIP call sessions, pending lock-screen
 * actions, event deduplication, deep-link URLs, and auth context for background actions.
 */
public final class NativeCallStateStore {
    private static final String PREF_NAME = "handover_call_secure_store";
    private static final String KEY_API_BASE = "api_base_url";
    private static final String KEY_SESSION_TOKEN = "session_token";
    private static final String KEY_USER_ID = "user_id";
    private static final String KEY_INSTALLATION_ID = "installation_id";
    private static final String KEY_FCM_TOKEN = "fcm_token";
    private static final String KEY_ACTIVE_CALL = "active_call_json";
    private static final String KEY_PENDING_ACTION = "pending_action_json";
    private static final String KEY_PENDING_DEEP_LINK = "pending_deep_link";

    private static final Set<String> SEEN_CALL_IDS = Collections.synchronizedSet(new HashSet<>());
    private static final ExecutorService IO_EXEC = Executors.newSingleThreadExecutor();
    private static volatile SharedPreferences cachedPrefs;

    private NativeCallStateStore() {}

    public static SharedPreferences prefs(Context context) {
        if (cachedPrefs != null) return cachedPrefs;
        synchronized (NativeCallStateStore.class) {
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
            } catch (Throwable e) {
                cachedPrefs = app.getSharedPreferences(PREF_NAME + "_fallback", Context.MODE_PRIVATE);
            }
            return cachedPrefs;
        }
    }

    public static void saveAuthContext(Context ctx, String apiBaseUrl, String token, String userId, String installationId) {
        prefs(ctx).edit()
                .putString(KEY_API_BASE, apiBaseUrl == null ? "" : apiBaseUrl.trim())
                .putString(KEY_SESSION_TOKEN, token == null ? "" : token.trim())
                .putString(KEY_USER_ID, userId == null ? "" : userId.trim())
                .putString(KEY_INSTALLATION_ID, installationId == null ? "" : installationId.trim())
                .apply();
    }

    public static String getApiBaseUrl(Context ctx) {
        return prefs(ctx).getString(KEY_API_BASE, "");
    }

    public static String getSessionToken(Context ctx) {
        return prefs(ctx).getString(KEY_SESSION_TOKEN, "");
    }

    public static String getInstallationId(Context ctx) {
        return prefs(ctx).getString(KEY_INSTALLATION_ID, "");
    }

    public static void saveFcmToken(Context ctx, String token) {
        prefs(ctx).edit().putString(KEY_FCM_TOKEN, token == null ? "" : token).apply();
    }

    public static String getFcmToken(Context ctx) {
        return prefs(ctx).getString(KEY_FCM_TOKEN, "");
    }

    public static boolean markCallSeenIfNew(String callId) {
        if (TextUtils.isEmpty(callId)) return false;
        if (SEEN_CALL_IDS.size() > 250) {
            SEEN_CALL_IDS.clear();
        }
        return SEEN_CALL_IDS.add(callId);
    }

    public static synchronized void saveActiveCall(Context ctx, JSONObject callJson) {
        if (callJson == null) {
            prefs(ctx).edit().remove(KEY_ACTIVE_CALL).apply();
        } else {
            if ("RINGING".equals(callJson.optString("state")) || "INITIATED".equals(callJson.optString("state"))) {
                long deadline = System.currentTimeMillis() + 30_000L;
                if (android.os.Build.VERSION.SDK_INT >= 26) {
                    try {
                        deadline = java.time.Instant.parse(callJson.optString("expiresAt")).toEpochMilli();
                    } catch (Exception ignored) {}
                }
                try {
                    callJson.put("deadline", deadline);
                } catch (Exception ignored) {}
            }
            prefs(ctx).edit().putString(KEY_ACTIVE_CALL, callJson.toString()).apply();
        }
    }

    public static JSONObject getActiveCall(Context ctx) {
        String raw = prefs(ctx).getString(KEY_ACTIVE_CALL, "");
        if (TextUtils.isEmpty(raw)) return null;
        try {
            return new JSONObject(raw);
        } catch (Exception e) {
            return null;
        }
    }

    public static boolean matches(Context ctx, String callId) {
        JSONObject current = getActiveCall(ctx);
        return current != null && !TextUtils.isEmpty(callId) && callId.equals(current.optString("callId"));
    }

    public static long remainingRingMs(Context ctx) {
        JSONObject current = getActiveCall(ctx);
        if (current == null) return 0;
        long deadline = current.optLong("deadline", 0L);
        return Math.max(0, deadline - System.currentTimeMillis());
    }

    public static boolean isRinging(Context ctx, String callId) {
        JSONObject current = getActiveCall(ctx);
        return current != null && "RINGING".equals(current.optString("state"))
                && matches(ctx, callId) && remainingRingMs(ctx) > 0;
    }

    public static synchronized boolean markActive(Context ctx, String callId) {
        if (!matches(ctx, callId)) return false;
        JSONObject current = getActiveCall(ctx);
        try {
            current.put("state", "ACTIVE");
            saveActiveCall(ctx, current);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    public static synchronized void clearActiveCall(Context ctx, String callId) {
        JSONObject current = getActiveCall(ctx);
        if (current == null || TextUtils.isEmpty(callId) || callId.equals(current.optString("callId"))) {
            prefs(ctx).edit().remove(KEY_ACTIVE_CALL).apply();
        }
    }

    public static void savePendingAction(Context ctx, String action, String callId) {
        if (TextUtils.isEmpty(action) || TextUtils.isEmpty(callId)) return;
        try {
            JSONObject obj = new JSONObject();
            obj.put("action", action);
            obj.put("callId", callId);
            obj.put("ts", System.currentTimeMillis());
            prefs(ctx).edit().putString(KEY_PENDING_ACTION, obj.toString()).apply();
        } catch (Exception ignored) {}
    }

    public static JSONObject consumePendingAction(Context ctx) {
        String raw = prefs(ctx).getString(KEY_PENDING_ACTION, "");
        if (TextUtils.isEmpty(raw)) return null;
        prefs(ctx).edit().remove(KEY_PENDING_ACTION).apply();
        try {
            JSONObject obj = new JSONObject(raw);
            long ts = obj.optLong("ts", 0L);
            if (System.currentTimeMillis() - ts > 60_000L) return null;
            return obj;
        } catch (Exception e) {
            return null;
        }
    }

    public static void savePendingDeepLink(Context ctx, String targetUrl) {
        if (TextUtils.isEmpty(targetUrl)) return;
        prefs(ctx).edit().putString(KEY_PENDING_DEEP_LINK, targetUrl).apply();
    }

    public static String consumePendingDeepLink(Context ctx) {
        String url = prefs(ctx).getString(KEY_PENDING_DEEP_LINK, "");
        if (!TextUtils.isEmpty(url)) {
            prefs(ctx).edit().remove(KEY_PENDING_DEEP_LINK).apply();
        }
        return url;
    }

    /**
     * Fires an authenticated POST to the Handover RTC backend directly from native background
     * components (e.g., ringing acknowledgement, decline, or accept when WebView is dead).
     */
    public static void postCallActionAsync(Context ctx, String callId, String actionPath) {
        if (TextUtils.isEmpty(callId) || TextUtils.isEmpty(actionPath)) return;
        String baseUrl = getApiBaseUrl(ctx);
        if (TextUtils.isEmpty(baseUrl)) {
            baseUrl = "https://rtc.playstax.xyz";
        }
        String token = getSessionToken(ctx);
        String deviceId = getInstallationId(ctx);
        if (TextUtils.isEmpty(token)) return;

        final String targetBase = baseUrl;
        IO_EXEC.execute(() -> {
            HttpURLConnection conn = null;
            try {
                String cleanBase = targetBase.endsWith("/") ? targetBase.substring(0, targetBase.length() - 1) : targetBase;
                URL url = new URL(cleanBase + "/api/calls/" + callId + "/" + actionPath);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(6000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setRequestProperty("x-session-token", token);

                JSONObject body = new JSONObject();
                body.put("deviceId", deviceId);
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
                conn.getResponseCode();
            } catch (Throwable ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }
}
