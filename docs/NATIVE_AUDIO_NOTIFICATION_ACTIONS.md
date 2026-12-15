# HANDOVER — Native Audio Notification Actions

## 1. Notification Channels & Controls

### A. Private 1:1 Voice Call (`handover_ongoing_calls_v1`)
- **Displays**: Handover identity, peer name, connection state (`Connected` / `Connecting...` / `Reconnecting...`), native chronometer (`setUsesChronometer(true)`), and mic status (`Mic active` / `Mic muted`).
- **Actions**:
  1. **Mute / Unmute**: Immediately toggles `AudioManager.setMicrophoneMute`, updates notification text/action, calls `POST /api/calls/:id/media-state`, and emits `onSessionAction("mute" | "unmute")` to sync WebRTC track state.
  2. **Return to Call**: Opens `MainActivity` with `handoverAudioAction=return_to_session`, expanding `VoiceCallOverlay`.
  3. **End Call**: Ends Telecom call, stops `HandoverCallService`, posts `POST /api/calls/:id/end` (`reason: notification_end`), clears session state, and dismisses the notification.

### B. Live Audio Room (`handover_ongoing_rooms_v1`)
- **Displays**: Room name, `LIVE` / `RECONNECTING`, participant role (`Host` / `Admin` / `Speaker` / `Listener`), participant count, mic/playback state, and live chronometer.
- **Role-Based Actions**:
  - **Host / Admin / Speaker (`canSpeak = true`)**:
    1. **Mute / Unmute**: Verifies both role authorization AND Android `RECORD_AUDIO` permission before permitting Unmute; immediately updates native mic mute, fires Supabase RPC `update_audio_room_mic_state`, updates notification, and syncs JS WebRTC.
    2. **Return to Room**: Brings Handover directly to `RoomsScreen`.
    3. **Leave Room**: See Section 2 (Host Protection).
  - **Listener (`canSpeak = false`)**:
    1. **Mute Audio / Unmute Audio**: Toggles local remote audio playback muting only. Never exposes or permits microphone Unmute.
    2. **Return to Room**: Brings Handover directly to `RoomsScreen`.
    3. **Leave Room**: Stops `HandoverAudioService`, fires Supabase RPC `leave_audio_room`, and dismisses the notification.

## 2. Host Leaving Through Notification

When `role === "host"` and `participantCount > 1`, tapping **Leave Room** in the notification does **not** immediately call `leave_audio_room` (which would leave participants without an active host). Instead:
1. `AudioSessionActionReceiver` saves a pending `"leave_room"` action and launches `MainActivity`.
2. `PersistentAudioSessionManager` opens `RoomsScreen` with the **Host Leave Confirmation** sheet:
   - **Transfer ownership and leave** (promotes selected participant via `moderate_room_participant(..., 'transfer_host')` then leaves).
   - **End room for everyone** (`end_audio_room`).
   - **Cancel** (stays connected).
