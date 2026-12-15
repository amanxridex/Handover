import { broadcastRealtimeEvent, subscribeRealtimeChannel } from '../services/realtimeService';
import { getHandoverIceServers } from './iceConfig';

const MAX_RECONNECT_ATTEMPTS = 4;
const RECONNECT_GRACE_MS = Number(import.meta.env.VITE_CALL_RECONNECT_TIMEOUT_SECONDS || 25) * 1000;

export class PrivateCallWebRtcClient {
  constructor({
    mediaSessionId,
    mediaToken,
    myUserId,
    peerUserId,
    isCaller,
    forceRelay = false,
    onConnectionState,
    onLocalSpeaking,
    onRemoteSpeaking,
    onQualityChange,
    onReconnectTimeout,
  }) {
    this.mediaSessionId = mediaSessionId;
    this.mediaToken = mediaToken;
    this.myUserId = myUserId;
    this.peerUserId = peerUserId;
    this.isCaller = isCaller;
    this.forceRelay = Boolean(forceRelay || import.meta.env.VITE_FORCE_TURN_RELAY === 'true');
    this.onConnectionState = onConnectionState;
    this.onLocalSpeaking = onLocalSpeaking;
    this.onRemoteSpeaking = onRemoteSpeaking;
    this.onQualityChange = onQualityChange;
    this.onReconnectTimeout = onReconnectTimeout;

    this.channelName = `private_call_rtc:${mediaSessionId}`;
    this.pc = null;
    this.localStream = null;
    this.remoteAudio = null;
    this.localCtx = null;
    this.remoteCtx = null;
    this.vadTimer = null;
    this.statsTimer = null;
    this.reconnectTimer = null;
    this.graceTimer = null;
    this.reconnectAttempts = 0;
    this.pendingCandidates = [];
    this.muted = false;
    this.destroyed = false;

    this.unsubscribe = subscribeRealtimeChannel(this.channelName, 'rtc_signal', (msg) => {
      this._handleSignal(msg).catch(() => {});
    });

    this._onNetworkOnline = () => {
      if (!this.destroyed && this.pc && this.isCaller) {
        const st = this.pc.connectionState;
        if (st === 'disconnected' || st === 'failed') {
          this._attemptIceRestart();
        }
      }
    };

    this._onVisibilityChange = () => {
      if (this.destroyed || typeof document === 'undefined') return;
      if (document.visibilityState === 'visible') {
        // Verify mic track & remote audio element survived backgrounding; trigger recovery if needed
        if (this.remoteAudio && this.remoteAudio.paused && this.remoteAudio.srcObject) {
          this.remoteAudio.play().catch(() => {});
        }
        const trackEnded = this.localStream?.getAudioTracks?.().some((t) => t.readyState === 'ended');
        if (trackEnded && this.pc) {
          this._reacquireMicTrack().catch(() => {});
        }
        if (this.pc && (this.pc.connectionState === 'disconnected' || this.pc.connectionState === 'failed') && this.isCaller) {
          this._attemptIceRestart();
        }
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this._onNetworkOnline);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  async start(deviceId = undefined) {
    if (this.destroyed) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('MICROPHONE_UNSUPPORTED');
    }

    const audioConstraint = deviceId
      ? {
          deviceId: { exact: deviceId },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        }
      : {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        };

    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraint,
        video: false,
      });
    } catch (err) {
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        throw new Error('MICROPHONE_PERMISSION_DENIED');
      }
      throw new Error(err?.message || 'MICROPHONE_UNAVAILABLE');
    }

    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !this.muted;
    }

    await this._initPeer();
    this._startVad();
    this._startStatsMonitor();

    if (this.isCaller) {
      await this._sendOffer();
    }
  }

  async _reacquireMicTrack() {
    if (!navigator.mediaDevices?.getUserMedia || !this.pc || this.destroyed) return;
    const newStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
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

  async _initPeer() {
    if (this.pc) {
      this.pc.close();
    }
    const iceServers = await getHandoverIceServers();
    const pc = new RTCPeerConnection({
      iceServers,
      iceTransportPolicy: this.forceRelay ? 'relay' : 'all',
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

      if (st === 'connected') {
        this.reconnectAttempts = 0;
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        if (this.graceTimer) {
          clearTimeout(this.graceTimer);
          this.graceTimer = null;
        }
      } else if (st === 'disconnected' || st === 'failed') {
        this._scheduleReconnectFlow();
      }
    };
  }

  _scheduleReconnectFlow() {
    if (this.destroyed) return;
    if (!this.graceTimer) {
      this.graceTimer = setTimeout(() => {
        if (!this.destroyed && this.pc && this.pc.connectionState !== 'connected') {
          this.onReconnectTimeout?.();
        }
      }, RECONNECT_GRACE_MS);
    }
    if (this.isCaller) {
      this._attemptIceRestart();
    }
  }

  _attemptIceRestart() {
    if (this.destroyed || !this.pc || this.reconnectTimer) return;
    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) return;
    const delayMs = 1000 * Math.pow(1.6, this.reconnectAttempts);
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.destroyed && this.pc && this.pc.connectionState !== 'connected') {
        this._sendOffer({ iceRestart: true }).catch(() => {});
      }
    }, delayMs);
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
      while (this.pendingCandidates.length > 0) {
        const c = this.pendingCandidates.shift();
        await this.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      }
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
      while (this.pendingCandidates.length > 0) {
        const c = this.pendingCandidates.shift();
        await this.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      }
    } else if (msg.type === 'ice' && msg.candidate) {
      if (!this.pc.remoteDescription) {
        this.pendingCandidates.push(msg.candidate);
      } else {
        await this.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
      }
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
      audio: deviceId
        ? { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        : { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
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

  _startStatsMonitor() {
    if (this.statsTimer) return;
    this.statsTimer = setInterval(async () => {
      if (this.destroyed || !this.pc || this.pc.connectionState !== 'connected') return;
      try {
        const report = await this.pc.getStats();
        let rttMs = null;
        let packetsLost = 0;
        let packetsReceived = 0;
        let jitterMs = 0;

        report.forEach((stat) => {
          if (stat.type === 'candidate-pair' && stat.state === 'succeeded' && typeof stat.currentRoundTripTime === 'number') {
            rttMs = Math.round(stat.currentRoundTripTime * 1000);
          }
          if (stat.type === 'inbound-rtp' && stat.kind === 'audio') {
            packetsLost += stat.packetsLost || 0;
            packetsReceived += stat.packetsReceived || 0;
            if (typeof stat.jitter === 'number') {
              jitterMs = Math.round(stat.jitter * 1000);
            }
          }
        });

        const totalPkts = packetsLost + packetsReceived;
        const lossPct = totalPkts > 0 ? (packetsLost / totalPkts) * 100 : 0;

        let quality = 'excellent';
        if ((rttMs !== null && rttMs > 380) || lossPct > 6 || jitterMs > 60) {
          quality = 'poor';
        } else if ((rttMs !== null && rttMs > 220) || lossPct > 2.5 || jitterMs > 35) {
          quality = 'fair';
        } else if ((rttMs !== null && rttMs > 110) || lossPct > 0.8) {
          quality = 'good';
        }

        this.onQualityChange?.({ quality, rttMs, lossPct: Number(lossPct.toFixed(1)), jitterMs });
      } catch {
        // Ignore stats error
      }
    }, 2500);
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
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this._onNetworkOnline);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.graceTimer) {
      clearTimeout(this.graceTimer);
      this.graceTimer = null;
    }
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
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
