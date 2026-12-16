package com.handover.app.audio;

import android.content.Intent;
import android.text.TextUtils;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.handover.app.calling.HandoverCallService;

import org.json.JSONObject;

/**
 * Capacitor Native Bridge unifying persistent background audio rooms and 1:1 private calls
 * on Android with HandoverAudioService / HandoverCallService and ongoing notifications.
 */
@CapacitorPlugin(name = "HandoverAudio")
public class HandoverAudioPlugin extends Plugin {
    private static volatile HandoverAudioPlugin instance;

    @Override
    public void load() {
        super.load();
        instance = this;
        if (com.handover.app.calling.CallNotificationManager.hasNotificationPermission(getContext())) {
            AudioSessionNotificationManager.ensureChannels(getContext());
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null) return;
        String action = intent.getStringExtra("handoverAudioAction");
        if (!TextUtils.isEmpty(action)) {
            JSObject data = new JSObject();
            data.put("action", action);
            data.put("sessionType", intent.getStringExtra("handoverAudioSessionType"));
            String targetId = intent.getStringExtra("handoverAudioTargetId");
            if ("PRIVATE_VOICE_CALL".equals(intent.getStringExtra("handoverAudioSessionType"))) {
                data.put("callId", targetId != null ? targetId : "");
            } else {
                data.put("roomId", targetId != null ? targetId : "");
            }
            notifyListeners("onSessionAction", data);
        }
    }

    public static boolean notifySessionAction(String action, JSONObject extras) {
        HandoverAudioPlugin plugin = instance;
        if (plugin == null) return false;
        JSObject data = new JSObject();
        data.put("action", action);
        if (extras != null) {
            data.put("sessionId", extras.optString("sessionId", ""));
            data.put("sessionType", extras.optString("sessionType", ""));
            data.put("roomId", extras.optString("roomId", ""));
            data.put("callId", extras.optString("callId", ""));
        }
        plugin.notifyListeners("onSessionAction", data);
        return true;
    }

    public static void notifyAudioRouteChanged(String route) {
        HandoverAudioPlugin plugin = instance;
        if (plugin == null) return;
        JSObject data = new JSObject();
        data.put("route", route);
        plugin.notifyListeners("onAudioRouteChanged", data);
    }

    public static void notifyAudioInterrupted(String reason) {
        HandoverAudioPlugin plugin = instance;
        if (plugin == null) return;
        JSObject data = new JSObject();
        data.put("reason", reason);
        plugin.notifyListeners("onAudioInterrupted", data);
    }

