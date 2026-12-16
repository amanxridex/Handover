package com.handover.app.audio;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.text.TextUtils;

import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;

import com.handover.app.MainActivity;
import com.handover.app.calling.CallNotificationManager;
import com.handover.app.calling.HandoverCallService;

/**
 * Builds and updates Android ongoing notifications for both:
 * 1) Live Audio Rooms (role-gated controls: Mute/Unmute mic for speakers vs Mute Audio for listeners, Return to Room, Leave Room)
 * 2) Private 1:1 Voice Calls (chronometer, mic status, Mute/Unmute, Return to Call, End Call)
 * Crash-proof on Android 14/15/16 (always guards POST_NOTIFICATIONS and never posts bare CallStyle without foreground service).
 */
public final class AudioSessionNotificationManager {
    public static final String CHANNEL_ONGOING_ROOMS = "handover_ongoing_rooms_v1";
    public static final int ROOM_NOTIFICATION_ID = 44010;

    private AudioSessionNotificationManager() {}

    public static void ensureChannels(Context context) {
        CallNotificationManager.ensureChannels(context);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;

            if (nm.getNotificationChannel(CHANNEL_ONGOING_ROOMS) == null) {
                NotificationChannel roomChannel = new NotificationChannel(
                        CHANNEL_ONGOING_ROOMS,
                        "Live Audio Rooms",
                        NotificationManager.IMPORTANCE_LOW
                );
                roomChannel.setDescription("Ongoing Handover live audio room controls");
                roomChannel.setSound(null, null);
                roomChannel.enableVibration(false);
                roomChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(roomChannel);
            }
        } catch (Throwable ignored) {}
    }

    private static PendingIntent buildReturnPendingIntent(Context context, String sessionType, String targetId, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        intent.putExtra("handoverAudioAction", "return_to_session");
        intent.putExtra("handoverAudioSessionType", sessionType == null ? "" : sessionType);
        intent.putExtra("handoverAudioTargetId", targetId == null ? "" : targetId);
        return PendingIntent.getActivity(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static PendingIntent buildActionBroadcast(Context context, String action, int requestCode) {
        return buildActionBroadcast(context, action, requestCode, null);
    }

    private static PendingIntent buildActionBroadcast(Context context, String action, int requestCode, String callId) {
        Intent intent = new Intent(context, AudioSessionActionReceiver.class);
        if (!TextUtils.isEmpty(callId)) {
            intent.setData(android.net.Uri.fromParts("handover-call", callId, null));
            intent.putExtra("callId", callId);
        }
        intent.setAction(action);
        return PendingIntent.getBroadcast(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    public static Notification buildOngoingRoomNotification(
            Context context,
            String roomId,
            String roomName,
            String role,
            boolean canSpeak,
            boolean micMuted,
            boolean playbackMuted,
            int participantCount,
            String connectionState,
            long startedAtMs
    ) {
        ensureChannels(context);
        String safeTitle = TextUtils.isEmpty(roomName) ? "Handover Audio Room" : roomName;
        String safeRole = TextUtils.isEmpty(role) ? "Listener"
                : Character.toUpperCase(role.charAt(0)) + role.substring(1).toLowerCase();
        boolean reconnecting = "RECONNECTING".equalsIgnoreCase(connectionState);

        String audioStateText = canSpeak
                ? (micMuted ? "Mic muted" : "Mic live")
                : (playbackMuted ? "Audio muted" : "Listening");
        String statusPrefix = reconnecting ? "Reconnecting" : "LIVE";
        String countText = participantCount > 0 ? participantCount + " in room" : "";
        String contentText = statusPrefix + " · " + safeRole + " · " + audioStateText
                + (TextUtils.isEmpty(countText) ? "" : " · " + countText);

        PendingIntent returnPending = buildReturnPendingIntent(context, "AUDIO_ROOM", roomId, 3001);
        PendingIntent leavePending = buildActionBroadcast(context, AudioSessionActionReceiver.ACTION_LEAVE_ROOM, 3002);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ONGOING_ROOMS)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle(safeTitle)
                .setSubText("Handover Audio Room")
                .setContentText(contentText)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(contentText))
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(returnPending);

        if (startedAtMs > 0 && !reconnecting) {
            builder.setWhen(startedAtMs).setShowWhen(true).setUsesChronometer(true);
        }

        if (canSpeak) {
            PendingIntent toggleMicPending = buildActionBroadcast(context, AudioSessionActionReceiver.ACTION_TOGGLE_MIC, 3003);
            String micLabel = micMuted ? "Unmute" : "Mute";
            builder.addAction(android.R.drawable.ic_lock_silent_mode, micLabel, toggleMicPending);
        } else {
            PendingIntent togglePlaybackPending = buildActionBroadcast(context, AudioSessionActionReceiver.ACTION_TOGGLE_PLAYBACK, 3004);
            String playbackLabel = playbackMuted ? "Unmute Audio" : "Mute Audio";
            builder.addAction(android.R.drawable.ic_lock_silent_mode, playbackLabel, togglePlaybackPending);
        }

        builder.addAction(android.R.drawable.ic_menu_revert, "Return to Room", returnPending);
        builder.addAction(android.R.drawable.ic_menu_close_clear_cancel, "Leave Room", leavePending);

        return builder.build();
    }

    public static Notification buildOngoingCallNotification(
            Context context,
            String callId,
            String peerName,
            boolean micMuted,
            String connectionState,
            long startedAtMs
    ) {
        return buildOngoingCallNotificationCompat(context, callId, peerName, micMuted, connectionState, startedAtMs, true);
    }

    public static Notification buildFallbackOngoingCallNotification(
            Context context,
            String callId,
            String peerName,
            boolean micMuted,
            String connectionState,
            long startedAtMs
    ) {
        return buildOngoingCallNotificationCompat(context, callId, peerName, micMuted, connectionState, startedAtMs, false);
    }

    private static Notification buildOngoingCallNotificationCompat(
            Context context,
            String callId,
            String peerName,
            boolean micMuted,
            String connectionState,
            long startedAtMs,
            boolean allowCallStyle
    ) {
        ensureChannels(context);
        String safeName = TextUtils.isEmpty(peerName) ? "Handover Member" : peerName;
        boolean reconnecting = "RECONNECTING".equalsIgnoreCase(connectionState);
        boolean active = "ACTIVE".equalsIgnoreCase(connectionState);
        String connLabel = reconnecting ? "Reconnecting..." : (active ? "Connected" : "Connecting...");
        String micLabel = micMuted ? "Mic muted" : "Mic active";
        String summary = "Handover Voice Call · " + connLabel + " · " + micLabel;

        PendingIntent returnPending = buildReturnPendingIntent(context, "PRIVATE_VOICE_CALL", callId, 3101);
        PendingIntent toggleMicPending = buildActionBroadcast(context, AudioSessionActionReceiver.ACTION_TOGGLE_MIC, 3102, callId);
        PendingIntent endCallPending = buildActionBroadcast(context, AudioSessionActionReceiver.ACTION_END_CALL, 3103, callId);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CallNotificationManager.CHANNEL_ONGOING_CALLS)
                .setSmallIcon(android.R.drawable.sym_call_outgoing)
                .setContentTitle(safeName)
                .setSubText("Handover")
                .setContentText(summary)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(returnPending);

        if (startedAtMs > 0 && active) {
            builder.setWhen(startedAtMs).setShowWhen(true).setUsesChronometer(true);
        }

        if (allowCallStyle) {
            try {
                Person peer = new Person.Builder().setName(safeName).setImportant(true).build();
                builder.setStyle(NotificationCompat.CallStyle.forOngoingCall(peer, endCallPending));
                builder.addAction(android.R.drawable.ic_lock_silent_mode, micMuted ? "Unmute" : "Mute", toggleMicPending);
                return builder.build();
            } catch (Throwable ignored) {
                // Fall back to standard action notification below
            }
        }

        return new NotificationCompat.Builder(context, CallNotificationManager.CHANNEL_ONGOING_CALLS)
                .setSmallIcon(android.R.drawable.sym_call_outgoing)
                .setContentTitle(safeName)
                .setSubText("Handover Voice Call")
                .setContentText(summary)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(returnPending)
                .addAction(android.R.drawable.ic_lock_silent_mode, micMuted ? "Unmute" : "Mute", toggleMicPending)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "End Call", endCallPending)
                .build();
    }

    public static void updateRoomNotification(
            Context context,
            String roomId,
            String roomName,
            String role,
            boolean canSpeak,
            boolean micMuted,
            boolean playbackMuted,
            int participantCount,
            String connectionState,
            long startedAtMs
    ) {
        if (!CallNotificationManager.hasNotificationPermission(context)) return;
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            Notification notif = buildOngoingRoomNotification(
                    context, roomId, roomName, role, canSpeak, micMuted,
                    playbackMuted, participantCount, connectionState, startedAtMs
            );
            nm.notify(ROOM_NOTIFICATION_ID, notif);
        } catch (Throwable ignored) {}
    }

    public static void updateCallNotification(
            Context context,
            String callId,
            String peerName,
            boolean micMuted,
            String connectionState,
            long startedAtMs
    ) {
        if (!CallNotificationManager.hasNotificationPermission(context)) return;
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            // The service may have stopped since this update was queued. A standalone
            // CallStyle notification can be rejected asynchronously by Android.
            Notification notif = buildFallbackOngoingCallNotification(
                    context, callId, peerName, micMuted, connectionState, startedAtMs);
            nm.notify(CallNotificationManager.ONGOING_NOTIFICATION_ID, notif);
        } catch (Throwable e) {
            try {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    Notification fallback = buildFallbackOngoingCallNotification(
                            context, callId, peerName, micMuted, connectionState, startedAtMs
                    );
                    nm.notify(CallNotificationManager.ONGOING_NOTIFICATION_ID, fallback);
                }
            } catch (Throwable ignored) {}
        }
    }

    public static void dismissRoomNotification(Context context) {
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(ROOM_NOTIFICATION_ID);
            }
        } catch (Throwable ignored) {}
    }
}
