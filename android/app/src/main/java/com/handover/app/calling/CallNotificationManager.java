package com.handover.app.calling;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.content.ContextCompat;

import com.handover.app.MainActivity;
import com.handover.app.R;

/**
 * Manages high-priority CallStyle incoming call notifications, full-screen intent
 * permission fallback, ongoing call fallback notifications, and message/activity channels.
 */
public final class CallNotificationManager {
    public static final String CHANNEL_INCOMING_CALLS = "handover_incoming_calls_v2";
    public static final String CHANNEL_ONGOING_CALLS = "handover_ongoing_calls_v1";
    public static final String CHANNEL_MESSAGES = "handover_messages_v1";
    public static final int INCOMING_NOTIFICATION_ID = 44001;
    public static final int ONGOING_NOTIFICATION_ID = 44002;

    private CallNotificationManager() {}

    public static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;

            if (nm.getNotificationChannel(CHANNEL_INCOMING_CALLS) == null) {
                Uri ringUri = Uri.parse("android.resource://" + context.getPackageName() + "/" + R.raw.handover_ringtone);
                NotificationChannel incoming = new NotificationChannel(
                        CHANNEL_INCOMING_CALLS,
                        "Incoming Voice Calls",
                        NotificationManager.IMPORTANCE_HIGH
                );
                incoming.setDescription("High-priority incoming Handover voice calls");
                incoming.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                incoming.enableVibration(true);
                incoming.setBypassDnd(true);
                incoming.setSound(
                        ringUri,
                        new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build()
                );
                nm.createNotificationChannel(incoming);
            }

            if (nm.getNotificationChannel(CHANNEL_ONGOING_CALLS) == null) {
                NotificationChannel ongoing = new NotificationChannel(
                        CHANNEL_ONGOING_CALLS,
                        "Ongoing Voice Calls",
                        NotificationManager.IMPORTANCE_LOW
                );
                ongoing.setDescription("Active Handover voice call status");
                ongoing.setSound(null, null);
                ongoing.enableVibration(false);
                nm.createNotificationChannel(ongoing);
            }

