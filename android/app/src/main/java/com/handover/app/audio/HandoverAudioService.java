package com.handover.app.audio;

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

import com.handover.app.calling.NativeAudioManager;

/**
 * Foreground service keeping live Handover Audio Room sessions running cleanly when
 * the app is minimized or the device screen is locked, managing audio focus,
 * speaker/Bluetooth routing, optional speaker microphone foreground type, and
 * a bounded CPU wake lock released immediately upon room exit. Crash-proof on Android 14/15/16.
 */
public class HandoverAudioService extends Service {
    public static final String CMD_START_OR_UPDATE_ROOM = "start_or_update_room";
    public static final String CMD_SET_ROUTE = "set_route";
    public static final String CMD_SET_MIC = "set_mic";
    public static final String CMD_SET_PLAYBACK = "set_playback";
    public static final String CMD_STOP = "stop";

    public static final String EXTRA_ROOM_ID = "roomId";
    public static final String EXTRA_ROOM_NAME = "roomName";
    public static final String EXTRA_ROLE = "role";
    public static final String EXTRA_CAN_SPEAK = "canSpeak";
    public static final String EXTRA_MIC_MUTED = "micMuted";
    public static final String EXTRA_PLAYBACK_MUTED = "playbackMuted";
    public static final String EXTRA_PARTICIPANT_COUNT = "participantCount";
    public static final String EXTRA_CONNECTION_STATE = "connectionState";
    public static final String EXTRA_STARTED_AT_MS = "startedAtMs";
    public static final String EXTRA_ROUTE = "route";

    private static volatile NativeAudioManager sharedAudioManager;
    private static volatile boolean running = false;
    private PowerManager.WakeLock cpuWakeLock;

    public static boolean isRunning() {
        return running;
    }

    public static void startOrUpdateRoom(
            Context ctx,
            String roomId,
            String roomName,
            String role,
            boolean canSpeak,
            boolean micMuted,
            boolean playbackMuted,
            int participantCount,
            String connectionState,
            long startedAtMs,
            String speakerRoute
    ) {
        Intent intent = new Intent(ctx, HandoverAudioService.class);
        intent.setAction(CMD_START_OR_UPDATE_ROOM);
        intent.putExtra(EXTRA_ROOM_ID, roomId);
        intent.putExtra(EXTRA_ROOM_NAME, roomName);
        intent.putExtra(EXTRA_ROLE, role);
        intent.putExtra(EXTRA_CAN_SPEAK, canSpeak);
        intent.putExtra(EXTRA_MIC_MUTED, micMuted);
        intent.putExtra(EXTRA_PLAYBACK_MUTED, playbackMuted);
        intent.putExtra(EXTRA_PARTICIPANT_COUNT, participantCount);
        intent.putExtra(EXTRA_CONNECTION_STATE, connectionState);
        intent.putExtra(EXTRA_STARTED_AT_MS, startedAtMs);
        intent.putExtra(EXTRA_ROUTE, speakerRoute);
        startCompat(ctx, intent);
    }

    public static void setRoute(Context ctx, String route) {
        if (sharedAudioManager != null) {
            try {
                sharedAudioManager.setAudioRoute(route);
            } catch (Throwable ignored) {}
            return;
        }
        try {
            Intent intent = new Intent(ctx, HandoverAudioService.class);
            intent.setAction(CMD_SET_ROUTE);
            intent.putExtra(EXTRA_ROUTE, route);
            ctx.startService(intent);
        } catch (Throwable ignored) {}
    }

    public static void setMicMuted(boolean muted) {
        if (sharedAudioManager != null) {
            try {
                sharedAudioManager.setMicrophoneMuted(muted);
            } catch (Throwable ignored) {}
        }
    }

    public static void stopService(Context ctx) {
        running = false;
        AudioSessionNotificationManager.dismissRoomNotification(ctx);
        if (sharedAudioManager != null) {
            try {
                sharedAudioManager.deactivateVoiceAudioSession();
            } catch (Throwable ignored) {}
        }
        try {
            ctx.stopService(new Intent(ctx, HandoverAudioService.class));
        } catch (Throwable ignored) {}
    }

