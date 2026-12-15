# HANDOVER — Persistent Background Audio Architecture

## 1. Overview

Handover models **live audio rooms** (`PUBLIC_ROOM`, `PRIVATE_ROOM`) and **private 1:1 voice calls** (`PRIVATE_VOICE_CALL`) as application-wide sessions managed independently of UI routes and React component mounts.

```
App Navigation (Home / Chats / Overs / Rooms / Settings / Profile)
   └── GlobalMinimizedAudioBar (visible whenever session active & minimized)
   └── VoiceCallOverlay / RoomsScreen (pure subscribers to singleton state)
          │
          ▼
PersistentAudioSessionManager (src/services/persistentAudioSessionManager.js)
   ├── Single active session state machine (NONE | PUBLIC_ROOM | PRIVATE_ROOM | PRIVATE_VOICE_CALL)
   ├── Single authoritative WebRTC owner (AudioRoomWebRtcClient OR PrivateCallWebRtcClient)
   ├── Unified mute / playback mute / audio route / reconnection / timer ownership
   ├── Pending offline mutation queue + localStorage restore pointer (non-secret metadata only)
   └── Native Bridge (src/utils/audioSessionNativeBridge.js → HandoverAudioPlugin)
          │
          ├── Android: HandoverAudioService (rooms) / HandoverCallService (1:1 calls)
          │            + AudioSessionNotificationManager + AudioSessionActionReceiver
          └── iOS:     HandoverAudioSessionManager (AVAudioSession + NowPlaying)
                       + HandoverCallKitManager (CallKit for 1:1 calls)
```

## 2. Single Authoritative Media Ownership

- **One Active Session Policy**: Only one Handover audio session may be active per user at a time.
  - Joining another audio room while already connected displays:
    `"You are already connected to another audio room. Leave your current room to continue."`
  - Joining an audio room while in an active private voice call prompts explicit confirmation to end the active call first.
  - Accepting a private voice call while in an audio room preserves existing host-protection rules (`HOST_TRANSFER_REQUIRED` if hosting an active room with other participants, or clean room teardown otherwise).
- **UI Unmount Safety**: Unmounting `RoomsScreen.jsx` (when switching tabs to Chats/Home/Overs/Profile) or minimizing `VoiceCallOverlay.jsx` calls `persistentAudioSessionManager.setMinimized(true)` instead of destroying WebRTC transports.
- **No Duplicate Native Services**:
  - `PRIVATE_VOICE_CALL` sessions reuse `HandoverCallService` + `HandoverConnectionService` (with `AudioSessionNotificationManager.buildOngoingCallNotification`).
  - `PUBLIC_ROOM` and `PRIVATE_ROOM` sessions run under `HandoverAudioService` (never simultaneously with an active private call).
  - Both share a single `NativeAudioManager` implementation to avoid conflicting `AudioFocus` ownership.

## 3. Role Enforcement & Demotion Safety

- **Speakers (`host`, `admin`, `speaker`)** can mute/unmute microphone transmission locally, via the minimized bar, and via the native notification (`Mute` / `Unmute`).
- **Listeners (`listener`)** cannot enable microphone transmission or see a mic unmute button. Instead, listeners receive an independent local playback mute toggle (`Mute Audio` / `Unmute Audio`), muting incoming `<audio>` elements without transmitting audio.
- **Mid-Session Demotion**: If a remote moderator demotes a backgrounded speaker to `listener`, `PersistentAudioSessionManager.syncRoomState()` detects the role change, immediately tears down the local microphone stream (`roomRtc.disableMic()`), sets `micMuted = true`, and updates the native notification to strip mic controls cleanly.

## 4. Infrastructure Preserved

- **AWS Lightsail (`54.206.161.95` / `rtc.playstax.xyz`)**: Signaling WebSocket, mediasoup SFU / room signaling, coturn STUN/TURN, Redis, and `/api/calls/*` endpoints remain unchanged.
- **Supabase (`vjhadnhizidigrccrsna`)**: Authoritative room/participant/call PostgreSQL state and RPCs (`join_audio_room`, `leave_audio_room`, `end_audio_room`, `update_audio_room_mic_state`, `moderate_room_participant`).
- **Vercel (`handover.playstax.xyz`)**: Existing web SPA hosting.
