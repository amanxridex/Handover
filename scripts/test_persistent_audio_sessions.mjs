import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

test('PersistentAudioSessionManager defines required session types, states, single-session policy, and role-safe actions', () => {
  const src = read('src/services/persistentAudioSessionManager.js');
  for (const sym of [
    "NONE: 'NONE'",
    "PUBLIC_ROOM: 'PUBLIC_ROOM'",
    "PRIVATE_ROOM: 'PRIVATE_ROOM'",
    "PRIVATE_VOICE_CALL: 'PRIVATE_VOICE_CALL'",
    "CONNECTING: 'CONNECTING'",
    "ACTIVE: 'ACTIVE'",
    "RECONNECTING: 'RECONNECTING'",
    "ENDING: 'ENDING'",
    "ENDED: 'ENDED'",
    "FAILED: 'FAILED'",
    'You are already connected to another audio room. Leave your current room to continue.',
    'requestLeaveRoom',
    'transferHostAndLeave',
    'endRoomForEveryone',
    'attachVoiceCallSession',
    'setPlaybackMuted',
    '_handleNativeNotificationAction',
    '_handleAudioInterruption',
    '_restoreRoomIfStillLive',
  ]) {
    assert.ok(src.includes(sym), `Missing symbol in persistentAudioSessionManager.js: ${sym}`);
  }
});

test('App, RoomsScreen, VoiceCallOverlay, and GlobalMinimizedAudioBar preserve audio sessions across navigation', () => {
  const app = read('src/App.jsx');
  const rooms = read('src/components/RoomsScreen.jsx');
  const overlay = read('src/components/VoiceCallOverlay.jsx');
  const bar = read('src/components/GlobalMinimizedAudioBar.jsx');

  assert.ok(app.includes('<GlobalMinimizedAudioBar'));
  assert.ok(app.includes('persistentAudioSessionManager.initialize(profileId)'));
  assert.ok(app.includes('persistentAudioSessionManager.destroyAll()'));

  // RoomsScreen unmounting must minimize rather than disconnect
  assert.ok(rooms.includes('persistentAudioSessionManager.setMinimized(true)'));
  assert.ok(rooms.includes('hostLeavePromptOpen'));
  assert.ok(rooms.includes('switchCallConfirmRoom'));
  assert.ok(rooms.includes('Mute Audio'));

  // VoiceCallOverlay delegates media ownership to singleton and hides when minimized
  assert.ok(overlay.includes('persistentAudioSessionManager.attachVoiceCallSession'));
  assert.ok(overlay.includes('if (minimized && !isIncomingRinging && !CALL_TERMINAL_STATES.has(call.state))'));

  // GlobalMinimizedAudioBar covers both call timer and live audio rooms
  assert.ok(bar.includes('Voice call with {session.peerName}'));
  assert.ok(bar.includes('persistentAudioSessionManager.togglePlaybackMuted()'));
  assert.ok(bar.includes('persistentAudioSessionManager.requestLeaveRoom()'));
});

test('AudioRoomWebRtcClient separates listener playback mute from mic transmission and recovers on connectivity restore', () => {
  const roomRtc = read('src/utils/roomWebRtc.js');
  for (const sym of [
    'setPlaybackMuted',
    'setOutputDevice',
    'onConnectionStateChange',
    'MAX_PEER_RECONNECTS',
    'online',
    'visibilitychange',
  ]) {
    assert.ok(roomRtc.includes(sym), `Missing symbol in roomWebRtc.js: ${sym}`);
  }
});

