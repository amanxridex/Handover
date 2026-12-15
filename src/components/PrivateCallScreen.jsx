import React, { useEffect, useRef, useState } from 'react';
import {
  endPrivateCall,
  markPrivateCallConnected,
  subscribePrivateCallSessionEvents,
  updatePrivateCallMediaState,
} from '../services/privateCallsService';
import { PrivateCallWebRtcClient } from '../utils/privateCallWebRtc';
import { triggerLightHaptic } from '../utils/nativeBridge';
import avatarDefault from '../assets/avatar-default.jpg';

function formatTimer(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export default function PrivateCallScreen({
  session,
  myUserId,
  minimized,
  onToggleMinimize,
  onCallEnded,
}) {
  const isCaller = session.caller_id === myUserId;
  const peerId = isCaller ? session.receiver_id : session.caller_id;
  const myName = isCaller ? session.caller_name : session.receiver_name;
  const myAvatar = (isCaller ? session.caller_avatar : session.receiver_avatar) || avatarDefault;
  const peerName = isCaller ? session.receiver_name : session.caller_name;
  const peerUsername = isCaller ? session.receiver_username : session.caller_username;
  const peerAvatar = (isCaller ? session.receiver_avatar : session.caller_avatar) || avatarDefault;

  const [connStatus, setConnStatus] = useState(
    session.status === 'active' ? 'Connected' : 'Connecting...'
  );
  const [connectedAtMs, setConnectedAtMs] = useState(
    session.connected_at ? new Date(session.connected_at).getTime() : null
  );
  const [elapsedSec, setElapsedSec] = useState(0);
  const [muted, setMuted] = useState(false);
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [remoteSpeaking, setRemoteSpeaking] = useState(false);
  const [peerMuted, setPeerMuted] = useState(
    isCaller ? Boolean(session.receiver_muted) : Boolean(session.caller_muted)
  );
  const [inputDevices, setInputDevices] = useState([]);
  const [outputDevices, setOutputDevices] = useState([]);
  const [selectedInput, setSelectedInput] = useState('');
  const [selectedOutput, setSelectedOutput] = useState('');
  const [ending, setEnding] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const rtcRef = useRef(null);

  // Enumerate audio input/output devices
  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices
      .enumerateDevices()
      .then((list) => {
        setInputDevices(list.filter((d) => d.kind === 'audioinput'));
        setOutputDevices(list.filter((d) => d.kind === 'audiooutput'));
      })
      .catch(() => {});
  }, []);

  // Initialize isolated 1:1 WebRTC session
  useEffect(() => {
    const rtc = new PrivateCallWebRtcClient({
      mediaSessionId: session.media_session_id,
      mediaToken: session.media_token,
      myUserId,
      peerUserId: peerId,
      isCaller,
      onConnectionState: (st) => {
        if (st === 'connected') {
          setConnStatus('Connected');
          markPrivateCallConnected(session.id)
            .then((res) => {
              const ts = res?.connected_at ? new Date(res.connected_at).getTime() : Date.now();
              setConnectedAtMs((prev) => prev || ts);
            })
            .catch(() => {
              setConnectedAtMs((prev) => prev || Date.now());
            });
        } else if (st === 'disconnected' || st === 'connecting') {
          setConnStatus('Reconnecting...');
        } else if (st === 'failed') {
          setConnStatus('Disconnected');
          setErrorMsg('Connection interrupted. Retrying...');
        }
      },
      onLocalSpeaking: (sp) => {
        setLocalSpeaking(sp);
        updatePrivateCallMediaState(session.id, rtc.muted, sp).catch(() => {});
      },
      onRemoteSpeaking: (sp) => {
        setRemoteSpeaking(sp);
      },
    });
    rtcRef.current = rtc;

    rtc.start().catch((err) => {
      setErrorMsg(
        err?.message === 'Permission denied' || err?.name === 'NotAllowedError'
          ? 'Microphone permission denied. Please allow mic access.'
          : 'Unable to start microphone audio.'
      );
    });

    const unsub = subscribePrivateCallSessionEvents(session.id, (ev) => {
      if (ev?.type === 'ended') {
        rtc.destroy();
        onCallEnded?.(session.origin_room_id);
      } else if (ev?.type === 'connected') {
        setConnStatus('Connected');
        setConnectedAtMs((prev) => prev || Date.now());
      }
    });

    return () => {
      unsub();
      rtc.destroy();
      if (rtcRef.current === rtc) rtcRef.current = null;
    };
  }, [session.id, session.media_session_id, session.media_token, myUserId, peerId, isCaller]); // eslint-disable-line react-hooks/exhaustive-deps

  // Call duration timer (only runs after audio connection is established)
  useEffect(() => {
    if (!connectedAtMs) {
      setElapsedSec(0);
      return undefined;
    }
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - connectedAtMs) / 1000)));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [connectedAtMs]);

  const handleToggleMute = () => {
    triggerLightHaptic();
    const next = !muted;
    setMuted(next);
    rtcRef.current?.setMuted(next);
    updatePrivateCallMediaState(session.id, next, false).catch(() => {});
  };

  const handleEndCall = async () => {
    if (ending) return;
    setEnding(true);
    triggerLightHaptic();
    rtcRef.current?.destroy();
    rtcRef.current = null;
    try {
      await endPrivateCall(session.id, 'completed');
    } catch {
      // Ignore if already ended by peer
    } finally {
      onCallEnded?.(session.origin_room_id);
    }
  };

  if (minimized) {
    return (
      <div className="pcall-mini-pill" role="region" aria-label="Active Private Call">
        <button
          type="button"
          className="pcall-mini-expand"
          onClick={() => {
            triggerLightHaptic();
            onToggleMinimize?.(false);
          }}
        >
          <span className="pcall-mini-dot" />
          <img src={peerAvatar} alt={peerName} className="pcall-mini-avatar" />
          <span className="pcall-mini-info">
            <strong>{peerName}</strong>
            <span>{connectedAtMs ? formatTimer(elapsedSec) : connStatus}</span>
          </span>
        </button>
        <button
          type="button"
          className={`pcall-mini-btn ${muted ? 'is-muted' : ''}`}
          onClick={handleToggleMute}
          aria-label={muted ? 'Unmute' : 'Mute'}
        >
          {muted ? 'Unmute' : 'Mute'}
        </button>
        <button
          type="button"
          className="pcall-mini-end"
          onClick={handleEndCall}
          aria-label="End Call"
        >
          End
        </button>
      </div>
    );
  }

  return (
    <div className="pcall-screen" role="dialog" aria-label="Private 1:1 Voice Call">
      <header className="pcall-topbar">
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

        <div className="pcall-header-center">
          <div className="pcall-private-badge">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" strokeWidth="2.1" />
              <path d="M8 11V7C8 4.8 9.8 3 12 3C14.2 3 16 4.8 16 7V11" stroke="currentColor" strokeWidth="2.1" />
            </svg>
            <span>Private Call</span>
          </div>
          <div className="pcall-status-line">
            {connStatus} · {connectedAtMs ? formatTimer(elapsedSec) : '00:00'}
          </div>
        </div>

        <span className="pcall-topbar-spacer" />
      </header>

      <div className="pcall-stage">
        <div className="pcall-participants-row">
          <div className={`pcall-user-card ${remoteSpeaking ? 'is-speaking' : ''}`}>
            <img src={peerAvatar} alt={peerName} className="pcall-user-avatar" />
            <span className="pcall-user-name">{peerName}</span>
            <span className="pcall-user-sub">
              @{peerUsername} · {peerMuted ? 'Muted' : remoteSpeaking ? 'Speaking' : 'Listening'}
            </span>
          </div>

          <div className={`pcall-user-card ${localSpeaking ? 'is-speaking' : ''}`}>
            <img src={myAvatar} alt={myName} className="pcall-user-avatar" />
            <span className="pcall-user-name">{myName} (You)</span>
            <span className="pcall-user-sub">
              {muted ? 'Mic Muted' : localSpeaking ? 'Speaking' : 'Mic On'}
            </span>
          </div>
        </div>

        {errorMsg && <p className="pcall-error">{errorMsg}</p>}

        {(inputDevices.length > 0 || outputDevices.length > 0) && (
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
                <span>Speaker / Output</span>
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

      <footer className="pcall-controls">
        <button
          type="button"
          className={`pcall-ctrl-pill ${muted ? 'is-muted' : ''}`}
          onClick={handleToggleMute}
        >
          {muted ? 'Unmute Mic' : 'Mute Mic'}
        </button>

        <button
          type="button"
          className="pcall-end-btn"
          disabled={ending}
          onClick={handleEndCall}
        >
          {ending ? 'Ending...' : 'End Call'}
        </button>
      </footer>
    </div>
  );
}
