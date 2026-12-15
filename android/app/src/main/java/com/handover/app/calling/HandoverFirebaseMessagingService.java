package com.handover.app.calling;

import android.content.Intent;
import android.telecom.DisconnectCause;
import android.text.TextUtils;

import androidx.annotation.NonNull;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import org.json.JSONObject;

import java.time.Instant;
import java.util.Map;

/**
 * Firebase Cloud Messaging service used EXCLUSIVELY for high-priority OS call
 * wakeups and incoming call notification dismissal.
 */
public class HandoverFirebaseMessagingService extends FirebaseMessagingService {

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        NativeCallStateStore.saveFcmToken(this, token);
        HandoverCallPlugin.notifyPushToken("android", "fcm", token);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        Map<String, String> data = remoteMessage.getData();
        if (data == null || data.isEmpty()) return;

        String eventType = data.get("eventType");
        String callId = data.get("callId");
        if (TextUtils.isEmpty(eventType) || TextUtils.isEmpty(callId)) return;

        if ("call.notification.dismiss".equals(eventType)
                || "call.cancelled".equals(eventType)
                || "call.missed".equals(eventType)) {
            NativeCallStateStore.clearActiveCall(this, callId);
            HandoverConnectionService.disconnectCall(callId, DisconnectCause.CANCELED);
            HandoverCallService.stopService(this);

            Intent closeIncoming = new Intent(IncomingCallActivity.ACTION_CLOSE_INCOMING);
            closeIncoming.setPackage(getPackageName());
            closeIncoming.putExtra(IncomingCallActivity.EXTRA_CALL_ID, callId);
            sendBroadcast(closeIncoming);
            return;
        }

        if ("call.incoming".equals(eventType)) {
            // Never ring an expired call after delayed push delivery
            long expiresAtMs = parseIsoToEpochMs(data.get("expiresAt"));
            if (expiresAtMs > 0 && System.currentTimeMillis() >= expiresAtMs) {
                return;
            }

            if (!NativeCallStateStore.markCallSeenIfNew(callId)) {
                return;
            }

            String callerId = data.get("callerId");
            String callerName = data.get("callerName");
            String callerAvatar = data.get("callerAvatar");

            try {
                JSONObject obj = new JSONObject();
                obj.put("callId", callId);
                obj.put("callerId", callerId == null ? "" : callerId);
                obj.put("callerName", callerName == null ? "Handover Member" : callerName);
                obj.put("callerAvatar", callerAvatar == null ? "" : callerAvatar);
                obj.put("expiresAt", data.get("expiresAt"));
                obj.put("direction", "incoming");
                obj.put("state", "RINGING");
                NativeCallStateStore.saveActiveCall(this, obj);
            } catch (Exception ignored) {}

            // Acknowledge ringing to backend immediately so caller only sees "Ringing..." after alert presentation
            NativeCallStateStore.postCallActionAsync(this, callId, "ringing");

            HandoverConnectionService.addIncomingCall(this, callId, callerName);
            HandoverCallService.startIncoming(this, callId, callerName);
            HandoverCallPlugin.notifyIncomingCall(callId, callerId, callerName);
        }
    }

    private long parseIsoToEpochMs(String iso) {
        if (TextUtils.isEmpty(iso)) return 0L;
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                return Instant.parse(iso).toEpochMilli();
            }
        } catch (Exception ignored) {}
        return 0L;
    }
}
