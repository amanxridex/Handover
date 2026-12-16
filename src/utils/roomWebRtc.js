import { broadcastRealtimeEvent, subscribeRealtimeChannel } from '../services/realtimeService.js';
import { getHandoverIceServers } from './iceConfig';

function isMicAllowedInSettings() {
  try {
    const raw = window?.localStorage?.getItem('handover_settings_v1');
    if (!raw) return true;
    const parsed = JSON.parse(raw);
    return parsed?.permMicAllowed !== false;
  } catch {
    return true;
  }
}

function getRoomAudioBin() {
  if (typeof document === 'undefined') return null;
  let bin = document.getElementById('handover-room-audio-bin');
  if (!bin) {
    bin = document.createElement('div');
    bin.id = 'handover-room-audio-bin';
    bin.setAttribute('aria-hidden', 'true');
    bin.style.cssText = 'position:fixed;width:0;height:0;overflow:hidden;pointer-events:none;opacity:0;';
    document.body.appendChild(bin);
  }
  return bin;
}

const STAGE_ROLES = new Set(['host', 'admin', 'speaker']);
const MAX_PEER_RECONNECTS = 4;

export class AudioRoomWebRtcClient {
  constructor({
    roomId,
    myUserId,
    onRemoteStream,
    onSpeakingChange,
    onConnectionStateChange,
    onError,
  }) {
    this.roomId = roomId;
    this.myUserId = myUserId;
    this.onRemoteStream = onRemoteStream;
    this.onSpeakingChange = onSpeakingChange;
    this.onConnectionStateChange = onConnectionStateChange;
    this.onError = onError;

    this.channelName = `audio_room_rtc:${roomId}`;
    this.peers = new Map(); // peerId -> RTCPeerConnection
    this.peerCreating = new Map(); // peerId -> Promise<RTCPeerConnection>
    this.pendingIce = new Map(); // peerId -> RTCIceCandidateInit[]
    this.makingOffer = new Map(); // peerId -> boolean
    this.remoteAudios = new Map(); // peerId -> HTMLAudioElement
    this.peerReconnectCounts = new Map(); // peerId -> number
    this.allowedStageIds = new Set();
    this.myRole = 'listener';
    this.localStream = null;
    this.micMuted = true;
    this.playbackMuted = false;
    this.selectedInputDeviceId = '';
    this.selectedOutputDeviceId = '';
    this.audioContext = null;
    this.vadTimer = null;
    this.lastSpeaking = false;
    this.destroyed = false;

    // Warm ICE credentials immediately at 0ms when entering room
    this.iceServersPromise = getHandoverIceServers().catch(() => undefined);

    this.unsubscribe = subscribeRealtimeChannel(this.channelName, 'rtc_signal', (msg) => {
      this._handleSignal(msg).catch(() => {});
    });

    this._onOnline = () => {
      if (this.destroyed) return;
      for (const [peerId, pc] of this.peers.entries()) {
        if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
          this._recoverPeer(peerId);
        }
      }
    };

    this._onVisibilityChange = () => {
      if (this.destroyed || typeof document === 'undefined') return;
      if (document.visibilityState === 'visible') {
        this.unlockPlayback();
        for (const [peerId, pc] of this.peers.entries()) {
          if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
            this._recoverPeer(peerId);
          }
        }
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this._onOnline);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  unlockPlayback() {
    for (const audioEl of this.remoteAudios.values()) {
      audioEl.muted = this.playbackMuted;
      if (audioEl.srcObject && audioEl.paused) {
        audioEl.play().catch(() => {});
      }
    }
  }

