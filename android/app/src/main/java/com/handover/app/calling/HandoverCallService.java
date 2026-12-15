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
 * and original Handover ringtone/vibration playback.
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
            audioManagerInstance.setAudioRoute(route);
            return;
        }
        Intent intent = new Intent(ctx, HandoverCallService.class);
        intent.setAction(CMD_ROUTE);
        intent.putExtra(EXTRA_ROUTE, route);
        ctx.startService(intent);
    }

    public static void setMuted(boolean muted) {
        if (audioManagerInstance != null) {
            audioManagerInstance.setMicrophoneMuted(muted);
        }
    }

    public static void stopService(Context ctx) {
        CallNotificationManager.dismissAllCallNotifications(ctx);
        if (audioManagerInstance != null) {
            audioManagerInstance.deactivateVoiceAudioSession();
        }
        ctx.stopService(new Intent(ctx, HandoverCallService.class));
    }

    private static void startCompat(Context ctx, Intent intent) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(ctx, intent);
            } else {
                ctx.startService(intent);
            }
        } catch (RuntimeException e) {
            // Background FGS restriction fallback on Android 12+: still show safe incoming notification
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
            audioManagerInstance.setAudioRoute(intent.getStringExtra(EXTRA_ROUTE));
            return START_STICKY;
        }

        if (CMD_MUTE.equals(action) && intent != null) {
            audioManagerInstance.setMicrophoneMuted(intent.getBooleanExtra(EXTRA_MUTED, false));
            return START_STICKY;
        }

        if (CMD_INCOMING.equals(action)) {
            Notification notif = CallNotificationManager.buildOngoingCallNotification(this, activeCallId, peerName, false);
            Notification fallbackNotif = CallNotificationManager.buildFallbackOngoingCallNotification(this, activeCallId, peerName, false);
            startForegroundWithTypes(notif, false, fallbackNotif);
            try {
                CallNotificationManager.showIncomingCallNotification(this, activeCallId, peerName);
            } catch (RuntimeException ignored) {}
            try {
                audioManagerInstance.startIncomingRingtoneAndVibration();
            } catch (RuntimeException ignored) {}
            return START_NOT_STICKY;
        }

        if (CMD_OUTGOING.equals(action)) {
            Notification notif = CallNotificationManager.buildOngoingCallNotification(this, activeCallId, peerName, true);
            Notification fallbackNotif = CallNotificationManager.buildFallbackOngoingCallNotification(this, activeCallId, peerName, true);
            startForegroundWithTypes(notif, true, fallbackNotif);
            audioManagerInstance.activateVoiceAudioSession();
            return START_STICKY;
        }

        if (CMD_ACTIVE.equals(action)) {
            CallNotificationManager.dismissIncomingNotification(this);
            Notification notif = AudioSessionNotificationManager.buildOngoingCallNotification(
                    this, activeCallId, peerName, false, "ACTIVE", System.currentTimeMillis()
            );
            Notification fallbackNotif = CallNotificationManager.buildFallbackOngoingCallNotification(this, activeCallId, peerName, false);
            startForegroundWithTypes(notif, true, fallbackNotif);
            audioManagerInstance.activateVoiceAudioSession();
            HandoverConnectionService.markActive(activeCallId);
            return START_STICKY;
        }

        return START_NOT_STICKY;
    }

    private void startForegroundWithTypes(Notification notif, boolean includeMicrophoneIfPermitted, Notification fallbackNotif) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            boolean hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED;
            int types = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL;
            if (includeMicrophoneIfPermitted && hasMic) {
                types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            }
            try {
                startForeground(CallNotificationManager.ONGOING_NOTIFICATION_ID, notif, types);
            } catch (RuntimeException e) {
                try {
                    startForeground(
                            CallNotificationManager.ONGOING_NOTIFICATION_ID,
                            fallbackNotif != null ? fallbackNotif : notif,
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                    );
                } catch (RuntimeException ignored) {
                    stopSelf();
                }
            }
        } else {
            try {
                startForeground(CallNotificationManager.ONGOING_NOTIFICATION_ID, notif);
            } catch (RuntimeException ignored) {}
        }
    }

    private void stopForegroundCompat() {
        if (audioManagerInstance != null) {
            audioManagerInstance.deactivateVoiceAudioSession();
        }
        CallNotificationManager.dismissAllCallNotifications(this);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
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