    @PluginMethod
    public void syncAuthContext(PluginCall call) {
        NativeAudioStateStore.saveAuthContext(
                getContext(),
                call.getString("supabaseUrl", ""),
                call.getString("supabaseAnonKey", ""),
                call.getString("sessionToken", ""),
                call.getString("userId", ""),
                call.getString("apiBaseUrl", "")
        );
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void startAudioSession(PluginCall call) {
        applySessionUpdate(call, true);
    }

    @PluginMethod
    public void updateAudioSession(PluginCall call) {
        applySessionUpdate(call, false);
    }

    private void applySessionUpdate(PluginCall call, boolean isStart) {
        String sessionId = call.getString("sessionId", "");
        String sessionType = call.getString("sessionType", "PUBLIC_ROOM");
        String roomId = call.getString("roomId", "");
        String callId = call.getString("callId", "");
        if ("PRIVATE_VOICE_CALL".equals(sessionType)
                && !com.handover.app.calling.NativeCallStateStore.matches(getContext(), callId)) {
            call.resolve();
            return;
        }
        String title = call.getString("title", "Handover Audio");
        String role = call.getString("role", "listener");
        boolean canSpeak = call.getBoolean("canSpeak", false);
        boolean micMuted = call.getBoolean("micMuted", true);
        boolean playbackMuted = call.getBoolean("playbackMuted", false);
        String speakerState = call.getString("speakerState", "PUBLIC_ROOM".equals(sessionType) || "PRIVATE_ROOM".equals(sessionType) ? "speaker" : "earpiece");
        String connectionState = call.getString("connectionState", "ACTIVE");
        int participantCount = call.getInt("participantCount", 1);
        long startedAtMs = System.currentTimeMillis();
        Object rawStarted = call.getData().opt("startedAtMs");
        if (rawStarted instanceof Number) {
            startedAtMs = ((Number) rawStarted).longValue();
        }

        try {
            JSONObject obj = new JSONObject();
            obj.put("sessionId", sessionId);
            obj.put("sessionType", sessionType);
            obj.put("roomId", roomId);
            obj.put("callId", callId);
            obj.put("title", title);
            obj.put("role", role);
            obj.put("canSpeak", canSpeak);
            obj.put("micMuted", micMuted);
            obj.put("playbackMuted", playbackMuted);
            obj.put("speakerState", speakerState);
            obj.put("connectionState", connectionState);
            obj.put("participantCount", participantCount);
            obj.put("startedAtMs", startedAtMs);
            NativeAudioStateStore.saveActiveSession(getContext(), obj);
        } catch (Exception ignored) {}

        if ("PRIVATE_VOICE_CALL".equals(sessionType)) {
            // Private calls reuse HandoverCallService (no duplicate foreground services)
            if (HandoverAudioService.isRunning()) {
                HandoverAudioService.stopService(getContext());
            }
            boolean isConnectedOrConnecting = "ACTIVE".equalsIgnoreCase(connectionState)
                    || "CONNECTING".equalsIgnoreCase(connectionState)
                    || "RECONNECTING".equalsIgnoreCase(connectionState);
            boolean wantActive = isConnectedOrConnecting;
            if (isConnectedOrConnecting && HandoverCallService.needsForegroundUpgrade(getContext(), wantActive)) {
                HandoverCallService.startActive(getContext(), callId, title);
            } else {
                AudioSessionNotificationManager.updateCallNotification(
                        getContext(),
                        callId,
                        title,
                        micMuted,
                        connectionState,
                        startedAtMs
                );
            }
            HandoverCallService.setMuted(micMuted);
        } else {
            HandoverAudioService.startOrUpdateRoom(
                    getContext(),
                    roomId,
                    title,
                    role,
                    canSpeak,
                    micMuted,
                    playbackMuted,
                    participantCount,
                    connectionState,
                    startedAtMs,
                    speakerState
            );
        }

        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void endAudioSession(PluginCall call) {
        NativeAudioStateStore.clearActiveSession(getContext());
        HandoverAudioService.stopService(getContext());
        AudioSessionNotificationManager.dismissRoomNotification(getContext());
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void setMicMuted(PluginCall call) {
        boolean muted = call.getBoolean("muted", true);
        JSONObject session = NativeAudioStateStore.getActiveSession(getContext());
        if (session != null) {
            String sessionType = session.optString("sessionType", "");
            boolean isCall = "PRIVATE_VOICE_CALL".equals(sessionType);
            boolean canSpeak = session.optBoolean("canSpeak", false);
            String role = session.optString("role", "listener");
            if (!muted && !isCall && (!canSpeak || !NativeAudioStateStore.isSpeakerRole(role))) {
                JSObject err = new JSObject();
                err.put("ok", false);
                err.put("error", "ROLE_NOT_AUTHORIZED");
                call.resolve(err);
                return;
            }
            try {
                session.put("micMuted", muted);
                NativeAudioStateStore.saveActiveSession(getContext(), session);
            } catch (Exception ignored) {}

            if (isCall) {
                HandoverCallService.setMuted(muted);
                AudioSessionNotificationManager.updateCallNotification(
                        getContext(),
                        session.optString("callId", ""),
                        session.optString("title", "Handover Member"),
                        muted,
                        session.optString("connectionState", "ACTIVE"),
                        session.optLong("startedAtMs", System.currentTimeMillis())
                );
            } else {
                HandoverAudioService.setMicMuted(muted);
                AudioSessionNotificationManager.updateRoomNotification(
                        getContext(),
                        session.optString("roomId", ""),
                        session.optString("title", "Handover Audio Room"),
                        role,
                        canSpeak,
                        muted,
                        session.optBoolean("playbackMuted", false),
                        session.optInt("participantCount", 1),
                        session.optString("connectionState", "ACTIVE"),
                        session.optLong("startedAtMs", System.currentTimeMillis())
                );
            }
        }
        JSObject res = new JSObject();
        res.put("ok", true);
        res.put("muted", muted);
        call.resolve(res);
    }

    @PluginMethod
    public void setPlaybackMuted(PluginCall call) {
        boolean muted = call.getBoolean("muted", false);
        JSONObject session = NativeAudioStateStore.getActiveSession(getContext());
        if (session != null) {
            try {
                session.put("playbackMuted", muted);
                NativeAudioStateStore.saveActiveSession(getContext(), session);
            } catch (Exception ignored) {}

            if (!"PRIVATE_VOICE_CALL".equals(session.optString("sessionType", ""))) {
                AudioSessionNotificationManager.updateRoomNotification(
                        getContext(),
                        session.optString("roomId", ""),
                        session.optString("title", "Handover Audio Room"),
                        session.optString("role", "listener"),
                        session.optBoolean("canSpeak", false),
                        session.optBoolean("micMuted", true),
                        muted,
                        session.optInt("participantCount", 1),
                        session.optString("connectionState", "ACTIVE"),
                        session.optLong("startedAtMs", System.currentTimeMillis())
                );
            }
        }
        JSObject res = new JSObject();
        res.put("ok", true);
        res.put("playbackMuted", muted);
        call.resolve(res);
    }

    @PluginMethod
    public void setAudioRoute(PluginCall call) {
        String route = call.getString("route", "earpiece");
        JSONObject session = NativeAudioStateStore.getActiveSession(getContext());
        String sessionType = session != null ? session.optString("sessionType", "") : "";
        if ("PRIVATE_VOICE_CALL".equals(sessionType)) {
            HandoverCallService.setRoute(getContext(), route);
        } else {
            HandoverAudioService.setRoute(getContext(), route);
        }
        if (session != null) {
            try {
                session.put("speakerState", route);
                NativeAudioStateStore.saveActiveSession(getContext(), session);
            } catch (Exception ignored) {}
        }
        JSObject res = new JSObject();
        res.put("ok", true);
        res.put("route", route);
        call.resolve(res);
    }

    @PluginMethod
    public void getSessionState(PluginCall call) {
        JSObject res = new JSObject();
        res.put("ok", true);
        JSONObject active = NativeAudioStateStore.getActiveSession(getContext());
        if (active != null) {
            try {
                res.put("session", JSObject.fromJSONObject(active));
            } catch (Exception e) {
                res.put("session", null);
            }
        } else {
            res.put("session", null);
        }
        call.resolve(res);
    }

    @PluginMethod
    public void consumePendingAction(PluginCall call) {
        JSObject res = new JSObject();
        res.put("ok", true);
        JSONObject pending = NativeAudioStateStore.consumePendingAction(getContext());
        if (pending != null) {
            res.put("action", pending.optString("action", ""));
            res.put("sessionId", pending.optString("sessionId", ""));
            res.put("sessionType", pending.optString("sessionType", ""));
            res.put("roomId", pending.optString("roomId", ""));
            res.put("callId", pending.optString("callId", ""));
            if (!TextUtils.isEmpty(pending.optString("muted", ""))) {
                res.put("muted", pending.optBoolean("muted", false));
            }
        } else {
            res.put("action", null);
        }
        call.resolve(res);
    }
}