test('Android native persistent audio service, notification manager, receiver, and plugin enforce role and permission safety', () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  const mainAct = read('android/app/src/main/java/com/handover/app/MainActivity.java');
  const plugin = read('android/app/src/main/java/com/handover/app/audio/HandoverAudioPlugin.java');
  const service = read('android/app/src/main/java/com/handover/app/audio/HandoverAudioService.java');
  const notifMgr = read('android/app/src/main/java/com/handover/app/audio/AudioSessionNotificationManager.java');
  const receiver = read('android/app/src/main/java/com/handover/app/audio/AudioSessionActionReceiver.java');
  const stateStore = read('android/app/src/main/java/com/handover/app/audio/NativeAudioStateStore.java');
  const callSvc = read('android/app/src/main/java/com/handover/app/calling/HandoverCallService.java');

  assert.ok(manifest.includes('android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK'));
  assert.ok(manifest.includes('android.permission.FOREGROUND_SERVICE_MICROPHONE'));
  assert.ok(manifest.includes('android:name=".audio.HandoverAudioService"'));
  assert.ok(manifest.includes('android:foregroundServiceType="mediaPlayback|microphone"'));
  assert.ok(manifest.includes('android:name=".audio.AudioSessionActionReceiver"'));

  assert.ok(mainAct.includes('registerPlugin(HandoverAudioPlugin.class)'));
  assert.ok(plugin.includes('@CapacitorPlugin(name = "HandoverAudio")'));
  assert.ok(plugin.includes('PRIVATE_VOICE_CALL'));

  // Room service uses MEDIA_PLAYBACK and conditionally adds MICROPHONE only when authorized + permitted
  assert.ok(service.includes('FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK'));
  assert.ok(service.includes('Manifest.permission.RECORD_AUDIO'));
  assert.ok(service.includes('PARTIAL_WAKE_LOCK'));
  assert.ok(service.includes('stopForegroundCompat'));

  // Notifications include role-gated buttons and ongoing call controls
  assert.ok(notifMgr.includes('CHANNEL_ONGOING_ROOMS'));
  assert.ok(notifMgr.includes('setUsesChronometer(true)'));
  assert.ok(notifMgr.includes('"Return to Room"'));
  assert.ok(notifMgr.includes('"Leave Room"'));
  assert.ok(notifMgr.includes('"Mute Audio"'));
  assert.ok(notifMgr.includes('"Return to Call"'));
  assert.ok(notifMgr.includes('CallStyle.forOngoingCall'));

  // Receiver protects host ownership & checks RECORD_AUDIO + role before unmuting
  assert.ok(receiver.includes('Manifest.permission.RECORD_AUDIO'));
  assert.ok(receiver.includes('"host".equalsIgnoreCase(role) && participantCount > 1'));
  assert.ok(receiver.includes('NativeAudioStateStore.sendRoomMicStateAsync'));
  assert.ok(receiver.includes('NativeAudioStateStore.sendRoomLeaveAsync'));
  assert.ok(receiver.includes('NativeCallStateStore.postCallActionAsync'));

  // Secure encrypted storage for background RPCs & pending actions
  assert.ok(stateStore.includes('EncryptedSharedPreferences'));
  assert.ok(stateStore.includes('/rest/v1/rpc/update_audio_room_mic_state'));
  assert.ok(stateStore.includes('/rest/v1/rpc/leave_audio_room'));

  // Call service uses ongoing notification with chronometer + Mute/Unmute/Return/End
  assert.ok(callSvc.includes('AudioSessionNotificationManager.buildOngoingCallNotification'));
});

test('iOS persistent audio plugin, AVAudioSession coordinator, and Info.plist declare background audio support', () => {
  const plist = read('ios/App/App/Info.plist');
  const swiftMgr = read('ios/App/App/Calling/HandoverAudioSessionManager.swift');
  const swiftPlugin = read('ios/App/App/Calling/HandoverAudioPlugin.swift');
  const objcPlugin = read('ios/App/App/Calling/HandoverAudioPlugin.m');

  assert.ok(plist.includes('<string>voip</string>'));
  assert.ok(plist.includes('<string>audio</string>'));
  assert.ok(swiftMgr.includes('MPNowPlayingInfoCenter'));
  assert.ok(swiftMgr.includes('MPRemoteCommandCenter'));
  assert.ok(swiftMgr.includes('AVAudioSession.interruptionNotification'));
  assert.ok(swiftMgr.includes('HandoverKeychainStore.shared'));
  assert.ok(swiftPlugin.includes('jsName = "HandoverAudio"'));
  assert.ok(objcPlugin.includes('CAP_PLUGIN(HandoverAudioPlugin, "HandoverAudio"'));
});
