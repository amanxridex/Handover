package com.handover.app.calling;

import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;
import android.telecom.DisconnectCause;
import android.text.TextUtils;
import android.util.Log;

import androidx.annotation.NonNull;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import org.json.JSONObject;

import java.time.Instant;
import java.util.Map;

/**
 * Firebase Cloud Messaging service for closed-app / background high-priority
 * incoming voice calls, call dismissals, and instant message / activity notifications.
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
        if (data == null || data.isEmpty()) {
            RemoteMessage.Notification notif = remoteMessage.getNotification();
            if (notif != null) {
                CallNotificationManager.showMessageOrActivityNotification(
                        this,
                        notif.getTitle(),
                        notif.getBody(),
                        "/notifications",
                        "fcm-notif"
                );
            }
            return;
        }

        String eventType = data.get("eventType");
        String callId = data.get("callId");

        // 1. Instant Message / Activity push when app is backgrounded or closed
        if ("dm.incoming".equals(eventType) || "notification.activity".equals(eventType)) {
            String title = data.get("title");
            String body = data.get("body");
            String targetUrl = data.get("url");
            String tag = data.get("tag");
            CallNotificationManager.showMessageOrActivityNotification(this, title, body, targetUrl, tag);
            return;
        }

        if (TextUtils.isEmpty(eventType) || TextUtils.isEmpty(callId)) return;

        if (!"call.incoming".equals(eventType)) {
            NativeCallStateStore.markCallSeenIfNew(callId);
            if (!NativeCallStateStore.matches(this, callId)) return;
        }

        if ("call.notification.dismiss".equals(eventType)) {
            String reason = data.get("reason");
            String acceptedDeviceId = data.get("acceptedDeviceId");
            String localDeviceId = NativeCallStateStore.getInstallationId(this);
            boolean sameDeviceAccepted = "accepted".equals(reason)
                    && (TextUtils.isEmpty(acceptedDeviceId)
                    || TextUtils.isEmpty(localDeviceId)
                    || acceptedDeviceId.equals(localDeviceId));

            CallNotificationManager.dismissIncomingNotification(this);
            try {
                Intent closeIncoming = new Intent(IncomingCallActivity.ACTION_CLOSE_INCOMING);
                closeIncoming.setPackage(getPackageName());
                closeIncoming.putExtra(IncomingCallActivity.EXTRA_CALL_ID, callId);
                sendBroadcast(closeIncoming);
            } catch (Throwable ignored) {}

            if (!sameDeviceAccepted) {
                NativeCallStateStore.clearActiveCall(this, callId);
                HandoverConnectionService.disconnectCall(callId, DisconnectCause.CANCELED);
                HandoverCallService.stopService(this);
            }
            return;
        }

        if ("call.cancelled".equals(eventType)
                || "call.missed".equals(eventType)
                || "call.declined".equals(eventType)
                || "call.ended".equals(eventType)
                || "call.failed".equals(eventType)
                || "call.busy".equals(eventType)) {
            NativeCallStateStore.clearActiveCall(this, callId);
            HandoverConnectionService.disconnectCall(callId, DisconnectCause.CANCELED);
            HandoverCallService.stopService(this);

            try {
                Intent closeIncoming = new Intent(IncomingCallActivity.ACTION_CLOSE_INCOMING);
                closeIncoming.setPackage(getPackageName());
                closeIncoming.putExtra(IncomingCallActivity.EXTRA_CALL_ID, callId);
                sendBroadcast(closeIncoming);
            } catch (Throwable ignored) {}
            return;
        }

        if ("call.incoming".equals(eventType)) {
            Log.i("HandoverFCM", "Incoming call FCM received callId=" + callId);
            // Allow 15s clock skew tolerance against server UTC before skipping old call push
            long expiresAtMs = parseIsoToEpochMs(data.get("expiresAt"));
            if (expiresAtMs > 0 && System.currentTimeMillis() > expiresAtMs + 15_000L) {
                Log.w("HandoverFCM", "Skipping expired incoming callId=" + callId);
                return;
            }

            if (!NativeCallStateStore.markCallSeenIfNew(callId)) {
                return;
            }

            String callerId = data.get("callerId");
            String callerName = data.get("callerName");
            String callerAvatar = data.get("callerAvatar");
            String safeName = TextUtils.isEmpty(callerName) ? "Handover Member" : callerName;

            try {
                JSONObject obj = new JSONObject();
                obj.put("callId", callId);
                obj.put("callerId", callerId == null ? "" : callerId);
                obj.put("callerName", safeName);
                obj.put("callerAvatar", callerAvatar == null ? "" : callerAvatar);
                obj.put("expiresAt", data.get("expiresAt"));
                obj.put("direction", "incoming");
                obj.put("state", "RINGING");
                NativeCallStateStore.saveActiveCall(this, obj);
            } catch (Exception ignored) {}

            // Acknowledge ringing to backend immediately so caller sees "Ringing..." once alert presents
            NativeCallStateStore.postCallActionAsync(this, callId, "ringing");

            // Wake locked screen briefly and post full-screen incoming notification immediately
            wakeScreenBriefly();
            CallNotificationManager.showIncomingCallNotification(this, callId, safeName);
            HandoverConnectionService.addIncomingCall(this, callId, safeName);
            HandoverCallService.startIncoming(this, callId, safeName);
            HandoverCallPlugin.notifyIncomingCall(callId, callerId, safeName);
        }
    }

    @SuppressWarnings("deprecation")
    private void wakeScreenBriefly() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null && !pm.isInteractive()) {
                PowerManager.WakeLock wl = pm.newWakeLock(
                        PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP,
                        "Handover:IncomingCallWake"
                );
                wl.setReferenceCounted(false);
                wl.acquire(10_000L);
            }
        } catch (Throwable ignored) {}
    }

    private long parseIsoToEpochMs(String iso) {
        if (TextUtils.isEmpty(iso)) return 0L;
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                return Instant.parse(iso).toEpochMilli();
            }
        } catch (Throwable ignored) {}
        return 0L;
    }
}