  syncServerParticipants(participants = [], myRole = 'listener') {
    this.myRole = myRole;
    const nextStage = new Set();
    const activeIds = new Set();

    for (const p of participants) {
      activeIds.add(p.user_id);
      if (STAGE_ROLES.has(p.role)) {
        nextStage.add(p.user_id);
      }
    }
    this.allowedStageIds = nextStage;

    // Update mute state of any attached remote <audio> elements based on current stage role
    for (const [peerId, audioEl] of this.remoteAudios.entries()) {
      audioEl.muted = this.playbackMuted || !this.allowedStageIds.has(peerId);
      if (!audioEl.muted && audioEl.paused && audioEl.srcObject) {
        audioEl.play().catch(() => {});
      }
    }

    // Immediately revoke mic if server demoted this user to listener
    if (!STAGE_ROLES.has(myRole) && this.localStream) {
      this.disableMic();
    }

    // Close peers that left
    for (const peerId of Array.from(this.peers.keys())) {
      if (!activeIds.has(peerId)) {
        this._closePeer(peerId);
      }
    }

    // Establish connections with active peers (deterministic initiator: lexicographically smaller ID)
    for (const peerId of activeIds) {
      if (peerId === this.myUserId) continue;
      if (!this.peers.has(peerId) && !this.peerCreating.has(peerId) && this.myUserId < peerId) {
        this._createPeer(peerId, true).catch(() => {});
      }
    }
  }

