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
import androidx.core.app.Person;
import androidx.core.content.ContextCompat;

import com.handover.app.MainActivity;
import com.handover.app.R;

/**
 * Manages high-priority CallStyle incoming call notifications, full-screen intent
 * permission fallback, and ongoing foreground call notifications.
 */
public final class CallNotificationManager {
    public static final String CHANNEL_INCOMING_CALLS = "handover_incoming_calls_v1";
    public static final String CHANNEL_ONGOING_CALLS = "handover_ongoing_calls_v1";
    public static final int INCOMING_NOTIFICATION_ID = 44001;
    public static final int ONGOING_NOTIFICATION_ID = 44002;

    private CallNotificationManager() {}

    public static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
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
    }

    public static boolean canUseFullScreenIntent(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return true;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && nm.canUseFullScreenIntent();
    }

    public static void showIncomingCallNotification(Context context, String callId, String callerName) {
        ensureChannels(context);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String safeName = (callerName == null || callerName.isEmpty()) ? "Handover Member" : callerName;

        Intent fullScreenIntent = new Intent(context, IncomingCallActivity.class);
        fullScreenIntent.putExtra(IncomingCallActivity.EXTRA_CALL_ID, callId);
        fullScreenIntent.putExtra(IncomingCallActivity.EXTRA_CALLER_NAME, safeName);
        fullScreenIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        PendingIntent fullScreenPending = PendingIntent.getActivity(
                context,
                1001,
                fullScreenIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent acceptIntent = new Intent(context, CallActionReceiver.class);
        acceptIntent.setAction(CallActionReceiver.ACTION_ACCEPT);
        acceptIntent.putExtra(CallActionReceiver.EXTRA_CALL_ID, callId);
        acceptIntent.putExtra(CallActionReceiver.EXTRA_CALLER_NAME, safeName);
        PendingIntent acceptPending = PendingIntent.getBroadcast(
                context,
                1002,
                acceptIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent declineIntent = new Intent(context, CallActionReceiver.class);
        declineIntent.setAction(CallActionReceiver.ACTION_DECLINE);
        declineIntent.putExtra(CallActionReceiver.EXTRA_CALL_ID, callId);
        PendingIntent declinePending = PendingIntent.getBroadcast(
                context,
                1003,
                declineIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        boolean hasFullScreen = canUseFullScreenIntent(context);
        Person caller = new Person.Builder().setName(safeName).setImportant(true).build();
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_INCOMING_CALLS)
                .setSmallIcon(android.R.drawable.sym_call_incoming)
                .setContentTitle(safeName)
                .setContentText("Handover Voice Call")
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(false)
                .setContentIntent(fullScreenPending);

        if (hasFullScreen) {
            builder.setFullScreenIntent(fullScreenPending, true);
            builder.setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, declinePending, acceptPending));
        } else {
            builder.addAction(0, "Decline", declinePending);
            builder.addAction(0, "Answer", acceptPending);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }

        try {
            nm.notify(INCOMING_NOTIFICATION_ID, builder.build());
        } catch (RuntimeException e) {
            // Fallback without CallStyle on strict Android 14/15/16 OEM devices
            NotificationCompat.Builder fallback = new NotificationCompat.Builder(context, CHANNEL_INCOMING_CALLS)
                    .setSmallIcon(android.R.drawable.sym_call_incoming)
                    .setContentTitle(safeName)
                    .setContentText("Incoming Handover Voice Call")
                    .setCategory(NotificationCompat.CATEGORY_CALL)
                    .setPriority(NotificationCompat.PRIORITY_MAX)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setOngoing(true)
                    .setAutoCancel(false)
                    .setContentIntent(fullScreenPending)
                    .addAction(0, "Decline", declinePending)
                    .addAction(0, "Answer", acceptPending);
            try {
                nm.notify(INCOMING_NOTIFICATION_ID, fallback.build());
            } catch (RuntimeException ignored) {}
        }
    }

    public static Notification buildFallbackOngoingCallNotification(Context context, String callId, String peerName, boolean isOutgoing) {
        ensureChannels(context);
        String safeName = (peerName == null || peerName.isEmpty()) ? "Handover Member" : peerName;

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
        hangUpIntent.putExtra(CallActionReceiver.EXTRA_CALL_ID, callId);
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
                .setContentIntent(openPending)
                .addAction(0, "Hang Up", hangUpPending)
                .build();
    }

    public static Notification buildOngoingCallNotification(Context context, String callId, String peerName, boolean isOutgoing) {
        ensureChannels(context);
        String safeName = (peerName == null || peerName.isEmpty()) ? "Handover Member" : peerName;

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
        hangUpIntent.putExtra(CallActionReceiver.EXTRA_CALL_ID, callId);
        PendingIntent hangUpPending = PendingIntent.getBroadcast(
                context,
                2002,
                hangUpIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Person peer = new Person.Builder().setName(safeName).setImportant(true).build();
        return new NotificationCompat.Builder(context, CHANNEL_ONGOING_CALLS)
                .setSmallIcon(android.R.drawable.sym_call_outgoing)
                .setContentTitle(safeName)
                .setContentText(isOutgoing ? "Calling on Handover..." : "Handover Voice Call")
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setOngoing(true)
                .setContentIntent(openPending)
                .setStyle(NotificationCompat.CallStyle.forOngoingCall(peer, hangUpPending))
                .build();
    }

    public static void dismissIncomingNotification(Context context) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancel(INCOMING_NOTIFICATION_ID);
        }
    }

    public static void dismissAllCallNotifications(Context context) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancel(INCOMING_NOTIFICATION_ID);
            nm.cancel(ONGOING_NOTIFICATION_ID);
        }
    }
}
