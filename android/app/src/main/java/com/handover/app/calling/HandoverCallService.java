package com.handover.app.calling;

import android.Manifest;
import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

import com.handover.app.audio.AudioSessionNotificationManager;

/**
 * Foreground service keeping Handover voice calls alive in the background,
 * managing audio focus, earpiece/speaker/Bluetooth routing, proximity wake-lock,
 * and original Handover ringtone/vibration playback. Crash-proofed for Android 14/15/16.
 */
public class HandoverCallService extends Service {
    public static final String CMD_INCOMING = "incoming";
    public static final String CMD_OUTGOING = "outgoing";
    public static final String CMD_ACTIVE = "active";
    public static final String CMD_ROUTE = "route";
    public static final String CMD_MUTE = "mute";
    public static final String CMD_STOP = "stop";

    public static final String EXTRA_CALL_ID = "callId";
    public static final String EXTRA_PEER_NAME = "peerName";
    public static final String EXTRA_ROUTE = "route";
    public static final String EXTRA_MUTED = "muted";

    private static volatile NativeAudioManager audioManagerInstance;
    private static volatile String activeCallId = "";
    private static volatile boolean running = false;

    public static boolean isRunning() {
        return running;
    }

    public static void startIncoming(Context ctx, String callId, String callerName) {
        Intent intent = new Intent(ctx, HandoverCallService.class);
        intent.setAction(CMD_INCOMING);
        intent.putExtra(EXTRA_CALL_ID, callId);
        intent.putExtra(EXTRA_PEER_NAME, callerName);
        startCompat(ctx, intent);
    }

    public static void startOutgoing(Context ctx, String callId, String peerName) {
        Intent intent = new Intent(ctx, HandoverCallService.class);
        intent.setAction(CMD_OUTGOING);
        intent.putExtra(EXTRA_CALL_ID, callId);
        intent.putExtra(EXTRA_PEER_NAME, peerName);
        startCompat(ctx, intent);
    }

    public static void startActive(Context ctx, String callId, String peerName) {
        Intent intent = new Intent(ctx, HandoverCallService.class);
        intent.setAction(CMD_ACTIVE);
        intent.putExtra(EXTRA_CALL_ID, callId);
        intent.putExtra(EXTRA_PEER_NAME, peerName);
        startCompat(ctx, intent);
    }

    public static void setRoute(Context ctx, String route) {
        if (audioManagerInstance != null) {
            try {
                audioManagerInstance.setAudioRoute(route);
            } catch (Throwable ignored) {}
            return;
        }
        try {
            Intent intent = new Intent(ctx, HandoverCallService.class);
            intent.setAction(CMD_ROUTE);
            intent.putExtra(EXTRA_ROUTE, route);
            ctx.startService(intent);
        } catch (Throwable ignored) {}
    }

    public static void setMuted(boolean muted) {
        if (audioManagerInstance != null) {
            try {
                audioManagerInstance.setMicrophoneMuted(muted);
            } catch (Throwable ignored) {}
        }
    }

    public static void stopService(Context ctx) {
        running = false;
        CallNotificationManager.dismissAllCallNotifications(ctx);
        if (audioManagerInstance != null) {
            try {
                audioManagerInstance.deactivateVoiceAudioSession();
            } catch (Throwable ignored) {}
        }
        try {
            ctx.stopService(new Intent(ctx, HandoverCallService.class));
        } catch (Throwable ignored) {}
    }

