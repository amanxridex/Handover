import { useEffect, useState } from 'react';
import {
  broadcastRoomAvatarFrame,
  broadcastRoomChatMessage,
  broadcastRoomReaction,
  broadcastRoomSpeakingState,
  createAudioRoom,
  endAudioRoom,
  getAudioRoomState,
  joinAudioRoom,
  leaveAudioRoom,
  moderateRoomParticipant,
  reopenAudioRoom,
  spendDiamondsForRoomSticker,
  subscribeAudioRoomEvents,
  subscribeUserRoomNotifications,
  updateAudioRoomMicState,
} from './audioRoomsService';
import {
  CALL_TERMINAL_STATES,
  getRtcApiBase,
  transitionVoiceCall,
  updateVoiceCallMediaState,
} from './callEngine';
import {
  fetchProfileGiftingStats,
  getCachedDiamondBalance,
  getStoredSessionToken,
  updateCachedDiamondBalance,
} from './profileService';
import { getProfileLevelProgress } from '../data/profileLevels';
import { AudioRoomWebRtcClient } from '../utils/roomWebRtc';
import { PrivateCallWebRtcClient } from '../utils/privateCallWebRtc';
import { audioSessionNativeBridge } from '../utils/audioSessionNativeBridge';
import { callNativeBridge } from '../utils/callNativeBridge';

export const SESSION_TYPES = Object.freeze({
  NONE: 'NONE',
  PUBLIC_ROOM: 'PUBLIC_ROOM',
  PRIVATE_ROOM: 'PRIVATE_ROOM',
  PRIVATE_VOICE_CALL: 'PRIVATE_VOICE_CALL',
});

export const SESSION_STATES = Object.freeze({
  CONNECTING: 'CONNECTING',
  ACTIVE: 'ACTIVE',
  RECONNECTING: 'RECONNECTING',
  ENDING: 'ENDING',
  ENDED: 'ENDED',
  FAILED: 'FAILED',
});

const STAGE_ROLES = new Set(['host', 'admin', 'speaker']);
const ACTIVE_SESSION_PERSIST_KEY = 'handover_persistent_audio_session_v1';

const INITIAL_STATE = {
  sessionId: '',
  sessionType: SESSION_TYPES.NONE,
  connectionState: SESSION_STATES.ENDED,
  roomId: null,
  roomName: '',
  roomCode: '',
  roomVisibility: 'public',
  roomData: null,
  participants: [],
  participantCount: 0,
  callId: null,
  callData: null,
  peerId: '',
  peerName: '',
  peerUsername: '',
  peerAvatar: '',
  myUserId: '',
  myRole: 'listener',
  myDiamonds: null,
  micMuted: true,
  playbackMuted: false,
  speakerState: 'earpiece', // earpiece | speaker | bluetooth
  audioOutputDevice: '',
  startedAtMs: null,
  minimized: false,
  hostLeavePromptOpen: false,
  backgroundActive: false,
  nativeNotificationActive: false,
  localSpeaking: false,
  remoteSpeaking: false,
  qualityInfo: null,
  errorMsg: '',
  chatMessages: [],
  reactions: [],
  roomYouTube: null,
};

