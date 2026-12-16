package com.handover.app.audio;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.text.TextUtils;

import androidx.core.content.ContextCompat;

import com.handover.app.MainActivity;
import com.handover.app.calling.HandoverCallService;
import com.handover.app.calling.HandoverConnectionService;
import com.handover.app.calling.NativeCallStateStore;

import org.json.JSONObject;

/**
 * Handles ongoing notification action buttons for active Audio Rooms and Private Voice Calls:
 * - Mute / Unmute microphone (strictly role-checked + permission-checked)
 * - Mute Audio / Unmute Audio (listener playback only)
 * - Leave Room (respects Host ownership protection when other participants remain)
 * - End Call (authoritative call termination + cleanup)
 * Works whether Handover's WebView is mounted, minimized, suspended, or cold-starting.
 */
public class AudioSessionActionReceiver extends BroadcastReceiver {
    public static final String ACTION_TOGGLE_MIC = "com.handover.app.audio.ACTION_TOGGLE_MIC";
    public static final String ACTION_TOGGLE_PLAYBACK = "com.handover.app.audio.ACTION_TOGGLE_PLAYBACK";
    public static final String ACTION_LEAVE_ROOM = "com.handover.app.audio.ACTION_LEAVE_ROOM";
    public static final String ACTION_END_CALL = "com.handover.app.audio.ACTION_END_CALL";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        String target = intent.getStringExtra("callId");
        if (target != null && !NativeCallStateStore.matches(context, target)) return;
        JSONObject session = NativeAudioStateStore.getActiveSession(context);
        if (session != null && target != null && !target.equals(session.optString("callId"))) return;
        if (session == null) {
            if (ACTION_LEAVE_ROOM.equals(action)) {
                HandoverAudioService.stopService(context);
            } else if (ACTION_END_CALL.equals(action)) {
                HandoverCallService.stopService(context);
            }
            return;
        }

        String sessionType = session.optString("sessionType", "");
        String roomId = session.optString("roomId", "");
        String roomName = session.optString("title", "Handover Audio Room");
        String callId = session.optString("callId", "");
        String role = session.optString("role", "listener");
        boolean canSpeak = session.optBoolean("canSpeak", false);
        boolean micMuted = session.optBoolean("micMuted", true);
        boolean playbackMuted = session.optBoolean("playbackMuted", false);
        int participantCount = session.optInt("participantCount", 1);
        String connState = session.optString("connectionState", "ACTIVE");
        long startedAtMs = session.optLong("startedAtMs", System.currentTimeMillis());
        boolean isCall = "PRIVATE_VOICE_CALL".equals(sessionType);

        if (ACTION_TOGGLE_MIC.equals(action)) {
            boolean wantMuted = !micMuted;

            // Security & permission check before allowing Unmute from notification
            if (!wantMuted) {
                boolean authorizedSpeaker = isCall || (canSpeak && NativeAudioStateStore.isSpeakerRole(role));
                boolean hasMicPerm = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED;
                if (!authorizedSpeaker || !hasMicPerm) {
                    // Never allow unauthorized unmute; bring app forward if permission needed
                    if (!hasMicPerm) {
                        launchMainActivity(context, "return_to_session", sessionType, isCall ? callId : roomId);
                    }
                    return;
                }
            }

            try {
                session.put("micMuted", wantMuted);
                NativeAudioStateStore.saveActiveSession(context, session);
            } catch (Exception ignored) {}

            if (isCall) {
                HandoverCallService.setMuted(wantMuted);
                NativeAudioStateStore.sendCallMediaStateAsync(context, callId, wantMuted);
                AudioSessionNotificationManager.updateCallNotification(
                        context, callId, roomName, wantMuted, connState, startedAtMs
                );
            } else {
                HandoverAudioService.setMicMuted(wantMuted);
                NativeAudioStateStore.sendRoomMicStateAsync(context, roomId, wantMuted);
                AudioSessionNotificationManager.updateRoomNotification(
                        context, roomId, roomName, role, canSpeak, wantMuted, playbackMuted, participantCount, connState, startedAtMs
                );
            }

            emitOrQueue(context, wantMuted ? "mute" : "unmute", session);
            return;
        }

        if (ACTION_TOGGLE_PLAYBACK.equals(action) && !isCall) {
            boolean nextPlaybackMuted = !playbackMuted;
            try {
                session.put("playbackMuted", nextPlaybackMuted);
                NativeAudioStateStore.saveActiveSession(context, session);
            } catch (Exception ignored) {}

            AudioSessionNotificationManager.updateRoomNotification(
                    context, roomId, roomName, role, canSpeak, micMuted, nextPlaybackMuted, participantCount, connState, startedAtMs
            );
            emitOrQueue(context, nextPlaybackMuted ? "mute_playback" : "unmute_playback", session);
            return;
        }

        if (ACTION_LEAVE_ROOM.equals(action) && !isCall) {
            // Host Leaving Through Notification Protection:
            // If host tries to leave while others remain, open the Handover confirmation flow
            // instead of abandoning the room without an active host.
            if ("host".equalsIgnoreCase(role) && participantCount > 1) {
                NativeAudioStateStore.savePendingAction(context, "leave_room", session);
                HandoverAudioPlugin.notifySessionAction("leave_room", session);
                launchMainActivity(context, "leave_room", sessionType, roomId);
                return;
            }

            NativeAudioStateStore.clearActiveSession(context);
            HandoverAudioService.stopService(context);
            NativeAudioStateStore.sendRoomLeaveAsync(context, roomId);
            emitOrQueue(context, "leave_room", session);
            return;
        }

        if (ACTION_END_CALL.equals(action) && isCall) {
            NativeAudioStateStore.clearActiveSession(context);
            HandoverConnectionService.disconnectCall(callId, android.telecom.DisconnectCause.LOCAL);
            HandoverCallService.stopService(context);
            if (!TextUtils.isEmpty(callId)) {
                NativeCallStateStore.postCallActionAsync(context, callId, "end");
                NativeCallStateStore.clearActiveCall(context, callId);
                com.handover.app.calling.HandoverCallPlugin.notifyCallEnded(callId, "notification_end");
            }

        }
    }

    private void emitOrQueue(Context context, String actionName, JSONObject session) {
        boolean delivered = HandoverAudioPlugin.notifySessionAction(actionName, session);
        if (!delivered) {
            NativeAudioStateStore.savePendingAction(context, actionName, session);
        }
    }

    private void launchMainActivity(Context context, String action, String sessionType, String targetId) {
        Intent launch = new Intent(context, MainActivity.class);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        launch.putExtra("handoverAudioAction", action);
        launch.putExtra("handoverAudioSessionType", sessionType == null ? "" : sessionType);
        launch.putExtra("handoverAudioTargetId", targetId == null ? "" : targetId);
        context.startActivity(launch);
    }
}