    private static void startCompat(Context ctx, Intent intent) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(ctx, intent);
            } else {
                ctx.startService(intent);
            }
        } catch (Throwable ignored) {
            running = false;
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        if (sharedAudioManager == null) {
            sharedAudioManager = new NativeAudioManager(this);
        }
        AudioSessionNotificationManager.ensureChannels(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;

        if (CMD_STOP.equals(action)) {
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (CMD_SET_ROUTE.equals(action) && intent != null) {
            try {
                sharedAudioManager.setAudioRoute(intent.getStringExtra(EXTRA_ROUTE));
            } catch (Throwable ignored) {}
            return START_STICKY;
        }

        if (CMD_SET_MIC.equals(action) && intent != null) {
            try {
                sharedAudioManager.setMicrophoneMuted(intent.getBooleanExtra(EXTRA_MIC_MUTED, true));
            } catch (Throwable ignored) {}
            return START_STICKY;
        }

        if (CMD_START_OR_UPDATE_ROOM.equals(action) && intent != null) {
            String roomId = intent.getStringExtra(EXTRA_ROOM_ID);
            String roomName = intent.getStringExtra(EXTRA_ROOM_NAME);
            String role = intent.getStringExtra(EXTRA_ROLE);
            boolean canSpeak = intent.getBooleanExtra(EXTRA_CAN_SPEAK, false);
            boolean micMuted = intent.getBooleanExtra(EXTRA_MIC_MUTED, true);
            boolean playbackMuted = intent.getBooleanExtra(EXTRA_PLAYBACK_MUTED, false);
            int participantCount = intent.getIntExtra(EXTRA_PARTICIPANT_COUNT, 0);
            String connState = intent.getStringExtra(EXTRA_CONNECTION_STATE);
            long startedAtMs = intent.getLongExtra(EXTRA_STARTED_AT_MS, System.currentTimeMillis());
            String route = intent.getStringExtra(EXTRA_ROUTE);

            Notification notif = AudioSessionNotificationManager.buildOngoingRoomNotification(
                    this,
                    roomId,
                    roomName,
                    role,
                    canSpeak,
                    micMuted,
                    playbackMuted,
                    participantCount,
                    connState,
                    startedAtMs
            );

            startForegroundWithTypes(notif, canSpeak && !micMuted);

            try {
                if (!canSpeak) {
                    sharedAudioManager.setMicrophoneMuted(true);
                } else {
                    sharedAudioManager.setMicrophoneMuted(micMuted);
                }
                sharedAudioManager.activateRoomAudioSession(canSpeak, route != null ? route : "speaker");
                acquireCpuWakeLock();
            } catch (Throwable ignored) {}
            return START_STICKY;
        }

        return START_NOT_STICKY;
    }

    private void startForegroundWithTypes(Notification notif, boolean includeMicType) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                boolean hasMicPerm = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED;
                int types = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
                if (includeMicType && hasMicPerm) {
                    types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
                }
                try {
                    startForeground(AudioSessionNotificationManager.ROOM_NOTIFICATION_ID, notif, types);
                    running = true;
                    return;
                } catch (Throwable e) {
                    startForeground(
                            AudioSessionNotificationManager.ROOM_NOTIFICATION_ID,
                            notif,
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                    );
                    running = true;
                    return;
                }
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                        AudioSessionNotificationManager.ROOM_NOTIFICATION_ID,
                        notif,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                );
                running = true;
            } else {
                startForeground(AudioSessionNotificationManager.ROOM_NOTIFICATION_ID, notif);
                running = true;
            }
        } catch (Throwable ignored) {
            running = false;
            stopSelf();
        }
    }

    private void acquireCpuWakeLock() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm == null) return;
            if (cpuWakeLock == null) {
                cpuWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Handover:AudioRoomSession");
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
        releaseCpuWakeLock();
        if (sharedAudioManager != null) {
            try {
                sharedAudioManager.deactivateVoiceAudioSession();
            } catch (Throwable ignored) {}
        }
        AudioSessionNotificationManager.dismissRoomNotification(this);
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