    private static void startCompat(Context ctx, Intent intent) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(ctx, intent);
            } else {
                ctx.startService(intent);
            }
        } catch (Throwable e) {
            running = false;
            if (CMD_INCOMING.equals(intent.getAction())) {
                CallNotificationManager.showIncomingCallNotification(
                        ctx,
                        intent.getStringExtra(EXTRA_CALL_ID),
                        intent.getStringExtra(EXTRA_PEER_NAME)
                );
            }
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        audioManagerInstance = new NativeAudioManager(this);
        CallNotificationManager.ensureChannels(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        String callId = intent != null ? intent.getStringExtra(EXTRA_CALL_ID) : activeCallId;
        String peerName = intent != null ? intent.getStringExtra(EXTRA_PEER_NAME) : "Handover Voice Call";
        if (callId != null && !callId.isEmpty()) {
            activeCallId = callId;
        }

        if (CMD_STOP.equals(action)) {
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (CMD_ROUTE.equals(action) && intent != null) {
            try {
                audioManagerInstance.setAudioRoute(intent.getStringExtra(EXTRA_ROUTE));
            } catch (Throwable ignored) {}
            return START_NOT_STICKY;
        }

        if (CMD_MUTE.equals(action) && intent != null) {
            try {
                audioManagerInstance.setMicrophoneMuted(intent.getBooleanExtra(EXTRA_MUTED, false));
            } catch (Throwable ignored) {}
            return START_NOT_STICKY;
        }

        if (CMD_INCOMING.equals(action)) {
            Notification notif = CallNotificationManager.buildIncomingCallNotification(this, activeCallId, peerName, true);
            Notification fallbackNotif = CallNotificationManager.buildIncomingCallNotification(this, activeCallId, peerName, false);
            startForegroundWithTypes(CallNotificationManager.INCOMING_NOTIFICATION_ID, notif, false, fallbackNotif);
            try {
                audioManagerInstance.startIncomingRingtoneAndVibration();
            } catch (Throwable ignored) {}
            return START_NOT_STICKY;
        }

        if (CMD_OUTGOING.equals(action)) {
            Notification notif = CallNotificationManager.buildOngoingCallNotification(this, activeCallId, peerName, true);
            Notification fallbackNotif = CallNotificationManager.buildFallbackOngoingCallNotification(this, activeCallId, peerName, true);
            startForegroundWithTypes(CallNotificationManager.ONGOING_NOTIFICATION_ID, notif, true, fallbackNotif);
            try {
                audioManagerInstance.activateVoiceAudioSession();
            } catch (Throwable ignored) {}
            return START_STICKY;
        }

        if (CMD_ACTIVE.equals(action)) {
            CallNotificationManager.dismissIncomingNotification(this);
            Notification notif = AudioSessionNotificationManager.buildOngoingCallNotification(
                    this, activeCallId, peerName, false, "ACTIVE", System.currentTimeMillis()
            );
            Notification fallbackNotif = AudioSessionNotificationManager.buildFallbackOngoingCallNotification(
                    this, activeCallId, peerName, false, "ACTIVE", System.currentTimeMillis()
            );
            startForegroundWithTypes(CallNotificationManager.ONGOING_NOTIFICATION_ID, notif, true, fallbackNotif);
            try {
                audioManagerInstance.activateVoiceAudioSession();
                HandoverConnectionService.markActive(activeCallId);
            } catch (Throwable ignored) {}
            return START_STICKY;
        }

        return START_NOT_STICKY;
    }

    private void startForegroundWithTypes(
            int notificationId,
            Notification notif,
            boolean includeMicrophoneIfPermitted,
            Notification fallbackNotif
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            boolean hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED;
            int types = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL;
            if (includeMicrophoneIfPermitted && hasMic) {
                types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            }
            try {
                startForeground(notificationId, notif, types);
                running = true;
                return;
            } catch (Throwable e) {
                try {
                    startForeground(
                            notificationId,
                            fallbackNotif != null ? fallbackNotif : notif,
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                    );
                    running = true;
                    return;
                } catch (Throwable ignored) {
                    running = false;
                    stopSelf();
                }
            }
        } else {
            try {
                startForeground(notificationId, notif);
                running = true;
            } catch (Throwable ignored) {
                running = false;
            }
        }
    }

    private void stopForegroundCompat() {
        running = false;
        if (audioManagerInstance != null) {
            try {
                audioManagerInstance.deactivateVoiceAudioSession();
            } catch (Throwable ignored) {}
        }
        CallNotificationManager.dismissAllCallNotifications(this);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public void onDestroy() {
        stopForegroundCompat();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
