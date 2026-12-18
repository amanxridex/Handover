package com.handover.app.calling;

import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;

import com.handover.app.R;
import com.handover.app.audio.HandoverAudioPlugin;

import java.util.List;

/**
 * Manages Android VoIP audio focus, earpiece/speaker/Bluetooth routing,
 * proximity screen-off wake lock, and Handover ringtone + vibration playback.
 */
public final class NativeAudioManager {
    private static final long[] RING_VIBRATION_PATTERN = {0L, 600L, 800L, 600L, 1200L};

    private final Context appContext;
    private final AudioManager audioManager;
    private final PowerManager powerManager;
    private MediaPlayer ringtonePlayer;
    private AudioFocusRequest audioFocusRequest;
    private PowerManager.WakeLock proximityWakeLock;
    private String currentRoute = "earpiece";
    private boolean roomSessionMode = false;
    private final AudioManager.OnAudioFocusChangeListener focusListener = focusChange -> {
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            String reason = focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
                    ? "cellular_or_system_hold"
                    : "system_audio_focus_lost";
            HandoverCallPlugin.notifyCallInterrupted(reason);
            HandoverAudioPlugin.notifyAudioInterrupted(reason);
        }
    };

    public NativeAudioManager(Context context) {
        this.appContext = context.getApplicationContext();
        this.audioManager = (AudioManager) this.appContext.getSystemService(Context.AUDIO_SERVICE);
        this.powerManager = (PowerManager) this.appContext.getSystemService(Context.POWER_SERVICE);
    }

    public synchronized void startIncomingRingtoneAndVibration() {
        stopRingtoneAndVibration();
        if (audioManager == null) return;

        int ringerMode = audioManager.getRingerMode();
        NotificationManager nm = (NotificationManager) appContext.getSystemService(Context.NOTIFICATION_SERVICE);
        boolean dndBlocked = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && nm != null
                && nm.getCurrentInterruptionFilter() != NotificationManager.INTERRUPTION_FILTER_ALL;

        if (dndBlocked || ringerMode == AudioManager.RINGER_MODE_SILENT) {
            return;
        }

        // Start vibration in NORMAL and VIBRATE modes
        startVibration();

        if (ringerMode == AudioManager.RINGER_MODE_NORMAL) {
            try {
                Uri ringUri = Uri.parse("android.resource://" + appContext.getPackageName() + "/" + R.raw.handover_ringtone);
                ringtonePlayer = new MediaPlayer();
                ringtonePlayer.setAudioAttributes(
                        new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build()
                );
                ringtonePlayer.setDataSource(appContext, ringUri);
                ringtonePlayer.setLooping(true);
                ringtonePlayer.prepare();
                ringtonePlayer.start();
            } catch (Exception e) {
                stopRingtoneAndVibration();
            }
        }
    }

    @SuppressWarnings("deprecation")
    private void startVibration() {
        try {
            Vibrator vibrator;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) appContext.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                vibrator = vm != null ? vm.getDefaultVibrator() : null;
            } else {
                vibrator = (Vibrator) appContext.getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (vibrator == null || !vibrator.hasVibrator()) return;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(RING_VIBRATION_PATTERN, 0));
            } else {
                vibrator.vibrate(RING_VIBRATION_PATTERN, 0);
            }
        } catch (Exception ignored) {}
    }

    @SuppressWarnings("deprecation")
    public synchronized void stopRingtoneAndVibration() {
        if (ringtonePlayer != null) {
            try {
                if (ringtonePlayer.isPlaying()) ringtonePlayer.stop();
                ringtonePlayer.release();
            } catch (Exception ignored) {}
            ringtonePlayer = null;
        }
        try {
            Vibrator vibrator;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) appContext.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                vibrator = vm != null ? vm.getDefaultVibrator() : null;
            } else {
                vibrator = (Vibrator) appContext.getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (vibrator != null) vibrator.cancel();
        } catch (Exception ignored) {}
    }

    public synchronized void activateVoiceAudioSession() {
        roomSessionMode = false;
        stopRingtoneAndVibration();
        if (audioManager == null) return;

        try {
            audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(
                                new AudioAttributes.Builder()
                                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                        .build()
                        )
                        .setAcceptsDelayedFocusGain(false)
                        .setOnAudioFocusChangeListener(focusListener)
                        .build();
                audioManager.requestAudioFocus(audioFocusRequest);
            } else {
                requestLegacyFocus();
            }
            setAudioRoute(currentRoute);
        } catch (Throwable ignored) {}
    }

    public synchronized void activateRoomAudioSession(boolean canSpeak, String route) {
        roomSessionMode = true;
        stopRingtoneAndVibration();
        if (audioManager == null) return;

        try {
            audioManager.setMode(canSpeak ? AudioManager.MODE_IN_COMMUNICATION : AudioManager.MODE_NORMAL);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                int usage = canSpeak ? AudioAttributes.USAGE_VOICE_COMMUNICATION : AudioAttributes.USAGE_MEDIA;
                int content = canSpeak ? AudioAttributes.CONTENT_TYPE_SPEECH : AudioAttributes.CONTENT_TYPE_MUSIC;
                audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(
                                new AudioAttributes.Builder()
                                        .setUsage(usage)
                                        .setContentType(content)
                                        .build()
                        )
                        .setAcceptsDelayedFocusGain(false)
                        .setOnAudioFocusChangeListener(focusListener)
                        .build();
                audioManager.requestAudioFocus(audioFocusRequest);
            } else {
                requestLegacyFocus();
            }
            setAudioRoute(route != null ? route : "speaker");
        } catch (Throwable ignored) {}
    }

    @SuppressWarnings("deprecation")
    private void requestLegacyFocus() {
        audioManager.requestAudioFocus(focusListener, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN);
    }

    @SuppressWarnings("deprecation")
    public synchronized String setAudioRoute(String route) {
        String normalized = route == null ? "earpiece" : route.toLowerCase();
        if (!"speaker".equals(normalized) && !"bluetooth".equals(normalized)) {
            normalized = "earpiece";
        }
        currentRoute = normalized;
        if (audioManager == null) return currentRoute;

        try {
            if (!roomSessionMode && audioManager.getMode() != AudioManager.MODE_IN_COMMUNICATION) {
                audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                List<AudioDeviceInfo> devices = audioManager.getAvailableCommunicationDevices();
                AudioDeviceInfo target = null;
                for (AudioDeviceInfo dev : devices) {
                    int t = dev.getType();
                    if ("bluetooth".equals(normalized) &&
                            (t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t == AudioDeviceInfo.TYPE_BLE_HEADSET)) {
                        target = dev;
                        break;
                    }
                    if ("speaker".equals(normalized) && t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                        target = dev;
                        break;
                    }
                    if ("earpiece".equals(normalized) &&
                            (t == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE || t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_USB_HEADSET)) {
                        target = dev;
                        break;
                    }
                }
                if (target != null) {
                    audioManager.setCommunicationDevice(target);
                } else if ("earpiece".equals(normalized)) {
                    audioManager.clearCommunicationDevice();
                }
            } else {
                if ("bluetooth".equals(normalized)) {
                    audioManager.setSpeakerphoneOn(false);
                    audioManager.startBluetoothSco();
                    audioManager.setBluetoothScoOn(true);
                } else if ("speaker".equals(normalized)) {
                    audioManager.stopBluetoothSco();
                    audioManager.setBluetoothScoOn(false);
                    audioManager.setSpeakerphoneOn(true);
                } else {
                    audioManager.stopBluetoothSco();
                    audioManager.setBluetoothScoOn(false);
                    audioManager.setSpeakerphoneOn(false);
                }
            }
        } catch (Throwable ignored) {}

        updateProximityLock(!roomSessionMode && "earpiece".equals(currentRoute));
        HandoverCallPlugin.notifyAudioRouteChanged(currentRoute);
        HandoverAudioPlugin.notifyAudioRouteChanged(currentRoute);
        return currentRoute;
    }

    public void setMicrophoneMuted(boolean muted) {
        if (audioManager != null) {
            try {
                audioManager.setMicrophoneMute(muted);
            } catch (Throwable ignored) {}
        }
    }

    private void updateProximityLock(boolean enable) {
        if (powerManager == null) return;
        try {
            if (enable) {
                if (proximityWakeLock == null && powerManager.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) {
                    proximityWakeLock = powerManager.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "Handover:CallProximity");
                }
                if (proximityWakeLock != null && !proximityWakeLock.isHeld()) {
                    proximityWakeLock.acquire(60 * 60 * 1000L);
                }
            } else if (proximityWakeLock != null && proximityWakeLock.isHeld()) {
                proximityWakeLock.release();
            }
        } catch (Exception ignored) {}
    }

    @SuppressWarnings("deprecation")
    public synchronized void deactivateVoiceAudioSession() {
        stopRingtoneAndVibration();
        updateProximityLock(false);
        if (audioManager == null) return;

        try {
            audioManager.setMicrophoneMute(false);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                audioManager.clearCommunicationDevice();
            } else {
                audioManager.stopBluetoothSco();
                audioManager.setBluetoothScoOn(false);
                audioManager.setSpeakerphoneOn(false);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
                audioManager.abandonAudioFocusRequest(audioFocusRequest);
                audioFocusRequest = null;
            } else {
                audioManager.abandonAudioFocus(focusListener);
            }
            audioManager.setMode(AudioManager.MODE_NORMAL);
        } catch (Throwable ignored) {}
    }
}
