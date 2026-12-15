import { broadcastRealtimeEvent, subscribeRealtimeChannel } from '../services/realtimeService';
import { getHandoverIceServers } from './iceConfig';

export class PrivateCallWebRtcClient {
  constructor({
    mediaSessionId,
    mediaToken,
    myUserId,
    peerUserId,
    isCaller,
    onConnectionState,
    onLocalSpeaking,
    onRemoteSpeaking,
  }) {
    this.mediaSessionId = mediaSessionId;
    this.mediaToken = mediaToken;
    this.myUserId = myUserId;
    this.peerUserId = peerUserId;
    this.isCaller = isCaller;
    this.onConnectionState = onConnectionState;
    this.onLocalSpeaking = onLocalSpeaking;
    this.onRemoteSpeaking = onRemoteSpeaking;

    this.channelName = `private_call_rtc:${mediaSessionId}`;
    this.pc = null;
    this.localStream = null;
    this.remoteAudio = null;
    this.localCtx = null;
    this.remoteCtx = null;
    this.vadTimer = null;
    this.muted = false;
    this.destroyed = false;

    this.unsubscribe = subscribeRealtimeChannel(this.channelName, 'rtc_signal', (msg) => {
      this._handleSignal(msg).catch(() => {});
    });
  }

  async start(deviceId = undefined) {
    if (this.destroyed) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('MICROPHONE_UNSUPPORTED');
    }

    const audioConstraint = deviceId
      ? { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      : { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

    this.localStream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraint,
      video: false,
    });

    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !this.muted;
    }

    await this._initPeer();
    this._startVad();

    if (this.isCaller) {
      await this._sendOffer();
    }
  }

  async _initPeer() {
    if (this.pc) {
      this.pc.close();
    }
    const iceServers = await getHandoverIceServers();
    const pc = new RTCPeerConnection({
      iceServers,
      iceTransportPolicy: import.meta.env.VITE_FORCE_TURN_RELAY === 'true' ? 'relay' : 'all',
    });
    this.pc = pc;

    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = (e) => {
      if (e.candidate && !this.destroyed) {
        broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
          from: this.myUserId,
          to: this.peerUserId,
          mediaSessionId: this.mediaSessionId,
          type: 'ice',
          candidate: e.candidate,
        });
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams?.[0] || new MediaStream([e.track]);
      if (!this.remoteAudio) {
        this.remoteAudio = document.createElement('audio');
        this.remoteAudio.autoplay = true;
        this.remoteAudio.playsInline = true;
      }
      this.remoteAudio.srcObject = stream;
      this.remoteAudio.play().catch(() => {});
      this._startRemoteVad(stream);
    };

    pc.onconnectionstatechange = () => {
      if (this.destroyed) return;
      const st = pc.connectionState;
      this.onConnectionState?.(st);
      if (st === 'disconnected' || st === 'failed') {
        if (this.isCaller) {
          setTimeout(() => {
            if (!this.destroyed && this.pc) {
              this._sendOffer({ iceRestart: true }).catch(() => {});
            }
          }, 1200);
        }
      }
    };
  }

  async _sendOffer(opts = undefined) {
    if (!this.pc || this.destroyed) return;
    const offer = await this.pc.createOffer(opts);
    await this.pc.setLocalDescription(offer);
    await broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
      from: this.myUserId,
      to: this.peerUserId,
      mediaSessionId: this.mediaSessionId,
      type: 'offer',
      sdp: this.pc.localDescription,
    });
  }

  async _handleSignal(msg) {
    if (
      this.destroyed ||
      !msg ||
      msg.mediaSessionId !== this.mediaSessionId ||
      msg.from !== this.peerUserId ||
      msg.to !== this.myUserId
    ) {
      return;
    }

    if (!this.pc) await this._initPeer();

    if (msg.type === 'offer') {
      await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      await broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
        from: this.myUserId,
        to: this.peerUserId,
        mediaSessionId: this.mediaSessionId,
        type: 'answer',
        sdp: this.pc.localDescription,
      });
    } else if (msg.type === 'answer') {
      await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    } else if (msg.type === 'ice' && msg.candidate) {
      await this.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
    }
  }

  setMuted(nextMuted) {
    this.muted = Boolean(nextMuted);
    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        track.enabled = !this.muted;
      }
    }
    if (this.muted) {
      this.onLocalSpeaking?.(false);
    }
  }

  async switchInputDevice(deviceId) {
    if (!navigator.mediaDevices?.getUserMedia || !this.pc) return;
    const newStream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    const newTrack = newStream.getAudioTracks()[0];
    if (!newTrack) return;
    newTrack.enabled = !this.muted;

    const sender = this.pc.getSenders().find((s) => s.track?.kind === 'audio');
    if (sender) {
      await sender.replaceTrack(newTrack);
    }
    if (this.localStream) {
      for (const old of this.localStream.getTracks()) old.stop();
    }
    this.localStream = newStream;
  }

  async setOutputDevice(deviceId) {
    if (this.remoteAudio && typeof this.remoteAudio.setSinkId === 'function') {
      await this.remoteAudio.setSinkId(deviceId);
    }
  }

  _startVad() {
    if (!this.localStream || this.vadTimer) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.localCtx = new Ctx();
      const src = this.localCtx.createMediaStreamSource(this.localStream);
      const analyser = this.localCtx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      let prev = false;
      this.vadTimer = setInterval(() => {
        if (this.muted || !this.localStream) {
          if (prev) {
            prev = false;
            this.onLocalSpeaking?.(false);
          }
          return;
        }
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        const speaking = sum / data.length > 14;
        if (speaking !== prev) {
          prev = speaking;
          this.onLocalSpeaking?.(speaking);
        }
      }, 260);
    } catch {
      // Ignore AudioContext restriction
    }
  }

  _startRemoteVad(stream) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (this.remoteCtx) this.remoteCtx.close().catch(() => {});
      this.remoteCtx = new Ctx();
      const src = this.remoteCtx.createMediaStreamSource(stream);
      const analyser = this.remoteCtx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      let prev = false;
      const timer = setInterval(() => {
        if (this.destroyed) {
          clearInterval(timer);
          return;
        }
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        const speaking = sum / data.length > 12;
        if (speaking !== prev) {
          prev = speaking;
          this.onRemoteSpeaking?.(speaking);
        }
      }, 260);
    } catch {
      // Ignore AudioContext restriction
    }
  }

  destroy() {
    this.destroyed = true;
    if (this.vadTimer) {
      clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
    if (this.localCtx) {
      this.localCtx.close().catch(() => {});
      this.localCtx = null;
    }
    if (this.remoteCtx) {
      this.remoteCtx.close().catch(() => {});
      this.remoteCtx = null;
    }
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) track.stop();
      this.localStream = null;
    }
    if (this.remoteAudio) {
      this.remoteAudio.srcObject = null;
      this.remoteAudio = null;
    }
    if (this.pc) {
      this.pc.close();
      this.pc = null;
    }
    this.unsubscribe?.();
  }
}
