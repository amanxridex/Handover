import React, { useEffect, useRef, useState } from 'react';
import avatarDefault from '../assets/avatar-default.jpg';
import {
  acceptVoiceCall,
  CALL_TERMINAL_STATES,
  cancelVoiceCall,
  declineVoiceCall,
  formatCallStatusLabel,
  transitionVoiceCall,
  updateVoiceCallMediaState,
} from '../services/callEngine';
import { callNativeBridge } from '../utils/callNativeBridge';
import { PrivateCallWebRtcClient } from '../utils/privateCallWebRtc';
import { triggerLightHaptic } from '../utils/nativeBridge';
import {
  BluetoothAudioIcon,
  MicControlIcon,
  PhoneEndIcon,
  PhoneIcon,
  SpeakerAudioIcon,
} from './Icons';

function formatTimer(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export default function VoiceCallOverlay({
  call,
  myUserId,
  minimized,
  terminalStatusText = '',
  onToggleMinimize,
  onReturnToChat,
  onCallUpdated,
  onCallClosed,
}) {
  const isCaller = call.caller_id === myUserId;
  const peerId = isCaller ? call.receiver_id : call.caller_id;
  const peerName = isCaller ? call.receiver_name : call.caller_name;
  const peerUsername = isCaller ? call.receiver_username : call.caller_username;
  const peerAvatar = (isCaller ? call.receiver_avatar : call.caller_avatar) || avatarDefault;

  const isRingingPhase = call.state === 'INITIATED' || call.state === 'RINGING';
  const isIncomingRinging = !isCaller && isRingingPhase;
  const isMediaPhase =
    call.state === 'ACCEPTED' ||
    call.state === 'CONNECTING' ||
    call.state === 'ACTIVE' ||
    call.state === 'RECONNECTING';

  const [connStatus, setConnStatus] = useState(() =>
    formatCallStatusLabel(call.state, terminalStatusText)
  );
  const [connectedAtMs, setConnectedAtMs] = useState(
    call.connected_at ? new Date(call.connected_at).getTime() : null
  );
  const [elapsedSec, setElapsedSec] = useState(0);
  const [muted, setMuted] = useState(false);
  const [audioRoute, setAudioRoute] = useState('earpiece'); // earpiece | speaker | bluetooth
  const [qualityInfo, setQualityInfo] = useState(null);
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [remoteSpeaking, setRemoteSpeaking] = useState(false);
  const [inputDevices, setInputDevices] = useState([]);
  const [outputDevices, setOutputDevices] = useState([]);
  const [selectedInput, setSelectedInput] = useState('');
  const [selectedOutput, setSelectedOutput] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const rtcRef = useRef(null);
  const isNative = callNativeBridge.isSupported();

  // Keep status label synchronized with authoritative server state
  useEffect(() => {
    setConnStatus(formatCallStatusLabel(call.state, terminalStatusText));
    if (call.connected_at) {
      const ts = new Date(call.connected_at).getTime();
      if (!Number.isNaN(ts)) setConnectedAtMs((prev) => prev || ts);
    }
  }, [call.state, call.connected_at, terminalStatusText]);

  // Enumerate desktop/browser audio devices
  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices
      .enumerateDevices()
      .then((list) => {
        setInputDevices(list.filter((d) => d.kind === 'audioinput'));
        setOutputDevices(list.filter((d) => d.kind === 'audiooutput'));
      })
      .catch(() => {});
  }, [call.state]);

  // Listen for native audio route updates
  useEffect(() => {
    if (!isNative) return undefined;
    let handle = null;
    callNativeBridge
      .onAudioRouteChanged((ev) => {
        if (ev?.route) setAudioRoute(ev.route);
      })
      .then((h) => {
        handle = h;
      });
    return () => handle?.remove?.();
  }, [isNative]);

  // Initialize isolated WebRTC session once call is ACCEPTED / CONNECTING / ACTIVE
  useEffect(() => {
    if (!isMediaPhase || !call.media_session_id) return undefined;
    if (rtcRef.current) return undefined;

    transitionVoiceCall(call.id || call.call_id, 'connecting').catch(() => {});

    const rtc = new PrivateCallWebRtcClient({
      mediaSessionId: call.media_session_id,
      mediaToken: call.media_token,
      myUserId,
      peerUserId: peerId,
      isCaller,
      onConnectionState: (st) => {
        if (st === 'connected') {
          setConnStatus('Connected');
          setErrorMsg('');
          transitionVoiceCall(call.id || call.call_id, 'connected')
            .then((res) => {
              const ts = res?.call?.connected_at
                ? new Date(res.call.connected_at).getTime()
                : Date.now();
              setConnectedAtMs((prev) => prev || ts);
              if (res?.call) onCallUpdated?.(res.call);
            })
            .catch(() => {
              setConnectedAtMs((prev) => prev || Date.now());
            });
        } else if (st === 'disconnected') {
          setConnStatus('Reconnecting...');
          transitionVoiceCall(call.id || call.call_id, 'reconnecting').catch(() => {});
        } else if (st === 'failed') {
          setConnStatus('Reconnecting...');
          setErrorMsg('Network interrupted. Reconnecting...');
        }
      },
      onLocalSpeaking: (sp) => {
        setLocalSpeaking(sp);
        updateVoiceCallMediaState(call.id || call.call_id, rtc.muted, sp).catch(() => {});
      },
      onRemoteSpeaking: (sp) => {
        setRemoteSpeaking(sp);
      },
      onQualityChange: (q) => {
        setQualityInfo(q);
      },
      onReconnectTimeout: async () => {
        setConnStatus('Connection failed');
        setErrorMsg('Connection failed after network timeout.');
        await transitionVoiceCall(call.id || call.call_id, 'end', 'connection_failed').catch(() => {});
      },
    });

    rtcRef.current = rtc;
    rtc.start().catch(async (err) => {
      const denied =
        err?.message === 'MICROPHONE_PERMISSION_DENIED' ||
        err?.message === 'Permission denied' ||
        err?.name === 'NotAllowedError';
      setErrorMsg(
        denied
          ? 'Microphone permission denied. Allow mic access in Settings to place voice calls.'
          : 'Microphone unavailable. Ending call safely.'
      );
      setConnStatus('Connection failed');
      await transitionVoiceCall(
        call.id || call.call_id,
        'end',
        denied ? 'mic_permission_denied' : 'connection_failed'
      ).catch(() => {});
    });

    return () => {
      rtc.destroy();
      if (rtcRef.current === rtc) rtcRef.current = null;
    };
  }, [isMediaPhase, call.id, call.call_id, call.media_session_id, call.media_token, myUserId, peerId, isCaller]); // eslint-disable-line react-hooks/exhaustive-deps

  // Call duration timer (starts only after Connected)
  useEffect(() => {
    if (!connectedAtMs || CALL_TERMINAL_STATES.has(call.state)) {
      if (!connectedAtMs) setElapsedSec(0);
      return undefined;
    }
    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - connectedAtMs) / 1000)));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [connectedAtMs, call.state]);

  const handleToggleMute = () => {
    triggerLightHaptic();
    const next = !muted;
    setMuted(next);
    rtcRef.current?.setMuted(next);
    if (isNative) {
      callNativeBridge.setMuted(call.id || call.call_id, next).catch(() => {});
    }
    updateVoiceCallMediaState(call.id || call.call_id, next, false).catch(() => {});
  };

  const handleCycleAudioRoute = async () => {
    triggerLightHaptic();
    const order = ['earpiece', 'speaker', 'bluetooth'];
    const next = order[(order.indexOf(audioRoute) + 1) % order.length];
    setAudioRoute(next);
    if (isNative) {
      await callNativeBridge.setAudioRoute(next).catch(() => {});
    }
  };

  const handleAccept = async () => {
    if (busyAction) return;
    setBusyAction(true);
    triggerLightHaptic();
    try {
      if (isNative) {
        await callNativeBridge.requestCallPermissions();
      }
      const res = await acceptVoiceCall(call.id || call.call_id);
      if (res?.ok && res?.call) {
        onCallUpdated?.(res.call);
      } else {
        setErrorMsg(
          res?.error === 'HOST_TRANSFER_REQUIRED'
            ? 'Transfer audio room host role before accepting a private call.'
            : res?.error === 'CALL_EXPIRED'
              ? 'Call expired.'
              : 'Unable to accept call.'
        );
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleDecline = async () => {
    if (busyAction) return;
    setBusyAction(true);
    triggerLightHaptic();
    try {
      await declineVoiceCall(call.id || call.call_id, 'declined');
    } finally {
      setBusyAction(false);
      onCallClosed?.();
    }
  };

  const handleEndOrCancel = async () => {
    if (busyAction) return;
    setBusyAction(true);
    triggerLightHaptic();
    rtcRef.current?.destroy();
    rtcRef.current = null;
    try {
      if (isCaller && isRingingPhase) {
        await cancelVoiceCall(call.id || call.call_id);
      } else {
        await transitionVoiceCall(call.id || call.call_id, 'end', 'completed');
      }
    } catch {
      // Ignore if already ended by peer
    } finally {
      setBusyAction(false);
      onCallClosed?.();
    }
  };

  // Minimized Persistent Call Banner across the entire app
  if (minimized && !isIncomingRinging && !CALL_TERMINAL_STATES.has(call.state)) {
    const timerStr = connectedAtMs ? formatTimer(elapsedSec) : connStatus;
    return (
      <div className="pcall-mini-pill" role="region" aria-label={`Voice call with ${peerName}`}>
        <button
          type="button"
          className="pcall-mini-expand"
          onClick={() => {
            triggerLightHaptic();
            onToggleMinimize?.(false);
          }}
        >
          <span className={`pcall-mini-dot ${call.state === 'RECONNECTING' ? 'is-reconnecting' : ''}`} />
          <img src={peerAvatar} alt={peerName} className="pcall-mini-avatar" />
          <span className="pcall-mini-info">
            <strong>Voice call with {peerName} — {timerStr}</strong>
            <span>{muted ? 'Muted' : 'Tap to return to call'}</span>
          </span>
        </button>
        <button
          type="button"
          className={`pcall-mini-btn ${muted ? 'is-muted' : ''}`}
          onClick={handleToggleMute}
          aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
        >
          {muted ? 'Unmute' : 'Mute'}
        </button>
        <button
          type="button"
          className="pcall-mini-end"
          onClick={handleEndOrCancel}
          aria-label="End voice call"
        >
          End
        </button>
      </div>
    );
  }

  // Incoming Call Interface (in-app / web / unlocked)
  if (isIncomingRinging) {
    return (
      <div className="pcall-screen pcall-incoming-screen" role="dialog" aria-label={`Incoming voice call from ${peerName}`}>
        <div className="pcall-topbar">
          <span className="pcall-topbar-spacer" />
          <div className="pcall-private-badge">
            <span>Handover Voice Call</span>
          </div>
          <span className="pcall-topbar-spacer" />
        </div>

        <div className="pcall-stage">
          <div className="pcall-incoming-hero">
            <div className="pcall-avatar-pulse-wrap">
              <img src={peerAvatar} alt={peerName} className="pcall-hero-avatar" />
            </div>
            <h2 className="pcall-hero-name">{peerName}</h2>
            {peerUsername && <p className="pcall-hero-sub">@{peerUsername}</p>}
            <p className="pcall-incoming-sub">Incoming Handover Voice Call</p>
          </div>
          {errorMsg && <p className="pcall-error">{errorMsg}</p>}
        </div>

        <footer className="pcall-incoming-actions">
          <button
            type="button"
            className="pcall-action-circle is-decline"
            onClick={handleDecline}
            disabled={busyAction}
            aria-label="Decline call"
          >
            <PhoneEndIcon />
            <span>Decline</span>
          </button>

          <button
            type="button"
            className="pcall-action-circle is-accept"
            onClick={handleAccept}
            disabled={busyAction}
            aria-label="Accept call"
          >
            <PhoneIcon />
            <span>Accept</span>
          </button>
        </footer>
      </div>
    );
  }

  // Outgoing, Active, Reconnecting & Terminal Voice Call Screen
  const qualityLabel =
    qualityInfo?.quality === 'excellent'
      ? 'HD Audio · Excellent'
      : qualityInfo?.quality === 'good'
        ? 'Good connection'
        : qualityInfo?.quality === 'fair'
          ? 'Fair connection'
          : qualityInfo?.quality === 'poor'
            ? 'Weak network'
            : null;

  return (
    <div className="pcall-screen" role="dialog" aria-label={`Voice call with ${peerName}`}>
      <header className="pcall-topbar">
        <button
          type="button"
          className="pcall-min-btn"
          onClick={() => {
            triggerLightHaptic();
            onToggleMinimize?.(true);
            if (onReturnToChat && peerId) {
              onReturnToChat(peerId);
            }
          }}
          aria-label="Minimize call and return to chat"
        >
          Back to Chat
        </button>

        <div className="pcall-header-center">
          <div className="pcall-private-badge">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" strokeWidth="2.1" />
              <path d="M8 11V7C8 4.8 9.8 3 12 3C14.2 3 16 4.8 16 7V11" stroke="currentColor" strokeWidth="2.1" />
            </svg>
            <span>Private Voice Call</span>
          </div>
          <div className="pcall-status-line">
            {connStatus}
            {connectedAtMs ? ` · ${formatTimer(elapsedSec)}` : ''}
          </div>
        </div>

        <button
          type="button"
          className="pcall-min-btn"
          onClick={() => {
            triggerLightHaptic();
            onToggleMinimize?.(true);
          }}
          aria-label="Minimize call"
        >
          Minimize
        </button>
      </header>

      <div className="pcall-stage">
        <div className="pcall-incoming-hero">
          <div className={`pcall-user-ring ${remoteSpeaking ? 'is-speaking' : ''}`}>
            <img src={peerAvatar} alt={peerName} className="pcall-hero-avatar" />
          </div>
          <h2 className="pcall-hero-name">{peerName}</h2>
          {peerUsername && <p className="pcall-hero-sub">@{peerUsername}</p>}

          <div className="pcall-meta-chips">
            <span className="pcall-meta-chip">
              {muted ? 'Mic Muted' : localSpeaking ? 'Speaking' : 'Mic On'}
            </span>
            <span className="pcall-meta-chip">
              Output: {audioRoute === 'speaker' ? 'Speaker' : audioRoute === 'bluetooth' ? 'Bluetooth' : 'Earpiece'}
            </span>
            {qualityLabel && <span className="pcall-meta-chip">{qualityLabel}</span>}
          </div>
        </div>

        {errorMsg && <p className="pcall-error">{errorMsg}</p>}

        {!isNative && (inputDevices.length > 0 || outputDevices.length > 0) && (
          <div className="pcall-devices-box">
            {inputDevices.length > 0 && (
              <label className="pcall-device-row">
                <span>Microphone</span>
                <select
                  className="pcall-device-select"
                  value={selectedInput}
                  onChange={(e) => {
                    setSelectedInput(e.target.value);
                    rtcRef.current?.switchInputDevice(e.target.value).catch(() => {});
                  }}
                >
                  <option value="">Default Microphone</option>
                  {inputDevices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Microphone ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {outputDevices.length > 0 && (
              <label className="pcall-device-row">
                <span>Audio Output</span>
                <select
                  className="pcall-device-select"
                  value={selectedOutput}
                  onChange={(e) => {
                    setSelectedOutput(e.target.value);
                    rtcRef.current?.setOutputDevice(e.target.value).catch(() => {});
                  }}
                >
                  <option value="">Default Output</option>
                  {outputDevices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Speaker ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
      </div>

      <footer className="pcall-controls-grid">
        <button
          type="button"
          className={`pcall-circle-ctrl ${muted ? 'is-active' : ''}`}
          onClick={handleToggleMute}
          aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
        >
          <MicControlIcon muted={muted} />
          <span>{muted ? 'Unmute' : 'Mute'}</span>
        </button>

        <button
          type="button"
          className={`pcall-circle-ctrl ${audioRoute !== 'earpiece' ? 'is-active' : ''}`}
          onClick={handleCycleAudioRoute}
          aria-label="Switch audio output"
        >
          {audioRoute === 'bluetooth' ? <BluetoothAudioIcon /> : <SpeakerAudioIcon active={audioRoute === 'speaker'} />}
          <span>{audioRoute === 'speaker' ? 'Speaker' : audioRoute === 'bluetooth' ? 'Bluetooth' : 'Earpiece'}</span>
        </button>

        <button
          type="button"
          className="pcall-circle-ctrl is-end"
          disabled={busyAction}
          onClick={handleEndOrCancel}
          aria-label="End call"
        >
          <PhoneEndIcon />
          <span>{isCaller && isRingingPhase ? 'Cancel' : 'End Call'}</span>
        </button>
      </footer>
    </div>
  );
}
