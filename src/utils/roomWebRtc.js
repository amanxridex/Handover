import { broadcastRealtimeEvent, subscribeRealtimeChannel } from '../services/realtimeService.js';
import { getHandoverIceServers } from './iceConfig';

const STAGE_ROLES = new Set(['host', 'admin', 'speaker']);

export class AudioRoomWebRtcClient {
  constructor({ roomId, myUserId, onRemoteStream, onSpeakingChange, onError }) {
    this.roomId = roomId;
    this.myUserId = myUserId;
    this.onRemoteStream = onRemoteStream;
    this.onSpeakingChange = onSpeakingChange;
    this.onError = onError;

    this.channelName = `audio_room_rtc:${roomId}`;
    this.peers = new Map(); // peerId -> RTCPeerConnection
    this.remoteAudios = new Map(); // peerId -> HTMLAudioElement
    this.allowedStageIds = new Set();
    this.myRole = 'listener';
    this.localStream = null;
    this.audioContext = null;
    this.vadTimer = null;
    this.lastSpeaking = false;
    this.destroyed = false;

    this.unsubscribe = subscribeRealtimeChannel(this.channelName, 'rtc_signal', (msg) => {
      this._handleSignal(msg).catch(() => {});
    });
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
      if (!this.peers.has(peerId) && this.myUserId < peerId) {
        this._createPeer(peerId, true).catch(() => {});
      }
    }
  }

  async enableMic() {
    if (!STAGE_ROLES.has(this.myRole)) {
      throw new Error('LISTENER_CANNOT_PUBLISH_AUDIO');
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('MICROPHONE_UNSUPPORTED');
    }
    if (!this.localStream) {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    }
    const track = this.localStream.getAudioTracks()[0];
    if (!track) throw new Error('NO_AUDIO_TRACK');
    track.enabled = true;

    for (const [peerId, pc] of this.peers.entries()) {
      const senders = pc.getSenders();
      const audioSender = senders.find((s) => s.track?.kind === 'audio');
      if (audioSender) {
        await audioSender.replaceTrack(track);
      } else {
        pc.addTrack(track, this.localStream);
        await this._sendOffer(peerId, pc);
      }
    }
    this._startSpeakingMonitor();
  }

  disableMic() {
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

  _startSpeakingMonitor() {
    if (!this.localStream || this.vadTimer) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.audioContext = new Ctx();
      const src = this.audioContext.createMediaStreamSource(this.localStream);
      const analyser = this.audioContext.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      this.vadTimer = setInterval(() => {
        if (!this.localStream) return;
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        const avg = sum / data.length;
        const speaking = avg > 14;
        if (speaking !== this.lastSpeaking) {
          this.lastSpeaking = speaking;
          this.onSpeakingChange?.(speaking);
        }
      }, 280);
    } catch {
      // Ignore AudioContext restriction errors
    }
  }

  async _createPeer(peerId, isInitiator) {
    if (this.destroyed) return null;
    const iceServers = await getHandoverIceServers();
    const pc = new RTCPeerConnection({
      iceServers,
      iceTransportPolicy: import.meta.env.VITE_FORCE_TURN_RELAY === 'true' ? 'relay' : 'all',
    });
    this.peers.set(peerId, pc);

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
          from: this.myUserId,
          to: peerId,
          type: 'ice',
          candidate: e.candidate,
        });
      }
    };

    pc.ontrack = (e) => {
      // Enforce server role: never play audio from a listener
      if (!this.allowedStageIds.has(peerId)) return;
      const stream = e.streams?.[0] || new MediaStream([e.track]);
      let audioEl = this.remoteAudios.get(peerId);
      if (!audioEl) {
        audioEl = document.createElement('audio');
        audioEl.autoplay = true;
        audioEl.playsInline = true;
        this.remoteAudios.set(peerId, audioEl);
      }
      audioEl.srcObject = stream;
      audioEl.play().catch(() => {});
      this.onRemoteStream?.(peerId, stream);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        if (!this.destroyed && this.myUserId < peerId) {
          this._closePeer(peerId);
          this._createPeer(peerId, true).catch(() => {});
        }
      }
    };

    if (STAGE_ROLES.has(this.myRole) && this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        pc.addTrack(track, this.localStream);
      }
    } else {
      pc.addTransceiver('audio', { direction: 'recvonly' });
    }

    if (isInitiator) {
      await this._sendOffer(peerId, pc);
    }
    return pc;
  }

  async _sendOffer(peerId, pc) {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
      from: this.myUserId,
      to: peerId,
      type: 'offer',
      sdp: pc.localDescription,
    });
  }

  async _handleSignal(msg) {
    if (this.destroyed || !msg || msg.to !== this.myUserId || !msg.from) return;
    const peerId = msg.from;
    let pc = this.peers.get(peerId);

    if (msg.type === 'offer') {
      if (!pc) pc = await this._createPeer(peerId, false);
      if (!pc) return;
      await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
        from: this.myUserId,
        to: peerId,
        type: 'answer',
        sdp: pc.localDescription,
      });
    } else if (msg.type === 'answer' && pc) {
      await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    } else if (msg.type === 'ice' && pc && msg.candidate) {
      await pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
    }
  }

  _closePeer(peerId) {
    const pc = this.peers.get(peerId);
    if (pc) {
      pc.close();
      this.peers.delete(peerId);
    }
    const audioEl = this.remoteAudios.get(peerId);
    if (audioEl) {
      audioEl.srcObject = null;
      this.remoteAudios.delete(peerId);
    }
  }

  destroy() {
    this.destroyed = true;
    this.disableMic();
    this.unsubscribe?.();
    for (const peerId of Array.from(this.peers.keys())) {
      this._closePeer(peerId);
    }
  }
}
