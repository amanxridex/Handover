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
import android.os.PowerManager;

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
    private static volatile NativeAudioManager fallbackRingAudio;
    private static final android.os.Handler FALLBACK_HANDLER = new android.os.Handler(android.os.Looper.getMainLooper());
    private static volatile String activeCallId = "";
    private static volatile boolean running = false;
    private static volatile boolean micTypeActive = false;
    private static volatile boolean activePhase = false;
    private PowerManager.WakeLock cpuWakeLock;
    private final android.os.Handler timeout = new android.os.Handler(android.os.Looper.getMainLooper());

    public static boolean isRunning() {
        return running;
    }

    public static boolean hasMicForegroundType() {
        return running && micTypeActive;
    }

    public static boolean isActivePhase() {
        return running && activePhase;
    }

    public static boolean needsForegroundUpgrade(Context ctx, boolean wantActivePhase) {
        if (!running) return true;
        if (wantActivePhase && !activePhase) return true;
        boolean hasMic = ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
        return hasMic && !micTypeActive;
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
        if (!NativeCallStateStore.markActive(ctx, callId)) return;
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

    private static void startFallbackIncomingRing(Context ctx, String callId) {
        Context app = ctx.getApplicationContext();
        stopFallbackIncomingRing();
        try {
            fallbackRingAudio = new NativeAudioManager(app);
            fallbackRingAudio.startIncomingRingtoneAndVibration();
            long delayMs = Math.max(5000L, NativeCallStateStore.remainingRingMs(app));
            FALLBACK_HANDLER.postDelayed(() -> {
                if (!activePhase && NativeCallStateStore.matches(app, callId)) {
                    stopFallbackIncomingRing();
                }
            }, delayMs);
        } catch (Throwable ignored) {}
    }

    private static void stopFallbackIncomingRing() {
        FALLBACK_HANDLER.removeCallbacksAndMessages(null);
        if (fallbackRingAudio != null) {
            try {
                fallbackRingAudio.stopRingtoneAndVibration();
            } catch (Throwable ignored) {}
            fallbackRingAudio = null;
        }
    }

    public static void stopService(Context ctx) {
        running = false;
        micTypeActive = false;
        activePhase = false;
        stopFallbackIncomingRing();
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
                String callId = intent.getStringExtra(EXTRA_CALL_ID);
                CallNotificationManager.showIncomingCallNotification(
                        ctx,
                        callId,
                        intent.getStringExtra(EXTRA_PEER_NAME)
                );
                startFallbackIncomingRing(ctx, callId);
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
            if (!NativeCallStateStore.matches(this, callId)) {
                if (!running) stopSelf(startId);
                return START_NOT_STICKY;
            }
            timeout.removeCallbacksAndMessages(null);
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
            activePhase = false;
            acquireCpuWakeLock();
            Notification notif = CallNotificationManager.buildIncomingCallNotification(this, activeCallId, peerName, true);
            Notification fallbackNotif = CallNotificationManager.buildIncomingCallNotification(this, activeCallId, peerName, false);
            startForegroundWithTypes(CallNotificationManager.INCOMING_NOTIFICATION_ID, notif, false, fallbackNotif);
            if (!running) {
                CallNotificationManager.showIncomingCallNotification(this, callId, peerName);
                startFallbackIncomingRing(this, callId);
                return START_NOT_STICKY;
            }
            stopFallbackIncomingRing();
            scheduleRingTimeout(callId);
            try {
                audioManagerInstance.startIncomingRingtoneAndVibration();
            } catch (Throwable ignored) {}
            return START_NOT_STICKY;
        }

        if (CMD_OUTGOING.equals(action)) {
            activePhase = false;
            stopFallbackIncomingRing();
            Notification notif = CallNotificationManager.buildOngoingCallNotification(this, activeCallId, peerName, true);
            Notification fallbackNotif = CallNotificationManager.buildFallbackOngoingCallNotification(this, activeCallId, peerName, true);
            startForegroundWithTypes(CallNotificationManager.ONGOING_NOTIFICATION_ID, notif, true, fallbackNotif);
            if (!running) return START_NOT_STICKY;
            scheduleRingTimeout(callId);
            acquireCpuWakeLock();
            try {
                audioManagerInstance.activateVoiceAudioSession();
            } catch (Throwable ignored) {}
            return START_NOT_STICKY;
        }

        if (CMD_ACTIVE.equals(action)) {
            activePhase = true;
            stopFallbackIncomingRing();
            CallNotificationManager.dismissIncomingNotification(this);
            Notification notif = AudioSessionNotificationManager.buildOngoingCallNotification(
                    this, activeCallId, peerName, false, "ACTIVE", System.currentTimeMillis()
            );
            Notification fallbackNotif = AudioSessionNotificationManager.buildFallbackOngoingCallNotification(
                    this, activeCallId, peerName, false, "ACTIVE", System.currentTimeMillis()
            );
            startForegroundWithTypes(CallNotificationManager.ONGOING_NOTIFICATION_ID, notif, true, fallbackNotif);
            if (!running) return START_NOT_STICKY;
            acquireCpuWakeLock();
            try {
                audioManagerInstance.activateVoiceAudioSession();
                HandoverConnectionService.markActive(activeCallId);
            } catch (Throwable ignored) {}
            return START_NOT_STICKY;
        }

        return START_NOT_STICKY;
    }

    private void scheduleRingTimeout(String callId) {
        timeout.postDelayed(() -> {
            if (!NativeCallStateStore.matches(this, callId) || activePhase) return;
            org.json.JSONObject saved = NativeCallStateStore.getActiveCall(this);
            if (saved == null || "ACTIVE".equals(saved.optString("state"))) return;
            NativeCallStateStore.clearActiveCall(this, callId);
            HandoverConnectionService.disconnectCall(callId, android.telecom.DisconnectCause.MISSED);
            stopService(this);
        }, NativeCallStateStore.remainingRingMs(this));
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
            boolean wantMic = includeMicrophoneIfPermitted && hasMic;
            int types = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
                    | (wantMic ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE : 0);
            try {
                startForeground(notificationId, notif, types);
                running = true;
                micTypeActive = wantMic;
                return;
            } catch (Throwable e) {
                Notification safeNotif = fallbackNotif != null ? fallbackNotif : notif;
                if (wantMic) {
                    try {
                        // Preserve microphone foreground capture if PHONE_CALL type is rejected on Android 14+
                        startForeground(
                                notificationId,
                                safeNotif,
                                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                                        | ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                        );
                        running = true;
                        micTypeActive = true;
                        return;
                    } catch (Throwable ignored) {}
                }
                try {
                    startForeground(
                            notificationId,
                            safeNotif,
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                    );
                    running = true;
                    micTypeActive = false;
                    return;
                } catch (Throwable ignored) {
                    running = false;
                    micTypeActive = false;
                    activePhase = false;
                    stopSelf();
                }
            }
        } else {
            try {
                startForeground(notificationId, notif);
                running = true;
                micTypeActive = includeMicrophoneIfPermitted;
            } catch (Throwable ignored) {
                running = false;
                micTypeActive = false;
                activePhase = false;
            }
        }
    }

    private void acquireCpuWakeLock() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm == null) return;
            if (cpuWakeLock == null) {
                cpuWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Handover:VoiceCallCpu");
                cpuWakeLock.setReferenceCounted(false);
            }
            if (!cpuWakeLock.isHeld()) {
                cpuWakeLock.acquire(2 * 60 * 60 * 1000L);
            }
        } catch (Throwable ignored) {}
    }

    private void releaseCpuWakeLock() {
        try {
            if (cpuWakeLock != null && cpuWakeLock.isHeld()) {
                cpuWakeLock.release();
            }
        } catch (Throwable ignored) {}
    }

    private void stopForegroundCompat() {
        running = false;
        micTypeActive = false;
        activePhase = false;
        stopFallbackIncomingRing();
        releaseCpuWakeLock();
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
        timeout.removeCallbacksAndMessages(null);
        stopForegroundCompat();
        audioManagerInstance = null;
        activeCallId = "";
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
