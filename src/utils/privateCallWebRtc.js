import { broadcastRealtimeEvent, subscribeRealtimeChannel } from '../services/realtimeService';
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
    this.offerRetryTimer = null;
    this.readyBeaconTimer = null;
    this.reconnectAttempts = 0;
    this.pendingCandidates = [];
    this.localIceCandidates = [];
    this.hasAnswer = false;
    this.hasOffer = false;
    this._lastOfferSdp = '';
    // Offers and ICE can arrive while getUserMedia is waiting on permission.
    // Keep a single peer with the local track attached before negotiating.
    this._signalChain = new Promise(resolve => { this._peerReady = resolve; });
    this._reportedState = '';
    this.muted = false;
    this.destroyed = false;

    this.unsubscribe = subscribeRealtimeChannel(this.channelName, 'rtc_signal', (msg) => {
      this._signalChain = this._signalChain
        .then(() => this._handleSignal(msg))
        .catch(() => {});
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
        if (this.remoteAudio && this.remoteAudio.paused && this.remoteAudio.srcObject) {
          this.remoteAudio.play().catch(() => {});
        }
        const trackEnded = this.localStream?.getAudioTracks?.().some((t) => t.readyState === 'ended');
        if (trackEnded && this.pc) {
          this.switchInputDevice().catch(() => {});
        }
        if (
          this.pc &&
          (this.pc.connectionState === 'disconnected' ||
            this.pc.connectionState === 'failed' ||
            this.pc.iceConnectionState === 'disconnected' ||
            this.pc.iceConnectionState === 'failed') &&
          this.isCaller
        ) {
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

  _emitConnState(next) {
    if (this.destroyed || !next || this._reportedState === next) return;
    this._reportedState = next;
    this.onConnectionState?.(next);
  }

  async start(deviceId = undefined) {
    if (this.destroyed) return;
    if (!isMicAllowedInSettings()) {
      throw new Error('MICROPHONE_DISABLED_IN_SETTINGS');
    }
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

    // Fetch ICE servers in parallel with microphone acquisition to cut call connect latency
    const icePromise = getHandoverIceServers().catch(() => undefined);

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

    if (this.destroyed) {
      for (const track of this.localStream.getTracks()) track.stop();
      this.localStream = null;
      return;
    }

    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !this.muted;
    }

    const iceServers = await icePromise;
    await this._initPeer(iceServers);
    if (this.destroyed) return;

    this._peerReady();
    this._startVad();
    this._startStatsMonitor();

    if (this.isCaller) {
      await this._sendOffer();
      if (!this.destroyed) this._startOfferRetryLoop();
    } else {
      this._sendReadySignal();
      this._startReadyBeaconLoop();
    }
  }

  _sendReadySignal() {
    if (this.destroyed || this.isCaller || this.hasOffer) return;
    broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
      from: this.myUserId,
      to: this.peerUserId,
      mediaSessionId: this.mediaSessionId,
      type: 'rtc_ready',
    }).catch(() => {});
  }

  _startReadyBeaconLoop() {
    if (this.readyBeaconTimer || this.isCaller || this.hasOffer) return;
    let attempts = 0;
    this.readyBeaconTimer = setInterval(() => {
      attempts += 1;
      if (this.destroyed || this.hasOffer || attempts > 16) {
        clearInterval(this.readyBeaconTimer);
        this.readyBeaconTimer = null;
        return;
      }
      this._sendReadySignal();
    }, 1000);
  }

  _startOfferRetryLoop() {
    if (this.offerRetryTimer || !this.isCaller || this.hasAnswer) return;
    let attempts = 0;
    this.offerRetryTimer = setInterval(() => {
      attempts += 1;
      if (this.destroyed || this.hasAnswer || attempts > 14) {
        clearInterval(this.offerRetryTimer);
        this.offerRetryTimer = null;
        return;
      }
      this._rebroadcastCurrentOfferAndIce().catch(() => {});
    }, 1400);
  }

  async _rebroadcastCurrentOfferAndIce() {
    if (this.destroyed || !this.pc?.localDescription || this.hasAnswer) return;
    await broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
      from: this.myUserId,
      to: this.peerUserId,
      mediaSessionId: this.mediaSessionId,
      type: 'offer',
      sdp: this.pc.localDescription,
    });
    for (const candidate of this.localIceCandidates.slice(0, 12)) {
      broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
        from: this.myUserId,
        to: this.peerUserId,
        mediaSessionId: this.mediaSessionId,
        type: 'ice',
        candidate,
      }).catch(() => {});
    }
  }

  async _initPeer(prefetchedIceServers = undefined) {
    if (this.pc) {
      try {
        this.pc.close();
      } catch {}
    }
    const iceServers = prefetchedIceServers || (await getHandoverIceServers());
    if (this.destroyed) return;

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
        if (this.localIceCandidates.length < 30) {
          this.localIceCandidates.push(e.candidate);
        }
        broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
          from: this.myUserId,
          to: this.peerUserId,
          mediaSessionId: this.mediaSessionId,
          type: 'ice',
          candidate: e.candidate,
        }).catch(() => {});
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams?.[0] || new MediaStream([e.track]);
      if (!this.remoteAudio) {
        const el = document.createElement('audio');
        el.autoplay = true;
        el.playsInline = true;
        el.style.display = 'none';
        if (typeof document !== 'undefined' && document.body) {
          document.body.appendChild(el);
        }
        this.remoteAudio = el;
      }
      this.remoteAudio.srcObject = stream;
      this.remoteAudio.play().catch(() => {});
      this._startRemoteVad(stream);
    };

    const handleStateTransition = (rawState) => {
      if (this.destroyed) return;
      if (rawState === 'connected' || rawState === 'completed') {
        this.reconnectAttempts = 0;
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        if (this.graceTimer) {
          clearTimeout(this.graceTimer);
          this.graceTimer = null;
        }
        if (this.remoteAudio && this.remoteAudio.paused && this.remoteAudio.srcObject) {
          this.remoteAudio.play().catch(() => {});
        }
        this._emitConnState('connected');
      } else if (rawState === 'disconnected' || rawState === 'failed') {
        this._emitConnState(rawState);
        this._scheduleReconnectFlow();
      }
    };

    pc.onconnectionstatechange = () => {
      handleStateTransition(pc.connectionState);
    };

    pc.oniceconnectionstatechange = () => {
      const ice = pc.iceConnectionState;
      if (ice === 'connected' || ice === 'completed') {
        handleStateTransition('connected');
      } else if (ice === 'failed') {
        handleStateTransition('failed');
      }
    };
  }

  _scheduleReconnectFlow() {
    if (this.destroyed) return;
    if (!this.graceTimer) {
      this.graceTimer = setTimeout(() => {
        if (
          !this.destroyed &&
          this.pc &&
          this.pc.connectionState !== 'connected' &&
          this.pc.iceConnectionState !== 'connected' &&
          this.pc.iceConnectionState !== 'completed'
        ) {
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
        this.hasAnswer = false;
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

    if (msg.type === 'rtc_ready') {
      if (this.isCaller && !this.hasAnswer && this.pc?.localDescription) {
        await this._rebroadcastCurrentOfferAndIce();
      }
      return;
    }

    if (this.destroyed || !this.pc) return;

    if (msg.type === 'offer') {
      this.hasOffer = true;
      if (this.readyBeaconTimer) {
        clearInterval(this.readyBeaconTimer);
        this.readyBeaconTimer = null;
      }

      const incomingSdp = msg.sdp?.sdp || '';
      if (incomingSdp && incomingSdp === this._lastOfferSdp && this.pc.localDescription) {
        // Re-transmit existing answer without resetting PeerConnection
        await broadcastRealtimeEvent(this.channelName, 'rtc_signal', {
          from: this.myUserId,
          to: this.peerUserId,
          mediaSessionId: this.mediaSessionId,
          type: 'answer',
          sdp: this.pc.localDescription,
        });
        return;
      }

      this._lastOfferSdp = incomingSdp;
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
      if (this.hasAnswer && this.pc.signalingState === 'stable') return;
      this.hasAnswer = true;
      if (this.offerRetryTimer) {
        clearInterval(this.offerRetryTimer);
        this.offerRetryTimer = null;
      }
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
    try {
      const newTrack = newStream.getAudioTracks()[0];
      const sender = this.pc?.getSenders().find((s) => s.track?.kind === 'audio');
      if (this.destroyed || !sender || !newTrack) return;
      newTrack.enabled = !this.muted;
      await sender.replaceTrack(newTrack);
      if (this.destroyed) return;
      this.localStream?.getTracks().forEach(track => track.stop());
      this.localStream = newStream;
    } finally {
      if (this.localStream !== newStream) newStream.getTracks().forEach(track => track.stop());
    }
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
    this._peerReady();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this._onNetworkOnline);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
    if (this.offerRetryTimer) {
      clearInterval(this.offerRetryTimer);
      this.offerRetryTimer = null;
    }
    if (this.readyBeaconTimer) {
      clearInterval(this.readyBeaconTimer);
      this.readyBeaconTimer = null;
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
      try {
        this.remoteAudio.pause();
        this.remoteAudio.srcObject = null;
        this.remoteAudio.parentNode?.removeChild(this.remoteAudio);
      } catch {}
      this.remoteAudio = null;
    }
    if (this.pc) {
      try {
        this.pc.close();
      } catch {}
      this.pc = null;
    }
    this.unsubscribe?.();
  }
}
