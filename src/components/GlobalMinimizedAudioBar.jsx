import React, { useEffect, useState } from 'react';
import avatarDefault from '../assets/avatar-default.jpg';
import {
  persistentAudioSessionManager,
  SESSION_STATES,
  SESSION_TYPES,
  usePersistentAudioSession,
} from '../services/persistentAudioSessionManager';
import { triggerLightHaptic } from '../utils/nativeBridge';

function formatTimer(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

const STAGE_ROLES = new Set(['host', 'admin', 'speaker']);

export default function GlobalMinimizedAudioBar({ onOpenRoom, onOpenCall }) {
  const session = usePersistentAudioSession();
  const [elapsedSec, setElapsedSec] = useState(0);

  const isVisible =
    session.sessionType !== SESSION_TYPES.NONE &&
    session.connectionState !== SESSION_STATES.ENDED &&
    session.minimized;

  useEffect(() => {
    if (!isVisible || !session.startedAtMs) {
      setElapsedSec(0);
      return undefined;
    }
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - session.startedAtMs) / 1000)));
    };
    update();
    const t = setInterval(update, 1000);
    return () => clearInterval(t);
  }, [isVisible, session.startedAtMs]);

  if (!isVisible) return null;

  const isCall = session.sessionType === SESSION_TYPES.PRIVATE_VOICE_CALL;
  const isReconnecting = session.connectionState === SESSION_STATES.RECONNECTING;

  if (isCall) {
    const durationText = session.startedAtMs
      ? formatTimer(elapsedSec)
      : isReconnecting
        ? 'Reconnecting...'
        : 'Connecting...';
    return (
      <div
        className="global-audio-bar is-call"
        role="region"
        aria-label={`Voice call with ${session.peerName}`}
      >
        <button
          type="button"
          className="global-audio-bar-main"
          onClick={() => {
            triggerLightHaptic();
            persistentAudioSessionManager.setMinimized(false);
            onOpenCall?.(session.callData);
          }}
        >
          <span className={`global-audio-dot ${isReconnecting ? 'is-warn' : ''}`} />
          <img
            src={session.peerAvatar || avatarDefault}
            alt={session.peerName}
            className="global-audio-avatar"
          />
          <div className="global-audio-meta">
            <strong>Voice call with {session.peerName} — {durationText}</strong>
            <span>{session.micMuted ? 'Mic muted · Tap to open' : 'Mic active · Tap to open'}</span>
          </div>
        </button>

        <button
          type="button"
          className={`global-audio-btn ${session.micMuted ? 'is-muted' : ''}`}
          onClick={() => {
            triggerLightHaptic();
            persistentAudioSessionManager.toggleMic();
          }}
          aria-label={session.micMuted ? 'Unmute microphone' : 'Mute microphone'}
        >
          {session.micMuted ? 'Unmute' : 'Mute'}
        </button>

        <button
          type="button"
          className="global-audio-btn is-danger"
          onClick={() => {
            triggerLightHaptic();
            persistentAudioSessionManager.endPrivateCallSession('completed');
          }}
          aria-label="End voice call"
        >
          End
        </button>
      </div>
    );
  }

  // Audio Room Minimized Bar
  const canSpeak = STAGE_ROLES.has(session.myRole);
  const micLabel = canSpeak
    ? session.micMuted
      ? 'Mic muted'
      : 'Mic live'
    : session.playbackMuted
      ? 'Audio muted'
      : 'Listening';

  return (
    <div
      className="global-audio-bar is-room"
      role="region"
      aria-label={`Active audio room ${session.roomName}`}
    >
      <button
        type="button"
        className="global-audio-bar-main"
        onClick={() => {
          triggerLightHaptic();
          persistentAudioSessionManager.setMinimized(false);
          onOpenRoom?.(session.roomId);
        }}
      >
        <span className={`global-audio-dot ${isReconnecting ? 'is-warn' : ''}`} />
        <span className="global-audio-room-badge" aria-hidden="true">
          LIVE
        </span>
        <div className="global-audio-meta">
          <strong>{session.roomName || 'Audio Room'}</strong>
          <span>
            {isReconnecting ? 'Reconnecting...' : `${session.participantCount} in room · ${micLabel}`}
          </span>
        </div>
      </button>

      {canSpeak ? (
        <button
          type="button"
          className={`global-audio-btn ${session.micMuted ? 'is-muted' : ''}`}
          onClick={() => {
            triggerLightHaptic();
            persistentAudioSessionManager.toggleMic();
          }}
          aria-label={session.micMuted ? 'Unmute microphone' : 'Mute microphone'}
        >
          {session.micMuted ? 'Unmute' : 'Mute'}
        </button>
      ) : (
        <button
          type="button"
          className={`global-audio-btn ${session.playbackMuted ? 'is-muted' : ''}`}
          onClick={() => {
            triggerLightHaptic();
            persistentAudioSessionManager.togglePlaybackMuted();
          }}
          aria-label={session.playbackMuted ? 'Unmute room audio' : 'Mute room audio'}
        >
          {session.playbackMuted ? 'Unmute Audio' : 'Mute Audio'}
        </button>
      )}

      <button
        type="button"
        className="global-audio-btn is-danger"
        onClick={() => {
          triggerLightHaptic();
          persistentAudioSessionManager.requestLeaveRoom();
        }}
        aria-label="Leave room"
      >
        Leave
      </button>
    </div>
  );
}