class PersistentAudioSessionManagerImpl {
  constructor() {
    this.state = { ...INITIAL_STATE };
    this.listeners = new Set();
    this.roomRtc = null;
    this.callRtc = null;
    this.roomSyncUnsub = null;
    this.userNotifUnsub = null;
    this.roomPollTimer = null;
    this.nativeHandles = [];
    this.pendingSyncOps = [];
    this._creatingRoomToken = null;
    this._joiningRoomToken = null;
    this._joiningRoomId = null;
    this._joiningPromise = null;
    this.initializedForUser = '';
    this.onNavigateToRoom = null;
    this.onNavigateToCall = null;
    this.onToast = null;

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this._flushPendingSyncOps();
        if (this.state.roomId && this.state.sessionType !== SESSION_TYPES.NONE) {
          this.syncRoomState();
        }
      });
      window.addEventListener('handover-avatar-frames-updated', (e) => {
        const nextFrameId = String(e?.detail?.equipped_frame_id || '');
        if (
          this.state.roomId &&
          this.state.myUserId &&
          this.state.sessionType !== SESSION_TYPES.NONE
        ) {
          this._patchParticipantFields(this.state.myUserId, {
            equipped_frame_id: nextFrameId,
          });
          broadcastRoomAvatarFrame(
            this.state.roomId,
            this.state.myUserId,
            nextFrameId
          );
        }
      });
      window.addEventListener('handover-diamonds-updated', (e) => {
        const nextDia = Number(e?.detail?.diamonds ?? e?.detail);
        if (Number.isFinite(nextDia) && this.state.myDiamonds !== nextDia) {
          this._setState({ myDiamonds: Math.max(0, Math.floor(nextDia)) });
        }
      });
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        const bg = document.visibilityState !== 'visible';
        if (this.state.sessionType !== SESSION_TYPES.NONE) {
          this._setState({ backgroundActive: bg });
        }
      });
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  getState() {
    return this.state;
  }

  setNavigationCallbacks({ onOpenRoom, onOpenCall, onEndCall, onToast } = {}) {
    if (onOpenRoom) this.onNavigateToRoom = onOpenRoom;
    if (onOpenCall) this.onNavigateToCall = onOpenCall;
    if (onEndCall) this.onEndCall = onEndCall;
    if (onToast) this.onToast = onToast;
  }

  _setState(patch) {
    this.state = { ...this.state, ...patch };
    this._persistSnapshot();
    for (const cb of Array.from(this.listeners)) {
      try {
        cb(this.state);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  _persistSnapshot() {
    try {
      if (
        this.state.sessionType === SESSION_TYPES.NONE ||
        this.state.connectionState === SESSION_STATES.ENDED ||
        String(this.state.roomId || '').startsWith('creating-')
      ) {
        window.localStorage.removeItem(ACTIVE_SESSION_PERSIST_KEY);
        return;
      }
      window.localStorage.setItem(
        ACTIVE_SESSION_PERSIST_KEY,
        JSON.stringify({
          sessionId: this.state.sessionId,
          sessionType: this.state.sessionType,
          roomId: this.state.roomId,
          callId: this.state.callId,
          myUserId: this.state.myUserId,
          myRole: this.state.myRole,
          speakerState: this.state.speakerState,
          startedAtMs: this.state.startedAtMs,
          updatedAt: Date.now(),
        })
      );
    } catch {
      // Ignore storage error
    }
  }

  async initialize(userId) {
    if (!userId || this.initializedForUser === userId) return;
    this.initializedForUser = userId;

    const token = getStoredSessionToken();
    if (audioSessionNativeBridge.isSupported() && token) {
      audioSessionNativeBridge.syncAuthContext({
        supabaseUrl: import.meta.env.VITE_SUPABASE_URL || '',
        supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
        sessionToken: token,
        userId,
        apiBaseUrl: getRtcApiBase(),
      });

      this._teardownNativeListeners();
      const h1 = await audioSessionNativeBridge.onSessionAction((ev) => {
        this._handleNativeNotificationAction(ev).catch(() => {});
      });
      const h2 = await audioSessionNativeBridge.onAudioRouteChanged((ev) => {
        if (ev?.route) this._setState({ speakerState: ev.route });
      });
      const h3 = await audioSessionNativeBridge.onAudioInterrupted((ev) => {
        this._handleAudioInterruption(ev);
      });
      this.nativeHandles.push(h1, h2, h3);

      const pending = await audioSessionNativeBridge.consumePendingAction();
      if (pending?.action) {
        await this._handleNativeNotificationAction(pending);
      }
    }

    // Attempt safe session restoration if an audio room was active before reload
    await this._restoreRoomIfStillLive(userId);
  }

  _teardownNativeListeners() {
    while (this.nativeHandles.length > 0) {
      const h = this.nativeHandles.pop();
      h?.remove?.();
    }
  }

  async _restoreRoomIfStillLive(userId) {
    if (this.state.sessionType !== SESSION_TYPES.NONE) return;
    try {
      const raw = window.localStorage.getItem(ACTIVE_SESSION_PERSIST_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (
        !saved ||
        saved.myUserId !== userId ||
        (saved.sessionType !== SESSION_TYPES.PUBLIC_ROOM &&
          saved.sessionType !== SESSION_TYPES.PRIVATE_ROOM) ||
        !saved.roomId
      ) {
        return;
      }
      const data = await getAudioRoomState(saved.roomId).catch(() => null);
      const stillInRoom =
        data?.room?.status === 'live' &&
        Array.isArray(data.participants) &&
        data.participants.some((p) => p.user_id === userId);
      if (!stillInRoom) {
        window.localStorage.removeItem(ACTIVE_SESSION_PERSIST_KEY);
        audioSessionNativeBridge.endAudioSession(saved.sessionId).catch(() => {});
        return;
      }
      // Restore as muted listener/speaker (never auto-resume unmuted mic after process recreation)
      await this._activateRoomSession({
        roomId: saved.roomId,
        userId,
        initialData: data,
        minimized: true,
        speakerState: saved.speakerState || 'earpiece',
        startedAtMs: saved.startedAtMs || Date.now(),
      });
    } catch {
      // Ignore corrupt saved state
    }
  }

  async _handleNativeNotificationAction(ev) {
    const action = ev?.action;
    if (!action) return;

    if (action === 'mute') {
      await this.setMicMuted(true);
    } else if (action === 'unmute') {
      await this.setMicMuted(false);
    } else if (action === 'mute_playback') {
      await this.setPlaybackMuted(true);
    } else if (action === 'unmute_playback') {
      await this.setPlaybackMuted(false);
    } else if (action === 'return_to_session') {
      this.setMinimized(false);
      if (this.state.sessionType === SESSION_TYPES.PRIVATE_VOICE_CALL) {
        this.onNavigateToCall?.(this.state.callData);
      } else if (this.state.roomId) {
        this.onNavigateToRoom?.(this.state.roomId);
      }
    } else if (action === 'end_call') {
      await this.endPrivateCallSession('notification_end');
    } else if (action === 'leave_room') {
      await this.requestLeaveRoom({ fromNotification: true });
    }
  }

  _handleAudioInterruption(ev) {
    if (this.state.sessionType === SESSION_TYPES.NONE) return;
    // Keep mic live while in-room YouTube playback holds WebView audio focus
    if (this.state.roomYouTube?.videoId) return;
    if (!this.state.micMuted) {
      // Mute local mic safely during system interruption (do not auto-unmute afterward)
      this.setMicMuted(true).catch(() => {});
      this.onToast?.(
        ev?.reason === 'cellular_or_system_hold'
          ? 'Audio paused for cellular call.'
          : 'Microphone muted during system interruption.'
      );
    }
  }

  _syncNativeNotification() {
    if (!audioSessionNativeBridge.isSupported()) return;
    const st = this.state;
    if (String(st.roomId || '').startsWith('creating-')) {
      return;
    }
    if (st.sessionType === SESSION_TYPES.NONE || st.connectionState === SESSION_STATES.ENDED) {
      if (st.nativeNotificationActive) {
        audioSessionNativeBridge.endAudioSession(st.sessionId).catch(() => {});
        this.state = { ...this.state, nativeNotificationActive: false };
      }
      return;
    }

    const payload = {
      sessionId: st.sessionId,
      sessionType: st.sessionType,
      roomId: st.roomId || '',
      callId: st.callId || '',
      title:
        st.sessionType === SESSION_TYPES.PRIVATE_VOICE_CALL
          ? st.peerName || 'Handover Member'
          : st.roomName || 'Handover Audio Room',
      role: st.myRole,
      canSpeak:
        st.sessionType === SESSION_TYPES.PRIVATE_VOICE_CALL || STAGE_ROLES.has(st.myRole),
      micMuted: Boolean(st.micMuted),
      playbackMuted: Boolean(st.playbackMuted),
      speakerState: st.speakerState,
      connectionState: st.connectionState,
      participantCount: st.participantCount || 0,
      startedAtMs: st.startedAtMs || Date.now(),
    };

    if (!st.nativeNotificationActive) {
      audioSessionNativeBridge.startAudioSession(payload).catch(() => {});
      this.state = { ...this.state, nativeNotificationActive: true };
    } else {
      audioSessionNativeBridge.updateAudioSession(payload).catch(() => {});
    }
  }

  async _flushPendingSyncOps() {
    while (this.pendingSyncOps.length > 0) {
      const op = this.pendingSyncOps.shift();
      try {
        await op();
      } catch {
        this.pendingSyncOps.unshift(op);
        break;
      }
    }
  }

  // =========================================================================
  // AUDIO ROOMS: JOIN, SYNC, ROLE-GATED CONTROLS, HOST LEAVE, END
  // =========================================================================
  _detachPreviousRoomInBackground(oldRoomId) {
    if (!oldRoomId || String(oldRoomId).startsWith('creating-')) return;
    const isHost = this.state.myRole === 'host';
    const others = (this.state.participants || []).filter(
      (p) => p.user_id !== this.state.myUserId
    );
    if (!isHost) {
      leaveAudioRoom(oldRoomId).catch(() => {});
      return;
    }
    if (others.length === 0) {
      endAudioRoom(oldRoomId).catch(() => {});
      return;
    }
    const nextHost =
      others.find((p) => p.role === 'admin') ||
      others.find((p) => p.role === 'speaker') ||
      others[0];
    if (nextHost?.user_id) {
      moderateRoomParticipant(oldRoomId, nextHost.user_id, 'transfer_host')
        .then(() => leaveAudioRoom(oldRoomId))
        .catch(() => endAudioRoom(oldRoomId).catch(() => {}));
    } else {
      endAudioRoom(oldRoomId).catch(() => {});
    }
  }

  async reopenAndEnterRoom({ room, currentUser = null, forceEndCall = false }) {
    const userId = currentUser?.id;
    if (!room?.id) throw new Error('ROOM_REQUIRED');
    if (!userId) throw new Error('UNAUTHORIZED');

    if (this.state.sessionType === SESSION_TYPES.PRIVATE_VOICE_CALL) {
      if (!forceEndCall) {
        return { ok: false, requiresConfirmation: 'ACTIVE_CALL' };
      }
      await this.endPrivateCallSession('switched_to_room');
    }

    if (
      (this.state.sessionType === SESSION_TYPES.PUBLIC_ROOM ||
        this.state.sessionType === SESSION_TYPES.PRIVATE_ROOM) &&
      this.state.roomId
    ) {
      this._detachPreviousRoomInBackground(this.state.roomId);
    }

    this._teardownMediaClientsOnly();
    this._lastRoomSig = '';
    const startedAtMs = Date.now();
    const reopened = await reopenAudioRoom(room.id);
    const resolvedRoom = reopened?.room_state?.room || { ...room, status: 'live' };
    const vis = resolvedRoom.visibility === 'private' ? 'private' : 'public';
    const initialParticipants = Array.isArray(reopened?.room_state?.participants)
      ? reopened.room_state.participants
      : [];
    this._setState({
      sessionId: `room:${room.id}`,
      sessionType:
        vis === 'private' ? SESSION_TYPES.PRIVATE_ROOM : SESSION_TYPES.PUBLIC_ROOM,
      connectionState: SESSION_STATES.CONNECTING,
      roomId: room.id,
      roomName: resolvedRoom.name || room.name || '',
      roomCode: resolvedRoom.room_code || room.room_code || '',
      roomVisibility: vis,
      roomData: reopened?.room_state || { room: resolvedRoom, participants: initialParticipants },
      participants: initialParticipants,
      participantCount: initialParticipants.length,
      myUserId: userId,
      myRole: 'host',
      micMuted: true,
      minimized: false,
      startedAtMs,
      errorMsg: '',
    });
    this._setupRoomRealtimeAndRtc(room.id, userId);
    this.roomRtc?.unlockPlayback?.();
    await this._activateRoomSession({
      roomId: room.id,
      userId,
      initialData: reopened.room_state,
      minimized: false,
      startedAtMs,
    });
    return { ok: true, reopened };
  }

  async createAndEnterRoom({
    name,
    visibility = 'public',
    currentUser = null,
    forceEndCall = false,
  }) {
    const cleanName = String(name || '').trim();
    const userId = currentUser?.id;
    if (!cleanName) throw new Error('ROOM_NAME_REQUIRED');
    if (!userId) throw new Error('UNAUTHORIZED');

    if (this.state.sessionType === SESSION_TYPES.PRIVATE_VOICE_CALL) {
      if (!forceEndCall) {
        return { ok: false, requiresConfirmation: 'ACTIVE_CALL' };
      }
      await this.endPrivateCallSession('switched_to_room');
    }

    if (
      (this.state.sessionType === SESSION_TYPES.PUBLIC_ROOM ||
        this.state.sessionType === SESSION_TYPES.PRIVATE_ROOM) &&
      this.state.roomId
    ) {
      this._detachPreviousRoomInBackground(this.state.roomId);
    }

    const vis = visibility === 'private' ? 'private' : 'public';
    const tempRoomId = `creating-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    this._teardownMediaClientsOnly();
    this._creatingRoomToken = tempRoomId;
    this._lastRoomSig = '';

    const hostParticipant = {
      user_id: userId,
      role: 'host',
      is_muted: true,
      is_speaking: false,
      full_name: currentUser?.fullName || currentUser?.name || 'You',
      username: currentUser?.username || 'you',
      avatar_url: currentUser?.avatar || '',
    };

    const optimisticRoom = {
      id: tempRoomId,
      room_code: '',
      name: cleanName,
      visibility: vis,
      host_id: userId,
      status: 'live',
      created_at: new Date().toISOString(),
      host_name: hostParticipant.full_name,
      host_username: hostParticipant.username,
      host_avatar: hostParticipant.avatar_url,
      participant_count: 1,
      speakers_count: 1,
      speakers_preview: [hostParticipant],
    };

    const startedAtMs = Date.now();
    // 0ms instant navigation straight onto the live Clubhouse Stage
    this._setState({
      sessionId: `room:${tempRoomId}`,
      sessionType: vis === 'private' ? SESSION_TYPES.PRIVATE_ROOM : SESSION_TYPES.PUBLIC_ROOM,
      connectionState: SESSION_STATES.CONNECTING,
      roomId: tempRoomId,
      roomName: cleanName,
      roomCode: '',
      roomVisibility: vis,
      roomData: {
        room: optimisticRoom,
        my_role: 'host',
        my_muted: true,
        participants: [hostParticipant],
        join_requests: [],
        speaker_requests: [],
        my_speaker_request: null,
      },
      participants: [hostParticipant],
      participantCount: 1,
      callId: null,
      callData: null,
      myUserId: userId,
      myRole: 'host',
      micMuted: true,
      playbackMuted: false,
      speakerState: 'speaker',
      startedAtMs,
      minimized: false,
      hostLeavePromptOpen: false,
      errorMsg: '',
      chatMessages: [],
      reactions: [],
    });

    try {
      const created = await createAudioRoom({ name: cleanName, visibility: vis });
      if (this._creatingRoomToken !== tempRoomId || this.state.roomId !== tempRoomId) {
        if (created?.id) {
          endAudioRoom(created.id).catch(() => {});
        }
        return { ok: false, cancelled: true };
      }

      this._creatingRoomToken = null;
      this._setupRoomRealtimeAndRtc(created.id, userId);
      this.roomRtc?.unlockPlayback?.();

      const resolvedData = created.room_state || {
        room: created,
        my_role: 'host',
        my_muted: true,
        participants: [hostParticipant],
        join_requests: [],
        speaker_requests: [],
        my_speaker_request: null,
      };

      await this._activateRoomSession({
        roomId: created.id,
        userId,
        initialData: resolvedData,
        minimized: false,
        startedAtMs,
      });
      return { ok: true, created };
    } catch (err) {
      if (this._creatingRoomToken === tempRoomId) {
        this._creatingRoomToken = null;
        this._finalizeRoomLocalCleanup();
      }
      throw err;
    }
  }

  async joinRoomSession({
    roomId,
    userId,
    forceEndCall = false,
    roomPreview = null,
    currentUser = null,
    preloadedRoomState = null,
  }) {
    if (!roomId || !userId) throw new Error('INVALID_ROOM_SESSION');

    // Already connected to this exact room -> restore without reconnecting
    if (
      (this.state.sessionType === SESSION_TYPES.PUBLIC_ROOM ||
        this.state.sessionType === SESSION_TYPES.PRIVATE_ROOM) &&
      this.state.roomId === roomId &&
      this.state.connectionState !== SESSION_STATES.ENDED
    ) {
      this.roomRtc?.unlockPlayback?.();
      this.setMinimized(false);
      return { ok: true, reused: true };
    }

    // Deduplicate concurrent joins for the exact same room (e.g. WS push + poll fallback)
    if (this._joiningRoomId === roomId && this._joiningPromise) {
      return this._joiningPromise;
    }

    // Switching from an existing room: auto-leave if sole participant/listener; prompt only if hosting others
    if (
      (this.state.sessionType === SESSION_TYPES.PUBLIC_ROOM ||
        this.state.sessionType === SESSION_TYPES.PRIVATE_ROOM) &&
      this.state.roomId !== roomId
    ) {
      const prevRoomId = this.state.roomId;
      const isPrevPermanent = Boolean(this.state.roomData?.room?.is_permanent);
      const others = (this.state.participants || []).filter(
        (p) => p.user_id !== this.state.myUserId
      );
      if (this.state.myRole === 'host' && others.length > 0 && !isPrevPermanent && !String(prevRoomId || '').startsWith('creating-')) {
        throw new Error(
          'Transfer host or end your current room before joining another room.'
        );
      }
      if (this._creatingRoomToken === prevRoomId) {
        this._creatingRoomToken = null;
      }
      this._detachPreviousRoomInBackground(prevRoomId);
    }

    // Active private call confirmation check
    if (this.state.sessionType === SESSION_TYPES.PRIVATE_VOICE_CALL) {
      if (!forceEndCall) {
        return { ok: false, requiresConfirmation: 'ACTIVE_CALL' };
      }
      await this.endPrivateCallSession('switched_to_room');
    }

    this._teardownMediaClientsOnly();
    const joinToken = `join-${roomId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    this._joiningRoomToken = joinToken;
    this._joiningRoomId = roomId;
    this._creatingRoomToken = null;
    this._lastRoomSig = '';

    const runJoin = (async () => {
      const seedState = preloadedRoomState || null;
      const optimisticParticipants = Array.isArray(seedState?.participants)
        ? seedState.participants
        : [];
      if (!seedState && roomPreview && (roomPreview.visibility !== 'private' || roomPreview.host_id === userId)) {
        if (roomPreview.host_id) {
          optimisticParticipants.push({
            user_id: roomPreview.host_id,
            role: 'host',
            is_muted: true,
            is_speaking: false,
            full_name: roomPreview.host_name || 'Host',
            username: roomPreview.host_username || 'host',
            avatar_url: roomPreview.host_avatar || '',
          });
        }
        if (userId !== roomPreview.host_id) {
          optimisticParticipants.push({
            user_id: userId,
            role: 'listener',
            is_muted: true,
            is_speaking: false,
            full_name: currentUser?.fullName || 'You',
            username: currentUser?.username || 'you',
            avatar_url: currentUser?.avatar || '',
          });
        }
      }

      const previewRoom = seedState?.room || roomPreview;
      const previewType =
        previewRoom?.visibility === 'private'
          ? SESSION_TYPES.PRIVATE_ROOM
          : SESSION_TYPES.PUBLIC_ROOM;
      const initialRole =
        seedState?.my_role || (previewRoom?.host_id === userId ? 'host' : 'listener');

      // Subscribe to WebRTC & room WebSocket BEFORE hitting joinAudioRoom so 0 offers are missed
      this._setupRoomRealtimeAndRtc(roomId, userId);
      this.roomRtc?.unlockPlayback?.();

      if (previewRoom && (previewRoom.visibility !== 'private' || previewRoom.host_id === userId || seedState)) {
        this._setState({
          sessionId: `room:${roomId}`,
          sessionType: previewType,
          connectionState: seedState ? SESSION_STATES.ACTIVE : SESSION_STATES.CONNECTING,
          roomId,
          roomName: previewRoom.name || 'Audio Room',
          roomCode: previewRoom.room_code || '',
          roomVisibility: previewRoom.visibility || 'public',
          roomData: seedState || {
            room: previewRoom,
            my_role: initialRole,
            my_muted: true,
            participants: optimisticParticipants,
            join_requests: [],
            speaker_requests: [],
            my_speaker_request: null,
          },
          participants: optimisticParticipants,
          participantCount: optimisticParticipants.length || previewRoom.participant_count || 1,
          callId: null,
          callData: null,
          myUserId: userId,
          myRole: initialRole,
          micMuted: true,
          playbackMuted: false,
          speakerState: 'speaker',
          startedAtMs: Date.now(),
          minimized: false,
          hostLeavePromptOpen: false,
          errorMsg: '',
          chatMessages: [],
          reactions: [],
        });
      }

      try {
        let data = seedState;
        if (!data) {
          const joinRes = await joinAudioRoom(roomId);
          data = joinRes?.room_state || (await getAudioRoomState(roomId));
        }
        // Only abort if this join was superseded or cancelled via cleanup/leave/create.
        // Do NOT abort simply because previewRoom was omitted (e.g. private join_accepted push).
        if (this._joiningRoomToken !== joinToken) {
          return { ok: false, cancelled: true };
        }
        await this._activateRoomSession({
          roomId,
          userId,
          initialData: data,
          minimized: false,
        });
        return { ok: true };
      } catch (err) {
        if (this._joiningRoomToken === joinToken) {
          this._finalizeRoomLocalCleanup();
        }
        throw err;
      } finally {
        if (this._joiningRoomToken === joinToken) {
          this._joiningRoomToken = null;
          this._joiningRoomId = null;
          this._joiningPromise = null;
        }
      }
    })();

    this._joiningPromise = runJoin;
    return runJoin;
  }

  _setupRoomRealtimeAndRtc(roomId, userId) {
    this.roomRtc = new AudioRoomWebRtcClient({
      roomId,
      myUserId: userId,
      onSpeakingChange: (speaking) => {
        if (this.state.roomId !== roomId) return;
        this._patchParticipantFields(userId, { is_speaking: speaking });
        this._setState({ localSpeaking: speaking });
        // Ephemeral <3ms WebSocket signal ONLY (no Postgres write per syllable)
        broadcastRoomSpeakingState(roomId, userId, this.state.micMuted, speaking);
      },
      onConnectionStateChange: (connState) => {
        if (this.state.roomId === roomId) {
          this._setState({ connectionState: connState });
          this._syncNativeNotification();
        }
      },
    });

    this.roomSyncUnsub = subscribeAudioRoomEvents(roomId, (ev) => {
      if (this.state.roomId !== roomId) return;
      if (ev?.type === 'speaking_state' && ev.userId) {
        if (ev.userId !== userId) {
          this._patchParticipantFields(ev.userId, {
            is_speaking: Boolean(ev.isSpeaking && !ev.isMuted),
            ...(ev.isMuted !== undefined ? { is_muted: Boolean(ev.isMuted) } : {}),
          });
        }
        return;
      }
      if (ev?.type === 'mic_state' && ev.userId) {
        if (ev.userId !== userId) {
          this._patchParticipantFields(ev.userId, {
            is_muted: Boolean(ev.isMuted),
            is_speaking: Boolean(!ev.isMuted && ev.isSpeaking),
          });
        }
        return;
      }
      if (ev?.type === 'room_chat' && ev.message) {
        this._appendRoomChatMessage(ev.message);
        return;
      }
      if (ev?.type === 'room_reaction' && ev.reaction) {
        this._appendRoomReaction(ev.reaction);
        return;
      }
      if (ev?.type === 'room_appearance') {
        this.applyOptimisticRoomAppearance({
          ...(ev.theme !== undefined ? { theme: ev.theme } : {}),
          ...(ev.background_url !== undefined ? { background_url: ev.background_url } : {}),
        });
        return;
      }
      if (ev?.type === 'room_settings') {
        const nextRoom = {
          ...(this.state.roomData?.room || {}),
          ...(ev.name !== undefined ? { name: ev.name } : {}),
          ...(ev.bio !== undefined ? { bio: ev.bio } : {}),
          ...(ev.avatar_url !== undefined ? { avatar_url: ev.avatar_url } : {}),
          ...(ev.visibility !== undefined ? { visibility: ev.visibility } : {}),
        };
        this._setState({
          ...(ev.name !== undefined ? { roomName: ev.name } : {}),
          ...(ev.visibility !== undefined ? { roomVisibility: ev.visibility } : {}),
          roomData: {
            ...(this.state.roomData || {}),
            room: nextRoom,
          },
        });
        return;
      }
      if (ev?.type === 'seat_lock' && Number.isInteger(ev.seatIndex)) {
        this.applyOptimisticSeatLock(ev.seatIndex, Boolean(ev.locked));
        return;
      }
      if (ev?.type === 'room_youtube') {
        this._setState({
          roomYouTube: ev.videoId
            ? {
                videoId: String(ev.videoId),
                title: String(ev.title || 'YouTube'),
                sharedBy: String(ev.sharedBy || ''),
                isPlaying: ev.isPlaying !== false,
                currentTime: Number.isFinite(Number(ev.currentTime))
                  ? Number(ev.currentTime)
                  : 0,
                updatedAt: Number.isFinite(Number(ev.updatedAt))
                  ? Number(ev.updatedAt)
                  : Date.now(),
              }
            : null,
        });
        return;
      }
      if (ev?.type === 'frame_updated' && ev.userId) {
        this._patchParticipantFields(ev.userId, {
          equipped_frame_id: String(ev.equippedFrameId || ''),
        });
        return;
      }
      if (ev?.type === 'room_ended') {
        this.onToast?.('This room has ended.');
        this._finalizeRoomLocalCleanup();
        return;
      }
      this.syncRoomState();
    });

    this.userNotifUnsub = subscribeUserRoomNotifications(userId, (notif) => {
      if (notif?.message) this.onToast?.(notif.message);
      if (notif?.type === 'room_ended' || notif?.type === 'remove_participant') {
        this._finalizeRoomLocalCleanup();
      } else {
        this.syncRoomState();
      }
    });
  }

  _patchParticipantFields(targetUserId, patch) {
    const participants = this.state.participants || [];
    const idx = participants.findIndex((p) => p.user_id === targetUserId);
    if (idx === -1) return;
    const prev = participants[idx];
    let changed = false;
    for (const [k, v] of Object.entries(patch)) {
      if (prev[k] !== v) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    const nextParticipants = participants.slice();
    nextParticipants[idx] = { ...prev, ...patch };
    const nextRoomData = this.state.roomData
      ? { ...this.state.roomData, participants: nextParticipants }
      : this.state.roomData;
    this._setState({
      participants: nextParticipants,
      roomData: nextRoomData,
    });
  }

  _appendRoomChatMessage(message) {
    if (!message?.id) return;
    const prev = this.state.chatMessages || [];
    if (prev.some((m) => m.id === message.id)) return;
    const next = [...prev.slice(-79), message];
    this._setState({ chatMessages: next });
  }

  _appendRoomReaction(reaction) {
    if (!reaction?.id) return;
    if ((this.state.reactions || []).some((r) => r.id === reaction.id)) return;
    const ttl =
      reaction.kind === 'vip_entrance'
        ? 5100
        : reaction.isBigGift
          ? 4400
          : reaction.kind === 'sticker'
            ? 3200
            : 2400;
    const next = [...(this.state.reactions || []).slice(-11), reaction];
    this._setState({ reactions: next });
    setTimeout(() => {
      this._setState({
        reactions: (this.state.reactions || []).filter((r) => r.id !== reaction.id),
      });
    }, ttl);
  }

  async _announceVipEntranceIfEligible(roomId, userId, participants = []) {
    if (!roomId || !userId || String(roomId).startsWith('creating-')) return;
    const key = `${roomId}:${this.state.startedAtMs || 0}`;
    if (this._announcedEntranceRoomKey === key) return;
    this._announcedEntranceRoomKey = key;

    try {
      const me = (participants || []).find((p) => p.user_id === userId) || null;
      let vipLevel = Number(me?.profile_level || 0) || 0;
      if (!vipLevel) {
        const stats = await fetchProfileGiftingStats(userId).catch(() => null);
        if (stats) {
          vipLevel =
            Number(stats.profileLevel || 0) ||
            getProfileLevelProgress(stats.giftingXp || 0).level;
        }
      }
      if (vipLevel !== 8) return;
      if (this.state.roomId !== roomId) return;

      const entrance = {
        id: `ve-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: 'vip_entrance',
        vipLevel: 8,
        entranceUrl: '/vip-entrances/vip8-entrance.webp',
        userId,
        username: me?.username || 'vip8',
        fullName: me?.full_name || 'VIP 8 Member',
        ts: Date.now(),
      };
      this._appendRoomReaction(entrance);
      broadcastRoomReaction(roomId, entrance);
    } catch {
      // Non-fatal
    }
  }

  sendRoomChatMessage(text, currentUser = null) {
    const clean = String(text || '').trim();
    const roomId = this.state.roomId;
    const userId = this.state.myUserId;
    if (!clean || !roomId || !userId) return;
    const msgObj = {
      id: `rc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      roomId,
      userId,
      username: currentUser?.username || 'member',
      fullName: currentUser?.fullName || currentUser?.name || 'Member',
      avatarUrl: currentUser?.avatar || '',
      text: clean,
      ts: Date.now(),
    };
    this._appendRoomChatMessage(msgObj);
    broadcastRoomChatMessage(roomId, msgObj);
  }

  sendRoomReaction(emojiOrPayload, currentUser = null) {
    const roomId = this.state.roomId;
    const userId = this.state.myUserId;
    if (!emojiOrPayload || !roomId || !userId) return;
    const isStickerObj =
      typeof emojiOrPayload === 'object' && emojiOrPayload.kind === 'sticker';
    const reaction = isStickerObj
      ? {
          id: `rs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'sticker',
          stickerId: emojiOrPayload.stickerId || '',
          stickerUrl: emojiOrPayload.stickerUrl || '',
          stickerLabel: emojiOrPayload.stickerLabel || '',
          emoji: emojiOrPayload.emoji || '',
          isBigGift: Boolean(emojiOrPayload.isBigGift),
          cost: Number(emojiOrPayload.cost || 0),
          userId,
          username: currentUser?.username || 'member',
          targetUserId: emojiOrPayload.targetUserId || '',
          targetUsername: emojiOrPayload.targetUsername || '',
          ts: Date.now(),
        }
      : {
          id: `rr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          userId,
          username: currentUser?.username || 'member',
          emoji: emojiOrPayload,
          ts: Date.now(),
        };
    this._appendRoomReaction(reaction);
    broadcastRoomReaction(roomId, reaction);
  }

  async sendRoomStickerWithDiamonds({
    sticker,
    currentUser = null,
    targetParticipant = null,
  }) {
    const roomId = this.state.roomId;
    if (!sticker || !roomId || String(roomId).startsWith('creating-')) {
      return { ok: false, error: 'ROOM_NOT_READY' };
    }
    const cost = Math.max(0, Math.floor(Number(sticker.cost) || 0));
    const currentBalance = Number.isFinite(Number(this.state.myDiamonds))
      ? Number(this.state.myDiamonds)
      : getCachedDiamondBalance();

    if (cost > 0 && currentBalance < cost) {
      return {
        ok: false,
        error: 'INSUFFICIENT_DIAMONDS',
        required: cost,
        diamonds: currentBalance,
      };
    }

    const optimisticBalance = Math.max(0, currentBalance - cost);
    if (cost > 0) {
      this._setState({ myDiamonds: optimisticBalance });
      updateCachedDiamondBalance(optimisticBalance);
    }

    this.sendRoomReaction(
      {
        kind: 'sticker',
        stickerId: sticker.id,
        stickerUrl: sticker.url,
        stickerLabel: sticker.label,
        emoji: sticker.emoji,
        isBigGift: Boolean(sticker.isBigGift),
        cost,
        ...(targetParticipant?.user_id
          ? {
              targetUserId: targetParticipant.user_id,
              targetUsername: targetParticipant.username,
            }
          : {}),
      },
      currentUser
    );

    if (cost > 0) {
      try {
        const res = await spendDiamondsForRoomSticker(
          roomId,
          sticker.id,
          cost,
          targetParticipant?.user_id || null
        );
        if (res?.ok && Number.isFinite(Number(res.diamonds))) {
          this._setState({ myDiamonds: Number(res.diamonds) });
          updateCachedDiamondBalance(Number(res.diamonds));
          return { ok: true, diamonds: Number(res.diamonds), spent: res.spent ?? cost };
        }
        const restored = Number.isFinite(Number(res?.diamonds))
          ? Number(res.diamonds)
          : currentBalance;
        this._setState({ myDiamonds: restored });
        updateCachedDiamondBalance(restored);
        return {
          ok: false,
          error: res?.error || 'INSUFFICIENT_DIAMONDS',
          diamonds: restored,
          required: cost,
        };
      } catch (err) {
        this._setState({ myDiamonds: currentBalance });
        updateCachedDiamondBalance(currentBalance);
        return { ok: false, error: err?.message || 'SPEND_FAILED', diamonds: currentBalance };
      }
    }

    return { ok: true, diamonds: optimisticBalance, spent: 0 };
  }

  applyOptimisticSeatLock(seatIndex, locked, exactLockedSeats = null) {
    if (!this.state.roomData?.room) return;
    const curLocks = Array.isArray(this.state.roomData.room.locked_seats)
      ? this.state.roomData.room.locked_seats
      : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const nextLocks = Array.isArray(exactLockedSeats)
      ? exactLockedSeats
      : locked
        ? Array.from(new Set([...curLocks, seatIndex])).sort((a, b) => a - b)
        : curLocks.filter((s) => s !== seatIndex);
    this._setState({
      roomData: {
        ...this.state.roomData,
        room: {
          ...this.state.roomData.room,
          locked_seats: nextLocks,
        },
      },
    });
  }

  applyOptimisticSeatMove(userId, seatIndex) {
    if (!userId || !Number.isInteger(seatIndex) || seatIndex < 0 || seatIndex > 9) return;
    const prevParts = this.state.participants || [];
    const nextParts = prevParts.map((p) => {
      if (p.user_id !== userId) return p;
      return {
        ...p,
        seat_index: seatIndex,
        role: p.role === 'listener' ? 'speaker' : p.role,
      };
    });
    const nextRole =
      this.state.myUserId === userId && this.state.myRole === 'listener'
        ? 'speaker'
        : this.state.myRole;
    this._lastRoomSig = '';
    this._setState({
      participants: nextParts,
      myRole: nextRole,
      roomData: this.state.roomData
        ? {
            ...this.state.roomData,
            participants: nextParts,
            my_role: nextRole,
          }
        : this.state.roomData,
    });
  }

  applyOptimisticRoomAppearance(patch = {}) {
    if (!this.state.roomData?.room) return;
    const prevRoom = this.state.roomData.room;
    const nextRoom = {
      ...prevRoom,
      ...(patch.theme !== undefined && patch.theme !== null ? { theme: patch.theme } : {}),
      ...(patch.background_url !== undefined && patch.background_url !== null
        ? { background_url: patch.background_url }
        : {}),
    };
    const nextRoomData = {
      ...this.state.roomData,
      room: nextRoom,
    };
    this._lastRoomSig = JSON.stringify({
      myRole: this.state.myRole || 'listener',
      participants: (this.state.participants || []).map(
        (p) => `${p.user_id}:${p.role}:${p.is_muted ? 1 : 0}:${p.seat_index ?? ''}`
      ),
      locks: (nextRoom.locked_seats || []).join(','),
      jr: (nextRoomData.join_requests || []).map((j) => j.id),
      sr: (nextRoomData.speaker_requests || []).map((s) => s.id),
      msr: nextRoomData.my_speaker_request?.id || '',
      msrSt: nextRoomData.my_speaker_request?.status || '',
      theme: nextRoom.theme || 'obsidian-ink',
      bg: nextRoom.background_url || '',
    });
    this._setState({ roomData: nextRoomData });
  }

  applyOptimisticModeration(targetUserId, action) {
    if (!targetUserId || !action || !this.state.roomData) return;
    if (action === 'transfer_host' && this.state.roomData?.room?.is_permanent) {
      return;
    }
    const participants = (this.state.participants || []).slice();
    const idx = participants.findIndex((p) => p.user_id === targetUserId);
    if (idx === -1) return;

    let nextParticipants = participants;
    if (action === 'remove_participant') {
      nextParticipants = participants.filter((p) => p.user_id !== targetUserId);
    } else {
      const target = { ...participants[idx] };
      if (action === 'mute_speaker') {
        target.is_muted = true;
        target.is_speaking = false;
      } else if (action === 'promote_speaker') {
        target.role = 'speaker';
        target.is_muted = true;
        target.is_speaking = false;
      } else if (action === 'move_to_audience') {
        target.role = 'listener';
        target.is_muted = true;
        target.is_speaking = false;
      } else if (action === 'grant_admin') {
        target.role = 'admin';
      } else if (action === 'revoke_admin') {
        target.role = 'speaker';
      } else if (action === 'transfer_host') {
        target.role = 'host';
      }
      nextParticipants[idx] = target;
      if (action === 'transfer_host') {
        nextParticipants = nextParticipants.map((p) =>
          p.user_id === this.state.myUserId ? { ...p, role: 'admin' } : p
        );
      }
    }

    const myPart = nextParticipants.find((p) => p.user_id === this.state.myUserId);
    const nextRole = myPart?.role || this.state.myRole;
    this.roomRtc?.syncServerParticipants(nextParticipants, nextRole);
    this._setState({
      participants: nextParticipants,
      participantCount: nextParticipants.length,
      myRole: nextRole,
      roomData: {
        ...this.state.roomData,
        my_role: nextRole,
        participants: nextParticipants,
      },
    });
  }

  applyOptimisticSpeakerDecision(requestId, targetUserId, decision) {
    if (!this.state.roomData) return;
    const nextReqs = (this.state.roomData.speaker_requests || []).filter(
      (sr) => sr.id !== requestId
    );
    let nextParticipants = this.state.participants || [];
    if (decision === 'accepted' && targetUserId) {
      nextParticipants = nextParticipants.map((p) =>
        p.user_id === targetUserId
          ? { ...p, role: 'speaker', is_muted: true, is_speaking: false }
          : p
      );
      this.roomRtc?.syncServerParticipants(nextParticipants, this.state.myRole);
    }
    this._setState({
      participants: nextParticipants,
      roomData: {
        ...this.state.roomData,
        speaker_requests: nextReqs,
        participants: nextParticipants,
      },
    });
  }

  async _activateRoomSession({
    roomId,
    userId,
    initialData,
    minimized = false,
    speakerState = 'speaker',
    startedAtMs = Date.now(),
  }) {
    if (!this.roomRtc || this.state.roomId !== roomId) {
      this._teardownMediaClientsOnly();
      this._setupRoomRealtimeAndRtc(roomId, userId);
    }

    const room = initialData?.room || {};
    const myRole = initialData?.my_role || 'listener';
    const myDiamonds = Number.isFinite(Number(initialData?.my_diamonds))
      ? Number(initialData.my_diamonds)
      : getCachedDiamondBalance();
    const participants = initialData?.participants || [];
    const sessionType =
      room.visibility === 'private' ? SESSION_TYPES.PRIVATE_ROOM : SESSION_TYPES.PUBLIC_ROOM;

    this.roomRtc.syncServerParticipants(participants, myRole);

    if (!this.roomPollTimer) {
      this.roomPollTimer = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          this.syncRoomState();
        }
      }, 15000);
    }

    this._lastRoomSig = JSON.stringify({
      myRole,
      participants: participants.map(
        (p) => `${p.user_id}:${p.role}:${p.is_muted ? 1 : 0}:${p.equipped_frame_id || ''}:${p.seat_index ?? ''}`
      ),
      locks: (room.locked_seats || []).join(','),
      jr: (initialData?.join_requests || []).map((j) => j.id),
      sr: (initialData?.speaker_requests || []).map((s) => s.id),
      msr: initialData?.my_speaker_request?.id || '',
      msrSt: initialData?.my_speaker_request?.status || '',
      theme: room.theme || 'obsidian-ink',
      bg: room.background_url || '',
    });

    this._setState({
      sessionId: `room:${roomId}`,
      sessionType,
      connectionState: SESSION_STATES.ACTIVE,
      roomId,
      roomName: room.name || 'Audio Room',
      roomCode: room.room_code || '',
      roomVisibility: room.visibility || 'public',
      roomData: initialData,
      participants,
      participantCount: participants.length,
      callId: null,
      callData: null,
      myUserId: userId,
      myRole,
      myDiamonds,
      micMuted: true,
      playbackMuted: false,
      speakerState,
      startedAtMs,
      minimized,
      hostLeavePromptOpen: false,
      errorMsg: '',
    });

    this._syncNativeNotification();
    this._announceVipEntranceIfEligible(roomId, userId, participants);
  }

  async syncRoomState() {
    const roomId = this.state.roomId;
    if (
      !roomId ||
      String(roomId).startsWith('creating-') ||
      this._roomSyncInFlight ||
      (this.state.sessionType !== SESSION_TYPES.PUBLIC_ROOM &&
        this.state.sessionType !== SESSION_TYPES.PRIVATE_ROOM)
    ) {
      return;
    }

    this._roomSyncInFlight = true;
    try {
      const data = await getAudioRoomState(roomId);
      if (this.state.roomId !== roomId) return;
      if (!data?.room || data.room.status === 'ended') {
        this.onToast?.('This room has ended.');
        this._finalizeRoomLocalCleanup();
        return;
      }

      const prevRole = this.state.myRole;
      const nextRole = data.my_role || 'listener';
      const participants = data.participants || [];
      const stillPresent = participants.some((p) => p.user_id === this.state.myUserId);
      if (!stillPresent) {
        this._finalizeRoomLocalCleanup();
        return;
      }

      this.roomRtc?.syncServerParticipants(participants, nextRole);

      let nextMicMuted = this.state.micMuted;
      if (!STAGE_ROLES.has(nextRole) && !this.state.micMuted) {
        this.roomRtc?.disableMic();
        nextMicMuted = true;
        audioSessionNativeBridge.setMicMuted(true).catch(() => {});
        if (prevRole !== nextRole) {
          this.onToast?.('You were moved to Audience.');
        }
      }

      const nextSig = JSON.stringify({
        myRole: nextRole,
        participants: participants.map(
          (p) => `${p.user_id}:${p.role}:${p.is_muted ? 1 : 0}:${p.equipped_frame_id || ''}:${p.seat_index ?? ''}`
        ),
        locks: (data.room.locked_seats || []).join(','),
        jr: (data.join_requests || []).map((j) => j.id),
        sr: (data.speaker_requests || []).map((s) => s.id),
        msr: data.my_speaker_request?.id || '',
        msrSt: data.my_speaker_request?.status || '',
        theme: data.room.theme || 'obsidian-ink',
        bg: data.room.background_url || '',
      });
      if (nextSig === this._lastRoomSig && prevRole === nextRole) {
        return;
      }
      this._lastRoomSig = nextSig;

      // Preserve live local speaking flags for other peers so 15s sync never flashes speaking halos off
      const speakingById = new Map(
        (this.state.participants || []).map((p) => [p.user_id, Boolean(p.is_speaking)])
      );
      const mergedParticipants = participants.map((p) => ({
        ...p,
        is_speaking:
          p.user_id === this.state.myUserId
            ? this.state.localSpeaking
            : p.is_muted
              ? false
              : speakingById.get(p.user_id) || Boolean(p.is_speaking),
      }));

      const prevCount = this.state.participantCount;
      const syncedDiamonds = Number.isFinite(Number(data?.my_diamonds))
        ? Number(data.my_diamonds)
        : this.state.myDiamonds;
      if (Number.isFinite(Number(data?.my_diamonds))) {
        updateCachedDiamondBalance(Number(data.my_diamonds));
      }
      this._setState({
        roomData: { ...data, participants: mergedParticipants },
        roomName: data.room.name || this.state.roomName,
        participants: mergedParticipants,
        participantCount: mergedParticipants.length,
        myRole: nextRole,
        myDiamonds: syncedDiamonds,
        micMuted: nextMicMuted,
      });

      if (prevRole !== nextRole || prevCount !== mergedParticipants.length) {
        this._syncNativeNotification();
      }
    } catch {
      this._setState({ connectionState: SESSION_STATES.RECONNECTING });
      this._syncNativeNotification();
    } finally {
      this._roomSyncInFlight = false;
    }
  }

  async requestLeaveRoom({ fromNotification = false } = {}) {
    const roomId = this.state.roomId;
    if (!roomId) return { ok: true };

    const isPermanentRoom = Boolean(this.state.roomData?.room?.is_permanent);
    if (isPermanentRoom) {
      await this.leaveRoomConfirmed();
      return { ok: true };
    }

    const others = (this.state.participants || []).filter(
      (p) => p.user_id !== this.state.myUserId
    );
    if (this.state.myRole === 'host') {
      if (others.length === 0) {
        // Leave quietly without deleting the room immediately; server auto-ends after 5 straight empty minutes.
        await this.leaveRoomConfirmed();
        return { ok: true };
      }
      // Never leave a live room with active members without an authorized host
      this._setState({
        hostLeavePromptOpen: true,
        minimized: false,
      });
      if (fromNotification) {
        this.onNavigateToRoom?.(roomId);
      }
      return { ok: false, requiresHostAction: true };
    }

    await this.leaveRoomConfirmed();
    return { ok: true };
  }

  async transferHostAndLeave(newHostUserId) {
    const roomId = this.state.roomId;
    if (!roomId || !newHostUserId || this.state.roomData?.room?.is_permanent) return;
    await moderateRoomParticipant(roomId, newHostUserId, 'transfer_host');
    await this.leaveRoomConfirmed();
  }

  async leaveRoomConfirmed() {
    const roomId = this.state.roomId;
    if (!roomId) return;
    const isTemp = String(roomId).startsWith('creating-');
    if (this._creatingRoomToken === roomId) {
      this._creatingRoomToken = null;
    }
    this._setState({ connectionState: SESSION_STATES.ENDING, hostLeavePromptOpen: false });
    this._finalizeRoomLocalCleanup();
    if (!isTemp) {
      await leaveAudioRoom(roomId).catch(() => {});
    }
  }

  async endRoomForEveryone() {
    const roomId = this.state.roomId;
    if (!roomId || this.state.roomData?.room?.is_permanent) return;
    const isTemp = String(roomId).startsWith('creating-');
    if (this._creatingRoomToken === roomId) {
      this._creatingRoomToken = null;
    }
    this._setState({ connectionState: SESSION_STATES.ENDING, hostLeavePromptOpen: false });
    this._finalizeRoomLocalCleanup();
    if (!isTemp) {
      await endAudioRoom(roomId).catch(() => {});
    }
  }

  dismissHostLeavePrompt() {
    this._setState({ hostLeavePromptOpen: false });
  }

  _finalizeRoomLocalCleanup() {
    this._creatingRoomToken = null;
    this._joiningRoomToken = null;
    this._joiningRoomId = null;
    this._joiningPromise = null;
    this._teardownMediaClientsOnly();
    const oldSessionId = this.state.sessionId;
    this._setState({ ...INITIAL_STATE, myUserId: this.state.myUserId });
    if (audioSessionNativeBridge.isSupported()) {
      audioSessionNativeBridge.endAudioSession(oldSessionId).catch(() => {});
    }
  }

  // =========================================================================
  // PRIVATE VOICE CALLS: ATTACH, MEDIA, MINIMIZE, END
  // =========================================================================
  async attachVoiceCallSession({ call, userId }) {
    if (!call || !userId) return;
    const callId = call.call_id || call.id;

    if (CALL_TERMINAL_STATES.has(call.state)) {
      if (this.state.callId === callId) {
        this._finalizeCallLocalCleanup(call);
      }
      return;
    }

    if (this.state.callId && this.state.callId !== callId) this.clearPrivateCallSession();
    // An unanswered invitation must not disconnect a room.
    if (['INITIATED', 'RINGING'].includes(call.state) && call.receiver_id === userId) return;

    // If switching from an active audio room into a private call, tear down room media cleanly
    if (
      this.state.sessionType === SESSION_TYPES.PUBLIC_ROOM ||
      this.state.sessionType === SESSION_TYPES.PRIVATE_ROOM
    ) {
      this._finalizeRoomLocalCleanup();
    }

    const isCaller = call.caller_id === userId;
    const peerId = isCaller ? call.receiver_id : call.caller_id;
    const peerName = isCaller ? call.receiver_name : call.caller_name;
    const peerUsername = isCaller ? call.receiver_username : call.caller_username;
    const peerAvatar = isCaller ? call.receiver_avatar : call.caller_avatar;
    const startedAtMs = call.connected_at
      ? new Date(call.connected_at).getTime()
      : this.state.callId === callId
        ? this.state.startedAtMs
        : null;

    const mappedConn =
      call.state === 'ACTIVE'
        ? SESSION_STATES.ACTIVE
        : call.state === 'RECONNECTING'
          ? SESSION_STATES.RECONNECTING
          : SESSION_STATES.CONNECTING;

    const isMediaPhase =
      call.state === 'ACCEPTED' ||
      call.state === 'CONNECTING' ||
      call.state === 'ACTIVE' ||
      call.state === 'RECONNECTING';

    if (isMediaPhase && call.media_session_id && !this.callRtc) {
      transitionVoiceCall(callId, 'connecting').catch(() => {});
      const rtc = new PrivateCallWebRtcClient({
        mediaSessionId: call.media_session_id,
        mediaToken: call.media_token,
        myUserId: userId,
        peerUserId: peerId,
        isCaller,
        onConnectionState: (st) => {
          if (this.state.callId !== callId) return;
          if (st === 'connected') {
            const nowTs = this.state.startedAtMs || Date.now();
            this._setState({
              connectionState: SESSION_STATES.ACTIVE,
              startedAtMs: nowTs,
              micMuted: rtc.muted,
              errorMsg: '',
            });
            this._syncNativeNotification();
            transitionVoiceCall(callId, 'connected').catch(() => {});
          } else if (st === 'disconnected' || st === 'failed') {
            this._setState({ connectionState: SESSION_STATES.RECONNECTING });
            this._syncNativeNotification();
            transitionVoiceCall(callId, 'reconnecting').catch(() => {});
          }
        },
        onLocalSpeaking: (sp) => {
          this._setState({ localSpeaking: sp });
          updateVoiceCallMediaState(callId, rtc.muted, sp).catch(() => {});
        },
        onRemoteSpeaking: (sp) => {
          this._setState({ remoteSpeaking: sp });
        },
        onQualityChange: (q) => {
          this._setState({ qualityInfo: q });
        },
        onReconnectTimeout: async () => {
          this._setState({
            connectionState: SESSION_STATES.FAILED,
            errorMsg: 'Connection failed after network timeout.',
          });
          if (this.callRtc === rtc) await this.endPrivateCallSession('connection_failed', callId);
        },
      });
      this.callRtc = rtc;

      rtc.start().catch(async (err) => {
        if (this.callRtc !== rtc) return;
        const denied =
          err?.message === 'MICROPHONE_PERMISSION_DENIED' ||
          err?.message === 'Permission denied' ||
          err?.name === 'NotAllowedError';
        this._setState({
          connectionState: SESSION_STATES.FAILED,
          errorMsg: denied
            ? 'Microphone permission denied. Allow mic access in Settings to place voice calls.'
            : 'Microphone unavailable. Ending call safely.',
        });
        this.onToast?.(this.state.errorMsg);
        await this.endPrivateCallSession(denied ? 'mic_permission_denied' : 'connection_failed', callId);
      });
    }

    this._setState({
      sessionId: `call:${callId}`,
      sessionType: SESSION_TYPES.PRIVATE_VOICE_CALL,
      connectionState: mappedConn,
      roomId: null,
      roomName: '',
      roomData: null,
      participants: [],
      participantCount: 2,
      callId,
      callData: call,
      peerId,
      peerName: peerName || 'Handover Member',
      peerUsername: peerUsername || '',
      peerAvatar: peerAvatar || '',
      myUserId: userId,
      myRole: isCaller ? 'caller' : 'receiver',
      micMuted: this.callRtc ? this.callRtc.muted : false,
      playbackMuted: false,
      startedAtMs,
    });

    if (isMediaPhase) {
      this._syncNativeNotification();
    }
  }

  clearPrivateCallSession() {
    if (this.state.sessionType === SESSION_TYPES.PRIVATE_VOICE_CALL) this._finalizeCallLocalCleanup();
  }

  async endPrivateCallSession(reason = 'completed', fallbackCallId = null) {
    if (fallbackCallId && this.state.callId && fallbackCallId !== this.state.callId) return;
    const callId = fallbackCallId || this.state.callId;
    if (this.state.sessionType === SESSION_TYPES.PRIVATE_VOICE_CALL) {
      this._setState({ connectionState: SESSION_STATES.ENDING });
      this._finalizeCallLocalCleanup();
    }
    if (!callId || callId === 'pending-call') return;
    this.onEndCall?.(callId);
    await transitionVoiceCall(callId, 'end', reason).catch(() => {});
  }

  _finalizeCallLocalCleanup() {
    this._teardownMediaClientsOnly();
    const oldSessionId = this.state.sessionId;
    this._setState({ ...INITIAL_STATE, myUserId: this.state.myUserId });
    if (audioSessionNativeBridge.isSupported()) {
      audioSessionNativeBridge.endAudioSession(oldSessionId).catch(() => {});
    }
  }

  // =========================================================================
  // SHARED CONTROLS: MIC, PLAYBACK, OUTPUT ROUTE, MINIMIZE
  // =========================================================================
  async setMicMuted(muted) {
    const nextMuted = Boolean(muted);
    if (this.state.sessionType === SESSION_TYPES.NONE) return;

    if (this.state.sessionType === SESSION_TYPES.PRIVATE_VOICE_CALL) {
      this.callRtc?.setMuted(nextMuted);
      this._setState({ micMuted: nextMuted, localSpeaking: false });
      callNativeBridge.setMuted(this.state.callId, nextMuted).catch(() => {});
      audioSessionNativeBridge.setMicMuted(nextMuted).catch(() => {});
      this._syncNativeNotification();

      const callId = this.state.callId;
      const syncFn = () => updateVoiceCallMediaState(callId, nextMuted, false);
      syncFn().catch(() => {
        this.pendingSyncOps.push(syncFn);
      });
      return;
    }

    // Room microphone control strictly gated to stage roles
    if (!nextMuted && !STAGE_ROLES.has(this.state.myRole)) {
      this.onToast?.('Listeners cannot unmute. Raise your hand to speak.');
      return;
    }

    const roomId = this.state.roomId;
    const myUserId = this.state.myUserId;
    // Flip UI state immediately at 0ms
    this._patchParticipantFields(myUserId, {
      is_muted: nextMuted,
      ...(nextMuted ? { is_speaking: false } : {}),
    });
    this._setState({ micMuted: nextMuted, localSpeaking: false });
    audioSessionNativeBridge.setMicMuted(nextMuted).catch(() => {});
    this._syncNativeNotification();

    if (!nextMuted) {
      try {
        await this.roomRtc?.enableMic();
      } catch (err) {
        this._patchParticipantFields(myUserId, { is_muted: true, is_speaking: false });
        this._setState({ micMuted: true, localSpeaking: false });
        audioSessionNativeBridge.setMicMuted(true).catch(() => {});
        this._syncNativeNotification();
        this.onToast?.(
          err?.message === 'MICROPHONE_DISABLED_IN_SETTINGS'
            ? 'Microphone is turned off in Settings -> App Permissions.'
            : err?.message === 'Permission denied' || err?.name === 'NotAllowedError'
              ? 'Microphone permission denied.'
              : 'Could not access microphone.'
        );
        return;
      }
    } else {
      this.roomRtc?.disableMic();
    }

    const syncFn = () => updateAudioRoomMicState(roomId, nextMuted, false, myUserId);
    syncFn().catch(() => {
      this.pendingSyncOps.push(syncFn);
    });
  }

  async toggleMic() {
    await this.setMicMuted(!this.state.micMuted);
  }

  async setPlaybackMuted(muted) {
    const next = Boolean(muted);
    this.roomRtc?.setPlaybackMuted(next);
    this._setState({ playbackMuted: next });
    audioSessionNativeBridge.setPlaybackMuted(next).catch(() => {});
    this._syncNativeNotification();
    this._announceVipEntranceIfEligible(roomId, userId, participants);
  }

  async togglePlaybackMuted() {
    await this.setPlaybackMuted(!this.state.playbackMuted);
  }

  async setAudioRoute(route) {
    const normalized = route === 'speaker' || route === 'bluetooth' ? route : 'earpiece';
    this._setState({ speakerState: normalized });
    if (audioSessionNativeBridge.isSupported()) {
      await audioSessionNativeBridge.setAudioRoute(normalized).catch(() => {});
    }
    if (this.state.sessionType === SESSION_TYPES.PRIVATE_VOICE_CALL && callNativeBridge.isSupported()) {
      await callNativeBridge.setAudioRoute(normalized).catch(() => {});
    }
    this._syncNativeNotification();
  }

  async cycleAudioRoute() {
    const order = ['earpiece', 'speaker', 'bluetooth'];
    const next = order[(order.indexOf(this.state.speakerState) + 1) % order.length];
    await this.setAudioRoute(next);
  }

  async toggleSpeakerRoute() {
    const next = this.state.speakerState === 'speaker' ? 'earpiece' : 'speaker';
    await this.setAudioRoute(next);
    return next;
  }

  async switchInputDevice(deviceId) {
    if (this.callRtc) {
      await this.callRtc.switchInputDevice(deviceId);
    } else if (this.roomRtc && !this.state.micMuted) {
      this.roomRtc.disableMic();
      await this.roomRtc.enableMic(deviceId);
    }
  }

  async setOutputDevice(deviceId) {
    this._setState({ audioOutputDevice: deviceId || '' });
    if (this.callRtc) {
      await this.callRtc.setOutputDevice(deviceId);
    } else if (this.roomRtc) {
      await this.roomRtc.setOutputDevice(deviceId);
    }
  }

  setMinimized(minimized) {
    if (this.state.minimized === Boolean(minimized)) return;
    this._setState({ minimized: Boolean(minimized) });
  }

  _teardownMediaClientsOnly() {
    this._joiningRoomToken = null;
    this._joiningRoomId = null;
    this._joiningPromise = null;
    if (this.roomPollTimer) {
      clearInterval(this.roomPollTimer);
      this.roomPollTimer = null;
    }
    this.roomSyncUnsub?.();
    this.roomSyncUnsub = null;
    this.userNotifUnsub?.();
    this.userNotifUnsub = null;
    if (this.roomRtc) {
      this.roomRtc.destroy();
      this.roomRtc = null;
    }
    if (this.callRtc) {
      this.callRtc.destroy();
      this.callRtc = null;
    }
  }

  destroyAll() {
    this._teardownMediaClientsOnly();
    const oldSessionId = this.state.sessionId;
    this.initializedForUser = '';
    this._teardownNativeListeners();
    this._setState({ ...INITIAL_STATE });
    if (audioSessionNativeBridge.isSupported() && oldSessionId) {
      audioSessionNativeBridge.endAudioSession(oldSessionId).catch(() => {});
    }
  }
}

export const persistentAudioSessionManager = new PersistentAudioSessionManagerImpl();

export function usePersistentAudioSession() {
  const [snapshot, setSnapshot] = useState(() => persistentAudioSessionManager.getState());
  useEffect(() => persistentAudioSessionManager.subscribe(setSnapshot), []);
  return snapshot;
}
