import React, { useEffect, useState } from 'react';
import avatarDefault from '../assets/avatar-default.jpg';
import {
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
  onAnswer,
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

  const handleToggleSpeaker = async () => {
    triggerLightHaptic();
    const next = await persistentAudioSessionManager.toggleSpeakerRoute();
    if (isNative) {
      callNativeBridge.setAudioRoute(next).catch(() => {});
    }
  };

  const handleCycleBluetooth = async () => {
    triggerLightHaptic();
    const next = audioRoute === 'bluetooth' ? 'earpiece' : 'bluetooth';
    await persistentAudioSessionManager.setAudioRoute(next);
    if (isNative) {
      callNativeBridge.setAudioRoute(next).catch(() => {});
    }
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
      const res = await onAnswer(callId);
      if (!res?.ok) {
        const msgMap = {
          HOST_TRANSFER_REQUIRED: 'Leave or transfer your hosted audio room before accepting this call.',
          CALL_EXPIRED: 'Call expired before pickup.',
          CALL_ALREADY_RESOLVED: 'Call has already ended.',
          USER_BUSY: 'Finish your other active call first.',
          INVALID_CALL_ID: 'Call session is still initializing. Try again.',
          UNAUTHORIZED: 'Session expired. Please sign in again.',
          MICROPHONE_DISABLED_IN_SETTINGS: 'Microphone is turned off in Settings -> App Permissions.',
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

  // Incoming Call Interface (WhatsApp style)
  if (isIncomingRinging) {
    return (
      <div className="pcall-screen pcall-wa-screen pcall-incoming-screen" role="dialog" aria-label={`Incoming voice call from ${peerName}`}>
        <div className="pcall-wa-topbar">
          <span className="pcall-wa-e2ee">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" strokeWidth="2.1" />
              <path d="M8 11V7C8 4.8 9.8 3 12 3C14.2 3 16 4.8 16 7V11" stroke="currentColor" strokeWidth="2.1" />
            </svg>
            <span>End-to-end encrypted</span>
          </span>
        </div>

        <div className="pcall-wa-header-identity">
          <h2 className="pcall-wa-name">{peerName}</h2>
          <p className="pcall-wa-status">
            {peerUsername ? `@${peerUsername} · ` : ''}Incoming voice call
          </p>
        </div>

        <div className="pcall-stage">
          <div className="pcall-wa-avatar-wrap is-ringing">
            <img src={peerAvatar} alt={peerName} className="pcall-wa-avatar" />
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
            className="pcall-action-circle is-accept pcall-wa-accept"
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

  // Outgoing, Active, Reconnecting & Terminal Voice Call Screen (WhatsApp style)
  const isSpeakerOn = audioRoute === 'speaker';
  const isBluetoothOn = audioRoute === 'bluetooth';

  return (
    <div className="pcall-screen pcall-wa-screen" role="dialog" aria-label={`Voice call with ${peerName}`}>
      <header className="pcall-wa-topbar">
        <button
          type="button"
          disabled={call.id === 'pending-call'}
          className="pcall-wa-icon-btn"
          onClick={() => {
            triggerLightHaptic();
            persistentAudioSessionManager.setMinimized(true);
            onToggleMinimize?.(true);
            if (onReturnToChat && peerId) {
              onReturnToChat(peerId);
            }
          }}
          aria-label="Minimize call and return to chat"
          title="Back to Chat"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <path d="M6 9L12 15L18 9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        <span className="pcall-wa-e2ee">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" strokeWidth="2.1" />
            <path d="M8 11V7C8 4.8 9.8 3 12 3C14.2 3 16 4.8 16 7V11" stroke="currentColor" strokeWidth="2.1" />
          </svg>
          <span>End-to-end encrypted</span>
        </span>

        <button
          type="button"
          disabled={call.id === 'pending-call'}
          className="pcall-wa-icon-btn"
          onClick={() => {
            triggerLightHaptic();
            persistentAudioSessionManager.setMinimized(true);
            onToggleMinimize?.(true);
          }}
          aria-label="Minimize call"
          title="Minimize"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path d="M4 14H10V20M20 10H14V4M14 10L21 3M10 14L3 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </header>

      <div className="pcall-wa-header-identity">
        <h2 className="pcall-wa-name">{peerName}</h2>
        <div className="pcall-wa-status">
          {startedAtMs ? formatTimer(elapsedSec) : connStatus}
        </div>
      </div>

      <div className="pcall-stage">
        <div className={`pcall-wa-avatar-wrap ${remoteSpeaking ? 'is-speaking' : isRingingPhase ? 'is-ringing' : ''}`}>
          <img src={peerAvatar} alt={peerName} className="pcall-wa-avatar" />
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

      <footer className="pcall-wa-dock-wrap">
        <div className="pcall-wa-dock">
          <button
            type="button"
            className={`pcall-wa-ctrl ${isSpeakerOn ? 'is-wa-active' : ''}`}
            onClick={handleToggleSpeaker}
            aria-label={isSpeakerOn ? 'Turn off speaker' : 'Turn on speaker'}
            title={isSpeakerOn ? 'Speaker On' : 'Speaker Off'}
          >
            <SpeakerAudioIcon active={isSpeakerOn} />
            <span>Speaker</span>
          </button>

          <button
            type="button"
            className={`pcall-wa-ctrl ${isBluetoothOn ? 'is-wa-active' : ''}`}
            onClick={handleCycleBluetooth}
            aria-label="Bluetooth audio"
            title="Bluetooth Audio"
          >
            <BluetoothAudioIcon />
            <span>Bluetooth</span>
          </button>

          <button
            type="button"
            className={`pcall-wa-ctrl ${muted ? 'is-wa-active' : ''}`}
            onClick={handleToggleMute}
            aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
            title={muted ? 'Unmute' : 'Mute'}
          >
            <MicControlIcon muted={muted} />
            <span>{muted ? 'Unmute' : 'Mute'}</span>
          </button>

          <button
            type="button"
            className="pcall-wa-ctrl is-wa-end"
            disabled={busyAction}
            onClick={handleEndOrCancel}
            aria-label="End call"
            title={isCaller && isRingingPhase ? 'Cancel' : 'End Call'}
          >
            <PhoneEndIcon />
            <span>{isCaller && isRingingPhase ? 'Cancel' : 'End'}</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