  async enableMic(deviceId = undefined) {
    if (!STAGE_ROLES.has(this.myRole)) {
      throw new Error('LISTENER_CANNOT_PUBLISH_AUDIO');
    }
    if (!isMicAllowedInSettings()) {
      throw new Error('MICROPHONE_DISABLED_IN_SETTINGS');
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('MICROPHONE_UNSUPPORTED');
    }
    if (deviceId) {
      this.selectedInputDeviceId = deviceId;
    }
    const audioConstraint = this.selectedInputDeviceId
      ? {
          deviceId: { exact: this.selectedInputDeviceId },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        }
      : {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        };

    if (!this.localStream) {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraint,
        video: false,
      });
    }
    const track = this.localStream.getAudioTracks()[0];
    if (!track) throw new Error('NO_AUDIO_TRACK');
    track.enabled = true;
    this.micMuted = false;

    for (const [peerId, pc] of this.peers.entries()) {
      const audioTransceiver = pc
        .getTransceivers()
        .find((t) => t.receiver?.track?.kind === 'audio' || t.sender?.track?.kind === 'audio');
      if (audioTransceiver) {
        const needsRenegotiation = audioTransceiver.direction !== 'sendrecv';
        audioTransceiver.direction = 'sendrecv';
        await audioTransceiver.sender.replaceTrack(track).catch(() => {});
        if (needsRenegotiation) {
          await this._sendOffer(peerId, pc).catch(() => {});
        }
      } else {
        pc.addTrack(track, this.localStream);
        await this._sendOffer(peerId, pc).catch(() => {});
      }
    }
    this._startSpeakingMonitor();
  }

  disableMic() {
    this.micMuted = true;
    if (this.vadTimer) {
      clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
    if (this.audioContext) {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
    if (this.lastSpeaking) {
      this.lastSpeaking = false;
      this.onSpeakingChange?.(false);
    }
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        track.stop();
      }
      this.localStream = null;
    }
    for (const pc of this.peers.values()) {
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind === 'audio') {
          sender.replaceTrack(null).catch(() => {});
        }
      }
    }
  }

  setPlaybackMuted(muted) {
    this.playbackMuted = Boolean(muted);
    for (const [peerId, audioEl] of this.remoteAudios.entries()) {
      audioEl.muted = this.playbackMuted || !this.allowedStageIds.has(peerId);
    }
  }

  async setOutputDevice(deviceId) {
    this.selectedOutputDeviceId = deviceId || '';
    for (const audioEl of this.remoteAudios.values()) {
      if (typeof audioEl.setSinkId === 'function' && this.selectedOutputDeviceId) {
        await audioEl.setSinkId(this.selectedOutputDeviceId).catch(() => {});
      }
    }
  }

  _emitAggregateConnectionState() {
    if (this.destroyed) return;
    if (this.peers.size === 0) {
      this.onConnectionStateChange?.('ACTIVE');
      return;
    }
    let hasConnected = false;
    let hasReconnecting = false;
    let hasConnecting = false;
    for (const pc of this.peers.values()) {
      if (pc.connectionState === 'connected') hasConnected = true;
      else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') hasReconnecting = true;
      else hasConnecting = true;
    }
    if (hasReconnecting && !hasConnected) {
      this.onConnectionStateChange?.('RECONNECTING');
    } else if (hasConnected) {
      this.onConnectionStateChange?.('ACTIVE');
    } else if (hasConnecting) {
      this.onConnectionStateChange?.('CONNECTING');
    }
  }

  _recoverPeer(peerId) {
    const attempts = this.peerReconnectCounts.get(peerId) || 0;
    if (attempts >= MAX_PEER_RECONNECTS) return;
    this.peerReconnectCounts.set(peerId, attempts + 1);
    if (this.myUserId < peerId) {
      this._closePeer(peerId);
      this._createPeer(peerId, true).catch(() => {});
    }
  }

  _startSpeakingMonitor() {
    if (!this.localStream || this.vadTimer) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.audioContext = new Ctx();
      if (this.audioContext.state === 'suspended') {
        this.audioContext.resume().catch(() => {});
      }
      const src = this.audioContext.createMediaStreamSource(this.localStream);
      const analyser = this.audioContext.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      this.vadTimer = setInterval(() => {
        if (!this.localStream || this.micMuted) return;
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        const avg = sum / data.length;
        const speaking = avg > 14;
        if (speaking !== this.lastSpeaking) {
          this.lastSpeaking = speaking;
          this.onSpeakingChange?.(speaking);
        }
      }, 220);
    } catch {
      // Ignore AudioContext restriction errors
    }
  }

  async _createPeer(peerId, isInitiator) {
    if (this.destroyed) return null;
    if (this.peers.has(peerId)) return this.peers.get(peerId);
    if (this.peerCreating.has(peerId)) return this.peerCreating.get(peerId);

    const createPromise = (async () => {
      const iceServers = (await this.iceServersPromise) || (await getHandoverIceServers());
      if (this.destroyed) return null;
      const pc = new RTCPeerConnection({
        iceServers,
        iceTransportPolicy: import.meta.env.VITE_FORCE_TURN_RELAY === 'true' ? 'relay' : 'all',
      });
      this.peers.set(peerId, pc);

      pc.onicecandidate = (e) => {
        if (e.candidate && !this.destroyed) {
          broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
            from: this.myUserId,
            to: peerId,
            type: 'ice',
            candidate: e.candidate,
          });
        }
      };

      pc.ontrack = (e) => {
        if (this.destroyed) return;
        const stream = e.streams?.[0] || new MediaStream([e.track]);
        let audioEl = this.remoteAudios.get(peerId);
        if (!audioEl) {
          audioEl = document.createElement('audio');
          audioEl.autoplay = true;
          audioEl.playsInline = true;
          const bin = getRoomAudioBin();
          if (bin) bin.appendChild(audioEl);
          if (this.selectedOutputDeviceId && typeof audioEl.setSinkId === 'function') {
            audioEl.setSinkId(this.selectedOutputDeviceId).catch(() => {});
          }
          this.remoteAudios.set(peerId, audioEl);
        }
        audioEl.muted = this.playbackMuted || !this.allowedStageIds.has(peerId);
        audioEl.srcObject = stream;
        audioEl.play().catch(() => {});
        this.onRemoteStream?.(peerId, stream);
      };

      pc.onconnectionstatechange = () => {
        if (this.destroyed) return;
        if (pc.connectionState === 'connected') {
          this.peerReconnectCounts.set(peerId, 0);
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          this._recoverPeer(peerId);
        }
        this._emitAggregateConnectionState();
      };

      if (isInitiator) {
        if (STAGE_ROLES.has(this.myRole) && this.localStream && !this.micMuted) {
          for (const track of this.localStream.getAudioTracks()) {
            pc.addTrack(track, this.localStream);
          }
        } else {
          pc.addTransceiver('audio', {
            direction: STAGE_ROLES.has(this.myRole) ? 'sendrecv' : 'recvonly',
          });
        }
        await this._sendOffer(peerId, pc);
      }

      return pc;
    })();

    this.peerCreating.set(peerId, createPromise);
    try {
      return await createPromise;
    } finally {
      this.peerCreating.delete(peerId);
    }
  }

  async _sendOffer(peerId, pc) {
    if (this.destroyed || this.makingOffer.get(peerId)) return;
    this.makingOffer.set(peerId, true);
    try {
      const offer = await pc.createOffer();
      if (pc.signalingState !== 'stable') return;
      await pc.setLocalDescription(offer);
      await broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
        from: this.myUserId,
        to: peerId,
        type: 'offer',
        sdp: pc.localDescription,
      });
    } finally {
      this.makingOffer.set(peerId, false);
    }
  }

  async _flushPendingIce(peerId, pc) {
    const queued = this.pendingIce.get(peerId);
    if (!queued || queued.length === 0) return;
    this.pendingIce.delete(peerId);
    for (const c of queued) {
      await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
    }
  }

  async _handleSignal(msg) {
    if (this.destroyed || !msg || msg.to !== this.myUserId || !msg.from) return;
    const peerId = msg.from;
    let pc = this.peers.get(peerId) || (await this.peerCreating.get(peerId)) || null;

    if (msg.type === 'offer') {
      if (!pc) pc = await this._createPeer(peerId, false);
      if (!pc) return;
      const polite = this.myUserId > peerId;
      const offerCollision = Boolean(this.makingOffer.get(peerId) || pc.signalingState !== 'stable');
      if (offerCollision && !polite) {
        return;
      }
      await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      await this._flushPendingIce(peerId, pc);

      // Align transceiver direction cleanly with our live speaker/listener role
      const canSend = STAGE_ROLES.has(this.myRole) && Boolean(this.localStream) && !this.micMuted;
      const audioTransceiver = pc
        .getTransceivers()
        .find((t) => t.receiver?.track?.kind === 'audio' || t.sender?.track?.kind === 'audio');
      if (audioTransceiver) {
        audioTransceiver.direction = canSend || STAGE_ROLES.has(this.myRole) ? 'sendrecv' : 'recvonly';
        if (canSend) {
          const track = this.localStream.getAudioTracks()[0];
          if (track) await audioTransceiver.sender.replaceTrack(track).catch(() => {});
        }
      }

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
        from: this.myUserId,
        to: peerId,
        type: 'answer',
        sdp: pc.localDescription,
      });
    } else if (msg.type === 'answer' && pc) {
      await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp)).catch(() => {});
      await this._flushPendingIce(peerId, pc);
    } else if (msg.type === 'ice' && msg.candidate) {
      if (pc && pc.remoteDescription && pc.remoteDescription.type) {
        await pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
      } else {
        const list = this.pendingIce.get(peerId) || [];
        list.push(msg.candidate);
        if (list.length <= 40) this.pendingIce.set(peerId, list);
      }
    }
  }

  _closePeer(peerId) {
    this.pendingIce.delete(peerId);
    this.makingOffer.delete(peerId);
    const pc = this.peers.get(peerId);
    if (pc) {
      pc.close();
      this.peers.delete(peerId);
    }
    const audioEl = this.remoteAudios.get(peerId);
    if (audioEl) {
      audioEl.srcObject = null;
      audioEl.remove();
      this.remoteAudios.delete(peerId);
    }
  }

  destroy() {
    this.destroyed = true;
    this.unsubscribe?.();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this._onOnline);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
    this.disableMic();
    for (const peerId of Array.from(this.peers.keys())) {
      this._closePeer(peerId);
    }
  }
}