            if (nm.getNotificationChannel(CHANNEL_MESSAGES) == null) {
                NotificationChannel messages = new NotificationChannel(
                        CHANNEL_MESSAGES,
                        "Messages & Activity",
                        NotificationManager.IMPORTANCE_HIGH
                );
                messages.setDescription("Real-time messages, replies, and activity on Handover");
                messages.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                messages.enableVibration(true);
                nm.createNotificationChannel(messages);
            }
        } catch (Throwable ignored) {}
    }

    public static boolean canUseFullScreenIntent(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return true;
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            return nm != null && nm.canUseFullScreenIntent();
        } catch (Throwable t) {
            return false;
        }
    }

    public static boolean hasNotificationPermission(Context context) {
        try {
            boolean enabled = NotificationManagerCompat.from(context).areNotificationsEnabled();
            if (!enabled) return false;
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
            return ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
        } catch (Throwable t) {
            return false;
        }
    }

    public static Notification buildIncomingCallNotification(
            Context context,
            String callId,
            String callerName,
            boolean preferCallStyle
    ) {
        ensureChannels(context);
        String safeName = (callerName == null || callerName.trim().isEmpty()) ? "Handover Member" : callerName.trim();
        String safeCallId = callId == null ? "" : callId;

        Intent fullScreenIntent = new Intent(context, IncomingCallActivity.class);
        fullScreenIntent.setData(android.net.Uri.fromParts("handover-call", safeCallId, null));
        fullScreenIntent.putExtra(IncomingCallActivity.EXTRA_CALL_ID, safeCallId);
        fullScreenIntent.putExtra(IncomingCallActivity.EXTRA_CALLER_NAME, safeName);
        fullScreenIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        PendingIntent fullScreenPending = PendingIntent.getActivity(
                context,
                1001,
                fullScreenIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        // Notification taps must launch the Activity directly, including on cold starts.
        Intent acceptIntent = new Intent(fullScreenIntent);
        acceptIntent.setAction(CallActionReceiver.ACTION_ACCEPT);
        PendingIntent acceptPending = PendingIntent.getActivity(
                context, 1002, acceptIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent declineIntent = new Intent(context, CallActionReceiver.class);
        declineIntent.setAction(CallActionReceiver.ACTION_DECLINE);
        declineIntent.setData(android.net.Uri.fromParts("handover-call", safeCallId, null));
        declineIntent.putExtra(CallActionReceiver.EXTRA_CALL_ID, safeCallId);
        PendingIntent declinePending = PendingIntent.getBroadcast(
                context,
                1003,
                declineIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        boolean hasFullScreen = canUseFullScreenIntent(context);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_INCOMING_CALLS)
                .setSmallIcon(android.R.drawable.sym_call_incoming)
                .setContentTitle(safeName)
                .setContentText("Incoming Handover Voice Call")
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(false)
                .setTimeoutAfter(Math.max(1L, NativeCallStateStore.remainingRingMs(context)))
                .setContentIntent(fullScreenPending)
                .setFullScreenIntent(fullScreenPending, true);

        if (preferCallStyle) {
            try {
                Person caller = new Person.Builder().setName(safeName).setImportant(true).build();
                builder.setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, declinePending, acceptPending));
                return builder.build();
            } catch (Throwable ignored) {}
        }

        builder.addAction(0, "Decline", declinePending)
               .addAction(0, "Answer", acceptPending);
        return builder.build();
    }

    public static void showIncomingCallNotification(Context context, String callId, String callerName) {
        ensureChannels(context);
        if (!hasNotificationPermission(context)) return;

        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        try {
            Notification preferred = buildIncomingCallNotification(context, callId, callerName, true);
            nm.notify(INCOMING_NOTIFICATION_ID, preferred);
        } catch (Throwable e) {
            try {
                Notification fallback = buildIncomingCallNotification(context, callId, callerName, false);
                nm.notify(INCOMING_NOTIFICATION_ID, fallback);
            } catch (Throwable ignored) {}
        }
    }

    public static void showMessageOrActivityNotification(
            Context context,
            String title,
            String body,
            String targetUrl,
            String tag
    ) {
        ensureChannels(context);
        if (!hasNotificationPermission(context)) return;

        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String safeTitle = (title == null || title.trim().isEmpty()) ? "Handover" : title.trim();
        String safeBody = body == null ? "" : body.trim();
        String safeUrl = (targetUrl == null || targetUrl.trim().isEmpty()) ? "/chat" : targetUrl.trim();
        String safeTag = (tag == null || tag.trim().isEmpty()) ? "msg-" + System.currentTimeMillis() : tag.trim();

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openIntent.putExtra("handoverTargetUrl", safeUrl);

        int reqCode = Math.abs(safeTag.hashCode()) % 50000 + 10000;
        PendingIntent pending = PendingIntent.getActivity(
                context,
                reqCode,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        try {
            Notification notif = new NotificationCompat.Builder(context, CHANNEL_MESSAGES)
                    .setSmallIcon(android.R.drawable.stat_notify_chat)
                    .setContentTitle(safeTitle)
                    .setContentText(safeBody)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
                    .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setAutoCancel(true)
                    .setContentIntent(pending)
                    .build();
            nm.notify(safeTag, 45001, notif);
        } catch (Throwable ignored) {}
    }

    public static Notification buildFallbackOngoingCallNotification(Context context, String callId, String peerName, boolean isOutgoing) {
        ensureChannels(context);
        String safeName = (peerName == null || peerName.trim().isEmpty()) ? "Handover Member" : peerName.trim();

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent openPending = PendingIntent.getActivity(
                context,
                2001,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent hangUpIntent = new Intent(context, CallActionReceiver.class);
        hangUpIntent.setAction(CallActionReceiver.ACTION_END);
        hangUpIntent.setData(android.net.Uri.fromParts("handover-call", callId, null));
        hangUpIntent.putExtra(CallActionReceiver.EXTRA_CALL_ID, callId == null ? "" : callId);
        PendingIntent hangUpPending = PendingIntent.getBroadcast(
                context,
                2002,
                hangUpIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        return new NotificationCompat.Builder(context, CHANNEL_ONGOING_CALLS)
                .setSmallIcon(android.R.drawable.sym_call_outgoing)
                .setContentTitle(safeName)
                .setContentText(isOutgoing ? "Calling on Handover..." : "Handover Voice Call")
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(openPending)
                .addAction(0, "Hang Up", hangUpPending)
                .build();
    }

    public static Notification buildOngoingCallNotification(Context context, String callId, String peerName, boolean isOutgoing) {
        ensureChannels(context);
        String safeName = (peerName == null || peerName.trim().isEmpty()) ? "Handover Member" : peerName.trim();

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent openPending = PendingIntent.getActivity(
                context,
                2001,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent hangUpIntent = new Intent(context, CallActionReceiver.class);
        hangUpIntent.setAction(CallActionReceiver.ACTION_END);
        hangUpIntent.setData(android.net.Uri.fromParts("handover-call", callId, null));
        hangUpIntent.putExtra(CallActionReceiver.EXTRA_CALL_ID, callId == null ? "" : callId);
        PendingIntent hangUpPending = PendingIntent.getBroadcast(
                context,
                2002,
                hangUpIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        try {
            Person peer = new Person.Builder().setName(safeName).setImportant(true).build();
            return new NotificationCompat.Builder(context, CHANNEL_ONGOING_CALLS)
                    .setSmallIcon(android.R.drawable.sym_call_outgoing)
                    .setContentTitle(safeName)
                    .setContentText(isOutgoing ? "Calling on Handover..." : "Handover Voice Call")
                    .setCategory(NotificationCompat.CATEGORY_CALL)
                    .setPriority(NotificationCompat.PRIORITY_LOW)
                    .setOngoing(true)
                    .setOnlyAlertOnce(true)
                    .setContentIntent(openPending)
                    .setStyle(NotificationCompat.CallStyle.forOngoingCall(peer, hangUpPending))
                    .build();
        } catch (Throwable ignored) {
            return buildFallbackOngoingCallNotification(context, callId, safeName, isOutgoing);
        }
    }

    public static void dismissIncomingNotification(Context context) {
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(INCOMING_NOTIFICATION_ID);
            }
        } catch (Throwable ignored) {}
    }

    public static void dismissAllCallNotifications(Context context) {
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(INCOMING_NOTIFICATION_ID);
                nm.cancel(ONGOING_NOTIFICATION_ID);
            }
        } catch (Throwable ignored) {}
    }
}
