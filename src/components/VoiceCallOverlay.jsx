import React, { useEffect, useState } from 'react';
import avatarDefault from '../assets/avatar-default.jpg';
import {
  acceptVoiceCall,
  CALL_TERMINAL_STATES,
  cancelVoiceCall,
  declineVoiceCall,
  formatCallStatusLabel,
} from '../services/callEngine';
import { stopAllCallSounds, unlockAudio } from '../services/soundService';
import {
  persistentAudioSessionManager,
  SESSION_STATES,
  SESSION_TYPES,
  usePersistentAudioSession,
} from '../services/persistentAudioSessionManager';
import { callNativeBridge } from '../utils/callNativeBridge';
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
  const persistent = usePersistentAudioSession();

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

  const isOwnedByManager =
    persistent.sessionType === SESSION_TYPES.PRIVATE_VOICE_CALL &&
    persistent.callId === (call.id || call.call_id);

  const startedAtMs =
    (isOwnedByManager && persistent.startedAtMs) ||
    (call.connected_at ? new Date(call.connected_at).getTime() : null);
  const muted = isOwnedByManager ? persistent.micMuted : false;
  const audioRoute = isOwnedByManager ? persistent.speakerState : 'earpiece';
  const localSpeaking = isOwnedByManager ? persistent.localSpeaking : false;
  const remoteSpeaking = isOwnedByManager ? persistent.remoteSpeaking : false;
  const qualityInfo = isOwnedByManager ? persistent.qualityInfo : null;

  const [elapsedSec, setElapsedSec] = useState(0);
  const [inputDevices, setInputDevices] = useState([]);
  const [outputDevices, setOutputDevices] = useState([]);
  const [selectedInput, setSelectedInput] = useState('');
  const [selectedOutput, setSelectedOutput] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const isNative = callNativeBridge.isSupported();

  // Hand off media ownership to PersistentAudioSessionManager (idempotent across remounts)
  useEffect(() => {
    if (!myUserId) return;
    if (isMediaPhase) {
      persistentAudioSessionManager.attachVoiceCallSession({ call, userId: myUserId });
    }
  }, [isMediaPhase, call, myUserId]);

  useEffect(() => {
    if (isOwnedByManager && persistent.errorMsg) {
      setErrorMsg(persistent.errorMsg);
    }
  }, [isOwnedByManager, persistent.errorMsg]);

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

  // Live duration timer driven by authoritative startedAtMs (never resets on remount)
  useEffect(() => {
    if (!startedAtMs || CALL_TERMINAL_STATES.has(call.state)) {
      if (!startedAtMs) setElapsedSec(0);
      return undefined;
    }
    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [startedAtMs, call.state]);

  // When minimized (and not incoming ring or terminal), GlobalMinimizedAudioBar renders the persistent bar
  if (minimized && !isIncomingRinging && !CALL_TERMINAL_STATES.has(call.state)) {
    return null;
  }

  const connStatus =
    terminalStatusText ||
    (isOwnedByManager && persistent.connectionState === SESSION_STATES.RECONNECTING
      ? 'Reconnecting...'
      : isOwnedByManager && persistent.connectionState === SESSION_STATES.ACTIVE
        ? 'Connected'
        : formatCallStatusLabel(call.state, terminalStatusText));

  const handleToggleMute = () => {
    triggerLightHaptic();
    persistentAudioSessionManager.toggleMic();
  };

  const handleCycleAudioRoute = () => {
    triggerLightHaptic();
    persistentAudioSessionManager.cycleAudioRoute();
  };

  const handleAccept = async () => {
    if (busyAction) return;
    setBusyAction(true);
    setErrorMsg('');
    triggerLightHaptic();
    unlockAudio();
    const callId = call.id || call.call_id;
    try {
      // Request audio/call permissions without blocking call acceptance on a permission prompt
      if (isNative) {
        callNativeBridge
          .getPermissionsStatus()
          .then((st) => {
            if (!st?.recordAudio) {
              return callNativeBridge.requestCallPermissions();
            }
            return null;
          })
          .catch(() => {});
      }
      const res = await acceptVoiceCall(callId, peerName);
      if (res?.ok && res?.call) {
        onCallUpdated?.(res.call);
      } else if (res?.call && CALL_TERMINAL_STATES.has(res.call.state)) {
        onCallUpdated?.(res.call);
      } else {
        const msgMap = {
          HOST_TRANSFER_REQUIRED: 'Leave or transfer your hosted audio room before accepting this call.',
          CALL_EXPIRED: 'Call expired before pickup.',
          CALL_ALREADY_RESOLVED: 'Call has already ended.',
          USER_BUSY: 'Finish your other active call first.',
          INVALID_CALL_ID: 'Call session is still initializing. Try again.',
          UNAUTHORIZED: 'Session expired. Please sign in again.',
        };
        setErrorMsg(msgMap[res?.error] || (res?.error ? `Unable to accept call (${res.error}).` : 'Unable to accept call.'));
      }
    } catch {
      setErrorMsg('Connection error while accepting call.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleDecline = () => {
    if (busyAction) return;
    setBusyAction(true);
    triggerLightHaptic();
    stopAllCallSounds();
    const callId = call.id || call.call_id;
    onCallClosed?.();
    if (callId && callId !== 'pending-call') {
      declineVoiceCall(callId, 'declined').catch(() => {});
    }
  };

  const handleEndOrCancel = () => {
    if (busyAction) return;
    setBusyAction(true);
    triggerLightHaptic();
    stopAllCallSounds();
    const callId = call.id || call.call_id;
    onCallClosed?.();
    if (callId && callId !== 'pending-call') {
      if (isCaller && isRingingPhase) {
        cancelVoiceCall(callId).catch(() => {});
      } else {
        persistentAudioSessionManager.endPrivateCallSession('completed', callId).catch(() => {});
      }
    }
  };

  // Incoming Call Interface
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
            persistentAudioSessionManager.setMinimized(true);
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
            {startedAtMs ? ` · ${formatTimer(elapsedSec)}` : ''}
          </div>
        </div>

        <button
          type="button"
          className="pcall-min-btn"
          onClick={() => {
            triggerLightHaptic();
            persistentAudioSessionManager.setMinimized(true);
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
                    persistentAudioSessionManager.switchInputDevice(e.target.value).catch(() => {});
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
                    persistentAudioSessionManager.setOutputDevice(e.target.value).catch(() => {});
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
