import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import BottomNav from './BottomNav';
import { useHorizontalSwipe } from '../utils/useHorizontalSwipe';
import ParticipantProfileDrawer from './ParticipantProfileDrawer';
import PrivateCallScreen from './PrivateCallScreen';
import {
  cancelPrivateCallRequest,
  getMyPrivateCallState,
  requestPrivateCall,
  respondPrivateCallRequest,
  subscribePrivateCallUserEvents,
} from '../services/privateCallsService';
import {
  createAudioRoom,
  getCachedPublicAudioRooms,
  listPublicAudioRooms,
  moderateRoomParticipant,
  requestPrivateRoomJoin,
  requestToSpeak,
  resolvePrivateRoomJoin,
  resolveSpeakerRequest,
  searchAudioRooms,
  subscribeUserRoomNotifications,
} from '../services/audioRoomsService';
import {
  persistentAudioSessionManager,
  SESSION_TYPES,
  usePersistentAudioSession,
} from '../services/persistentAudioSessionManager';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/nativeBridge';
import avatarDefault from '../assets/avatar-default.jpg';
import avatarJacob from '../assets/avatar-jacob.jpg';
import chatAlice from '../assets/chat-alice.jpg';
import chatBella from '../assets/chat-bella.jpg';
import chatCharlie from '../assets/chat-charlie.jpg';
import chatDavid from '../assets/chat-david.jpg';

const INITIAL_STORIES = [
  { id: 'st-test-1', name: 'TEST 1', avatar: chatDavid },
  { id: 'st-test-2', name: 'TEST 2', avatar: chatBella },
  { id: 'st-test-3', name: 'TEST 3', avatar: chatAlice },
  { id: 'st-test-4', name: 'TEST 4', avatar: chatCharlie },
  { id: 'st-test-5', name: 'TEST 5', avatar: avatarJacob },
];

const INITIAL_ROOMS = [
  {
    id: 'room-test-1',
    name: 'TEST 1',
    avatar: chatDavid,
    online: true,
    preview: "Pulsepoint, we're building the...",
    time: '1:04pm',
    unread: 1,
    messages: [
      { id: 'm1', sender: 'Colleen', text: 'Welcome to TEST 1! Top Hosts are live.', time: '1:04pm', me: false },
    ],
  },
  {
    id: 'room-test-2',
    name: 'TEST 2',
    avatar: chatBella,
    online: false,
    preview: 'We are going to offer you 25...',
    time: '12:33pm',
    unread: 0,
    messages: [
      { id: 'm2', sender: 'Gladys', text: 'Welcome to TEST 2 room.', time: '12:33pm', me: false },
    ],
  },
  {
    id: 'room-test-3',
    name: 'TEST 3',
    avatar: chatAlice,
    online: true,
    preview: 'Understood, I will contact you...',
    time: '12:09 PM',
    unread: 3,
    messages: [
      { id: 'm3', sender: 'Victoria', text: 'TEST 3 is open for discussion.', time: '12:09 PM', me: false },
    ],
  },
  {
    id: 'room-test-4',
    name: 'TEST 4',
    avatar: chatCharlie,
    online: true,
    preview: 'Yes, we are based in Singapor...',
    time: '1:04 PM',
    unread: 1,
    messages: [
      { id: 'm4', sender: 'Harley', text: 'Joined TEST 4 audio room.', time: '1:04 PM', me: false },
    ],
  },
  {
    id: 'room-test-5',
    name: 'TEST 5',
    avatar: avatarJacob,
    online: true,
    preview: 'Looking forward to having you...',
    time: '11:48 AM',
    unread: 0,
    messages: [
      { id: 'm5', sender: 'Shawn', text: 'TEST 5 live session.', time: '11:48 AM', me: false },
    ],
  },
];

const ROOM_PARTICIPANTS = [
  { id: 'p1', name: 'Madyson', avatar: chatAlice, handRaised: false },
  { id: 'p2', name: 'Madelynn', avatar: chatBella, handRaised: false },
  { id: 'p3', name: 'Harley', avatar: chatCharlie, handRaised: false },
  { id: 'p4', name: 'Ronald', avatar: avatarJacob, handRaised: false },
  { id: 'p5', name: 'Victoria', avatar: chatAlice, handRaised: true },
  { id: 'p6', name: 'Shawn', avatar: chatDavid, handRaised: false },
];

export default function RoomsScreen({
  currentUser,
  tabs,
  activeTab,
  onSelectTab,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [rooms, setRooms] = useState(INITIAL_ROOMS);
  const [livePublicRooms, setLivePublicRooms] = useState(
    () => getCachedPublicAudioRooms() || []
  );
  const [joiningRoomId, setJoiningRoomId] = useState(null);
  const [searchResults, setSearchResults] = useState(null);
  const [searchingRemote, setSearchingRemote] = useState(false);
  const [searchError, setSearchError] = useState('');

  // Legacy TEST 1-5 room selection
  const [activeRoomId, setActiveRoomId] = useState(null);
  const [draft, setDraft] = useState('');

  // Create Room modal
  const [createOpen, setCreateOpen] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [roomVisibility, setRoomVisibility] = useState('public');
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [createError, setCreateError] = useState('');

  // Private room waiting/denied state
  const [privateGate, setPrivateGate] = useState(null); // { room, status: 'idle'|'pending'|'denied' }
  const [switchCallConfirmRoom, setSwitchCallConfirmRoom] = useState(null);

  // Persistent Audio Room session (owned globally so navigation never tears down media)
  const persistentSession = usePersistentAudioSession();
  const isRoomSession =
    persistentSession.sessionType === SESSION_TYPES.PUBLIC_ROOM ||
    persistentSession.sessionType === SESSION_TYPES.PRIVATE_ROOM;
  const liveRoomId = isRoomSession ? persistentSession.roomId : null;
  const liveState = isRoomSession ? persistentSession.roomData : null;
  const micActive = isRoomSession ? !persistentSession.micMuted : false;
  const playbackMuted = isRoomSession ? persistentSession.playbackMuted : false;

  const [roomToast, setRoomToast] = useState('');
  const [micBusy, setMicBusy] = useState(false);
  const [modTarget, setModTarget] = useState(null);
  const [profileDrawerTarget, setProfileDrawerTarget] = useState(null);
  const [callState, setCallState] = useState({
    incoming_request: null,
    outgoing_request: null,
    active_session: null,
  });
  const [callMinimized, setCallMinimized] = useState(false);
  const [returnRoomId, setReturnRoomId] = useState(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const roomsScrollRef = useRef(null);
  const pullStartYRef = useRef(null);
  const pullStartXRef = useRef(null);
  const pullTriggeredHapticRef = useRef(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshingRooms, setIsRefreshingRooms] = useState(false);

  // Legacy TEST room UI toggles
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [liked, setLiked] = useState(false);
  const [roomChatOpen, setRoomChatOpen] = useState(false);

  const showToast = useCallback((msg) => {
    if (!msg) return;
    setRoomToast(msg);
    setTimeout(() => {
      setRoomToast((prev) => (prev === msg ? '' : prev));
    }, 2800);
  }, []);

  const refreshPublicRooms = useCallback(async ({ force = false } = {}) => {
    const list = await listPublicAudioRooms({ force });
    setLivePublicRooms(list);
  }, []);

  useEffect(() => {
    refreshPublicRooms();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      refreshPublicRooms();
    }, 20000);
    return () => clearInterval(timer);
  }, [refreshPublicRooms]);

  // Remote search (debounced) for exact 8-digit Room ID or public room name
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      setSearchError('');
      setSearchingRemote(false);
      return undefined;
    }
    let cancelled = false;
    setSearchingRemote(true);
    setSearchError('');
    const timer = setTimeout(async () => {
      try {
        const res = await searchAudioRooms(q);
        if (!cancelled) setSearchResults(res);
      } catch (err) {
        if (!cancelled) {
          setSearchError(
            err?.message === 'RATE_LIMITED'
              ? 'Too many searches. Please wait a moment.'
              : ''
          );
          setSearchResults([]);
        }
      } finally {
        if (!cancelled) setSearchingRemote(false);
      }
    }, 260);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery]);

  // User-specific real-time notifications for private room join approvals
  useEffect(() => {
    if (!currentUser?.id) return undefined;
    return subscribeUserRoomNotifications(currentUser.id, (notif) => {
      if (notif?.message) showToast(notif.message);
      if (notif?.type === 'join_accepted' && notif.roomId) {
        setPrivateGate(null);
        persistentAudioSessionManager
          .joinRoomSession({ roomId: notif.roomId, userId: currentUser.id })
          .catch((err) => showToast(err?.message || 'Unable to join room.'));
      } else if (notif?.type === 'join_denied') {
        setPrivateGate((prev) => (prev ? { ...prev, status: 'denied' } : prev));
      } else if (notif?.type === 'room_ended' || notif?.type === 'remove_participant') {
        refreshPublicRooms();
      }
    });
  }, [currentUser?.id, showToast, refreshPublicRooms]);

  const syncLiveRoom = useCallback(async () => {
    await persistentAudioSessionManager.syncRoomState();
  }, []);

  // Keep room active when switching tabs; only mark UI minimized on unmount
  useEffect(() => {
    return () => {
      const st = persistentAudioSessionManager.getState();
      if (
        st.sessionType === SESSION_TYPES.PUBLIC_ROOM ||
        st.sessionType === SESSION_TYPES.PRIVATE_ROOM
      ) {
        persistentAudioSessionManager.setMinimized(true);
      }
    };
  }, []);

  const hasActivePrivateCallSignal = Boolean(
    callState.incoming_request ||
      callState.outgoing_request ||
      callState.active_session
  );
  const pollFastRef = useRef(hasActivePrivateCallSignal);
  useEffect(() => {
    pollFastRef.current = hasActivePrivateCallSignal;
  }, [hasActivePrivateCallSignal]);

  // Sync private 1:1 call state (incoming, outgoing, active session)
  const syncPrivateCallState = useCallback(async () => {
    if (!currentUser?.id) return;
    const next = await getMyPrivateCallState();
    setCallState(next);
    if (next?.active_session) {
      setProfileDrawerTarget(null);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser?.id) return undefined;
    let cancelled = false;
    let timer = null;

    syncPrivateCallState();
    const unsub = subscribePrivateCallUserEvents(currentUser.id, (ev) => {
      if (ev?.message) showToast(ev.message);
      syncPrivateCallState();
    });

    const scheduleNext = () => {
      if (cancelled) return;
      const delayMs = pollFastRef.current ? 4000 : 12000;
      timer = setTimeout(async () => {
        if (
          typeof document === 'undefined' ||
          document.visibilityState === 'visible'
        ) {
          await syncPrivateCallState();
        }
        scheduleNext();
      }, delayMs);
    };
    scheduleNext();

    return () => {
      cancelled = true;
      unsub();
      if (timer) clearTimeout(timer);
    };
  }, [currentUser?.id, syncPrivateCallState, showToast]);

  const needsCountdownTick = Boolean(
    (liveState?.speaker_requests?.length || 0) > 0 ||
      liveState?.my_speaker_request?.status === 'pending' ||
      callState.incoming_request ||
      callState.outgoing_request
  );

  // 1-second tick only when an expiring speaker request or incoming/outgoing call is visible
  useEffect(() => {
    if (!needsCountdownTick) return undefined;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [needsCountdownTick]);

  const filteredTestRooms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rooms;
    return rooms.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.preview.toLowerCase().includes(q)
    );
  }, [rooms, searchQuery]);

  const displayedPublicRooms = useMemo(() => {
    const q = searchQuery.trim();
    if (q && Array.isArray(searchResults)) return searchResults;
    return livePublicRooms;
  }, [searchQuery, searchResults, livePublicRooms]);

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) || null,
    [rooms, activeRoomId]
  );

  const openLegacyRoom = (room) => {
    triggerLightHaptic();
    setActiveRoomId(room.id);
    if (room.unread > 0) {
      setRooms((prev) =>
        prev.map((item) =>
          item.id === room.id ? { ...item, unread: 0 } : item
        )
      );
    }
  };

  const handleOpenLiveRoom = async (room, forceEndCall = false) => {
    triggerLightHaptic();
    if (joiningRoomId === room.id) return;
    if (room.status === 'ended') {
      showToast('This room is closed.');
      return;
    }
    if (room.visibility === 'private' && room.host_id !== currentUser?.id) {
      setPrivateGate({ room, status: 'idle' });
      return;
    }
    setJoiningRoomId(room.id);
    try {
      const res = await persistentAudioSessionManager.joinRoomSession({
        roomId: room.id,
        userId: currentUser?.id,
        forceEndCall,
        roomPreview: room,
        currentUser,
      });
      if (res?.requiresConfirmation === 'ACTIVE_CALL') {
        setSwitchCallConfirmRoom(room);
      }
    } catch (err) {
      if (err?.message?.includes('PRIVATE_APPROVAL_REQUIRED')) {
        setPrivateGate({ room, status: 'idle' });
      } else {
        showToast(err?.message || 'Unable to join room.');
      }
    } finally {
      setJoiningRoomId((prev) => (prev === room.id ? null : prev));
    }
  };

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    const name = roomName.trim();
    if (!name || creatingRoom) return;
    setCreatingRoom(true);
    setCreateError('');
    try {
      const created = await createAudioRoom({
        name,
        visibility: roomVisibility,
      });
      triggerSuccessHaptic();
      setRoomName('');
      setRoomVisibility('public');
      setCreateOpen(false);
      refreshPublicRooms({ force: true }).catch(() => {});
      await persistentAudioSessionManager.joinRoomSession({
        roomId: created.id,
        userId: currentUser?.id,
        forceEndCall: true,
        roomPreview: {
          ...created,
          host_name: currentUser?.fullName || 'You',
          host_username: currentUser?.username || 'you',
          host_avatar: currentUser?.avatar || '',
          participant_count: 1,
        },
        currentUser,
      });
    } catch (err) {
      setCreateError(err?.message || 'Sign in to create a live audio room.');
    } finally {
      setCreatingRoom(false);
    }
  };

  const handleToggleLiveMic = async () => {
    if (!liveRoomId || !liveState || micBusy) return;
    if (liveState.my_role === 'listener') {
      showToast('Listeners cannot unmute. Raise your hand to speak.');
      return;
    }
    setMicBusy(true);
    try {
      await persistentAudioSessionManager.toggleMic();
      await syncLiveRoom();
    } finally {
      setMicBusy(false);
    }
  };

  const handleLeaveLiveRoom = async () => {
    if (!liveRoomId) return;
    triggerLightHaptic();
    await persistentAudioSessionManager.requestLeaveRoom();
    refreshPublicRooms();
  };

  const handleEndLiveRoom = async () => {
    if (!liveRoomId) return;
    triggerLightHaptic();
    await persistentAudioSessionManager.endRoomForEveryone();
    refreshPublicRooms();
  };

  const sendMessage = (e) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !activeRoom) return;
    triggerLightHaptic();
    const nowLabel = new Date().toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    });
    setRooms((prev) =>
      prev.map((item) =>
        item.id === activeRoom.id
          ? {
              ...item,
              preview: text,
              time: nowLabel,
              messages: [
                ...item.messages,
                { id: `m-${Date.now()}`, sender: 'You', text, time: nowLabel, me: true },
              ],
            }
          : item
      )
    );
    setDraft('');
  };

  const handleCallEnded = useCallback(
    (originRoomId) => {
      setCallMinimized(false);
      setCallState((prev) => ({ ...prev, active_session: null }));
      showToast('Call ended.');
      if (originRoomId) {
        setReturnRoomId(originRoomId);
      }
      refreshPublicRooms();
    },
    [refreshPublicRooms, showToast]
  );

  // =========================================================================
  // 0. FULL-SCREEN PRIVATE 1:1 CALL VIEW (when not minimized)
  // =========================================================================
  if (callState.active_session && !callMinimized) {
    return (
      <PrivateCallScreen
        session={callState.active_session}
        myUserId={currentUser?.id}
        minimized={false}
        onToggleMinimize={(min) => setCallMinimized(min)}
        onCallEnded={handleCallEnded}
      />
    );
  }

  // =========================================================================
  // 1. LIVE REAL-TIME AUDIO ROOM VIEW (only when expanded, not minimized)
  // =========================================================================
  if (liveRoomId && liveState?.room && !persistentSession.minimized) {
    const room = liveState.room;
    const myRole = liveState.my_role || 'listener';
    const isMod = myRole === 'host' || myRole === 'admin';
    const isStage = myRole === 'host' || myRole === 'admin' || myRole === 'speaker';
    const participants = liveState.participants || [];
    const stageUsers = participants.filter((p) => p.role !== 'listener');
    const audienceUsers = participants.filter((p) => p.role === 'listener');
    const joinRequests = liveState.join_requests || [];
    const speakerRequests = (liveState.speaker_requests || []).filter(
      (sr) => new Date(sr.expires_at).getTime() > nowTick
    );
    const mySpeakerReq = liveState.my_speaker_request;
    const myPendingSpeak =
      mySpeakerReq?.status === 'pending' &&
      new Date(mySpeakerReq.expires_at).getTime() > nowTick;

    return (
      <div className="cr-screen">
        <header className="cr-topbar">
          <button
            type="button"
            className="cr-title-btn"
            onClick={() => {
              triggerLightHaptic();
              persistentAudioSessionManager.setMinimized(true);
            }}
            aria-label="Minimize room and keep audio active"
          >
            <span className="cr-title-script">Chat</span>
            <span className="cr-title-sans">Room</span>
          </button>

          <div className="cr-room-meta-pill">
            <span className="cr-room-live-dot" />
            <span className="cr-room-name-label">{room.name}</span>
            <button
              type="button"
              className="cr-room-id-copy"
              onClick={() => {
                triggerLightHaptic();
                navigator.clipboard?.writeText(room.room_code).catch(() => {});
                showToast(`Copied Room ID ${room.room_code}`);
              }}
              aria-label="Copy Room ID"
            >
              ID {room.room_code}
            </button>
          </div>

          <button
            type="button"
            className="pcall-min-btn"
            onClick={() => {
              triggerLightHaptic();
              persistentAudioSessionManager.setMinimized(true);
            }}
            aria-label="Minimize audio room"
          >
            Minimize
          </button>
        </header>

        {roomToast && (
          <div className="cr-toast" role="status" aria-live="polite">
            {roomToast}
          </div>
        )}

        {/* Incoming 1:1 Private Call Banner */}
        {callState.incoming_request &&
          new Date(callState.incoming_request.expires_at).getTime() > nowTick && (
            <div className="cr-incoming-call-card" role="alertdialog" aria-label="Incoming Private Call">
              <img
                src={callState.incoming_request.sender_avatar || avatarDefault}
                alt={callState.incoming_request.sender_name}
                className="cr-incoming-call-avatar"
              />
              <div className="cr-incoming-call-info">
                <strong>{callState.incoming_request.sender_name}</strong>
                <span>
                  Wants to start a private voice call with you. (
                  {Math.max(
                    0,
                    Math.ceil(
                      (new Date(callState.incoming_request.expires_at).getTime() - nowTick) / 1000
                    )
                  )}
                  s)
                </span>
              </div>
              <div className="cr-incoming-call-actions">
                <button
                  type="button"
                  className="cr-mod-btn accept"
                  onClick={async () => {
                    triggerLightHaptic();
                    try {
                      await respondPrivateCallRequest(
                        callState.incoming_request.id,
                        'accepted',
                        callState.incoming_request.sender_id,
                        callState.incoming_request.origin_room_id
                      );
                      await syncPrivateCallState();
                    } catch (err) {
                      showToast(
                        err?.message?.includes('HOST_TRANSFER_REQUIRED')
                          ? 'Transfer Host ownership or End Room before starting a private call.'
                          : err?.message || 'Could not accept call.'
                      );
                    }
                  }}
                >
                  Accept
                </button>
                <button
                  type="button"
                  className="cr-mod-btn decline"
                  onClick={async () => {
                    triggerLightHaptic();
                    await respondPrivateCallRequest(
                      callState.incoming_request.id,
                      'declined',
                      callState.incoming_request.sender_id,
                      callState.incoming_request.origin_room_id
                    ).catch(() => {});
                    syncPrivateCallState();
                  }}
                >
                  Decline
                </button>
              </div>
            </div>
          )}

        {/* Moderation Request Cards for Host / Admins */}
        {isMod && (joinRequests.length > 0 || speakerRequests.length > 0) && (
          <div className="cr-mod-banner-stack">
            {joinRequests.map((jr) => (
              <div key={jr.id} className="cr-mod-banner">
                <span className="cr-mod-banner-text">
                  @{jr.username} wants to join your room.
                </span>
                <div className="cr-mod-banner-actions">
                  <button
                    type="button"
                    className="cr-mod-btn accept"
                    onClick={() =>
                      resolvePrivateRoomJoin(jr.id, 'accepted', room.id, jr.user_id).then(() =>
                        syncLiveRoom(room.id)
                      )
                    }
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    className="cr-mod-btn decline"
                    onClick={() =>
                      resolvePrivateRoomJoin(jr.id, 'denied', room.id, jr.user_id).then(() =>
                        syncLiveRoom(room.id)
                      )
                    }
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}

            {speakerRequests.map((sr) => {
              const secsLeft = Math.max(
                0,
                Math.ceil((new Date(sr.expires_at).getTime() - nowTick) / 1000)
              );
              return (
                <div key={sr.id} className="cr-mod-banner">
                  <span className="cr-mod-banner-text">
                    @{sr.username} wants to speak ({secsLeft}s)
                  </span>
                  <div className="cr-mod-banner-actions">
                    <button
                      type="button"
                      className="cr-mod-btn accept"
                      onClick={() =>
                        resolveSpeakerRequest(sr.id, 'accepted', room.id, sr.user_id).then(() =>
                          syncLiveRoom(room.id)
                        )
                      }
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      className="cr-mod-btn decline"
                      onClick={() =>
                        resolveSpeakerRequest(sr.id, 'denied', room.id, sr.user_id).then(() =>
                          syncLiveRoom(room.id)
                        )
                      }
                    >
                      Decline
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="cr-scroll">
          {/* Top Section — Stage */}
          <div className="cr-section-title">Stage · {stageUsers.length}</div>
          <div className="cr-hosts-grid">
            {stageUsers.map((person) => (
              <button
                key={person.user_id}
                type="button"
                className="cr-host-card cr-host-btn"
                onClick={() => {
                  triggerLightHaptic();
                  setProfileDrawerTarget(person);
                }}
              >
                <img
                  src={person.avatar_url || avatarDefault}
                  alt={person.full_name}
                  className="cr-host-img"
                />
                <span className="cr-role-chip">{person.role.toUpperCase()}</span>
                {person.is_muted && (
                  <span className="cr-host-mute-badge" aria-label="Muted">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M9 5V11C9 12.66 10.34 14 12 14C13.66 14 15 12.66 15 11V5C15 3.34 13.66 2 12 2C10.34 2 9 3.34 9 5Z" stroke="#FFFFFF" strokeWidth="1.9" />
                      <path d="M5 11C5 14.87 8.13 18 12 18C15.87 18 19 14.87 19 11M12 18V22M4 4L20 20" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
                    </svg>
                  </span>
                )}
                <div className="cr-host-gradient" aria-hidden="true" />
                <div className="cr-host-footer">
                  <span className="cr-host-name">@{person.username}</span>
                  {!person.is_muted && person.is_speaking && (
                    <span className="cr-wave-bars" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>

          {/* Bottom Section — Audience */}
          <div className="cr-section-title">Audience · {audienceUsers.length}</div>
          <div className="cr-members-grid">
            {audienceUsers.map((person) => (
              <button
                key={person.user_id}
                type="button"
                className="cr-member-item cr-member-btn"
                onClick={() => {
                  triggerLightHaptic();
                  setProfileDrawerTarget(person);
                }}
              >
                <div className="cr-member-avatar-wrap">
                  <img
                    src={person.avatar_url || avatarDefault}
                    alt={person.full_name}
                    className="cr-member-avatar"
                  />
                </div>
                <span className="cr-member-name">@{person.username}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Controls */}
        <div className="cr-controls-row">
          {isStage ? (
            <button
              type="button"
              className={`cr-ctrl-btn ${!micActive ? 'is-off' : ''}`}
              onClick={handleToggleLiveMic}
              disabled={micBusy}
              aria-label={micActive ? 'Mute microphone' : 'Unmute microphone'}
            >
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="9" y="3" width="6" height="11" rx="3" stroke="currentColor" strokeWidth="1.7" />
                <path d="M5.5 11C5.5 14.59 8.41 17.5 12 17.5C15.59 17.5 18.5 14.59 18.5 11M12 17.5V21" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              </svg>
            </button>
          ) : (
            <>
              <button
                type="button"
                className={`cr-raise-pill ${myPendingSpeak ? 'is-pending' : ''}`}
                disabled={myPendingSpeak}
                onClick={async () => {
                  triggerLightHaptic();
                  const modIds = stageUsers
                    .filter((p) => p.role === 'host' || p.role === 'admin')
                    .map((p) => p.user_id);
                  try {
                    await requestToSpeak(room.id, modIds, currentUser?.username);
                    syncLiveRoom(room.id);
                  } catch (err) {
                    showToast(err?.message || 'Could not request to speak.');
                  }
                }}
              >
                {myPendingSpeak
                  ? `Hand Raised (${Math.max(0, Math.ceil((new Date(mySpeakerReq.expires_at).getTime() - nowTick) / 1000))}s)`
                  : 'Raise Hand'}
              </button>

              <button
                type="button"
                className={`cr-raise-pill ${playbackMuted ? 'is-pending' : ''}`}
                onClick={() => {
                  triggerLightHaptic();
                  persistentAudioSessionManager.togglePlaybackMuted();
                }}
                aria-label={playbackMuted ? 'Unmute room audio' : 'Mute room audio'}
              >
                {playbackMuted ? 'Unmute Audio' : 'Mute Audio'}
              </button>
            </>
          )}

          <button
            type="button"
            className="cr-leave-pill"
            onClick={handleLeaveLiveRoom}
          >
            Leave
          </button>

          {myRole === 'host' && (
            <button
              type="button"
              className="cr-end-pill"
              onClick={handleEndLiveRoom}
            >
              End Room
            </button>
          )}
        </div>

        {/* Participant Profile Drawer (Stage & Audience) */}
        {profileDrawerTarget && (
          <ParticipantProfileDrawer
            roomId={room.id}
            participant={profileDrawerTarget}
            myUserId={currentUser?.id}
            myRole={myRole}
            outgoingRequest={callState.outgoing_request}
            onRequestCall={async (target) => {
              try {
                await requestPrivateCall(target.user_id, room.id);
                await syncPrivateCallState();
              } catch (err) {
                const msg = err?.message || '';
                if (msg.includes('HOST_TRANSFER_REQUIRED')) {
                  showToast('Transfer Host ownership or End Room before starting a private call.');
                } else if (msg.includes('USER_BUSY')) {
                  showToast('User is currently busy.');
                } else {
                  showToast(msg || 'Could not send call request.');
                }
              }
            }}
            onCancelCall={async (req) => {
              await cancelPrivateCallRequest(req.id, req.receiver_id).catch(() => {});
              await syncPrivateCallState();
            }}
            onModerate={(target, act) => {
              moderateRoomParticipant(room.id, target.user_id, act).then(() => {
                setProfileDrawerTarget(null);
                syncLiveRoom(room.id);
              });
            }}
            onClose={() => setProfileDrawerTarget(null)}
          />
        )}

        {/* Host / Admin Participant Moderation Sheet */}
        {modTarget && (
          <div className="cr-chat-backdrop" onClick={() => setModTarget(null)} role="presentation">
            <div className="cr-chat-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="sheet-handle" />
              <div className="cr-chat-header">
                <span>Moderate @{modTarget.username}</span>
                <button type="button" className="cr-chat-close" onClick={() => setModTarget(null)}>
                  Close
                </button>
              </div>
              <div className="cr-mod-actions-grid">
                {modTarget.role !== 'listener' && (
                  <>
                    <button
                      type="button"
                      className="cr-mod-sheet-btn"
                      onClick={() => {
                        moderateRoomParticipant(room.id, modTarget.user_id, 'mute_speaker').then(() => {
                          setModTarget(null);
                          syncLiveRoom(room.id);
                        });
                      }}
                    >
                      Mute Speaker
                    </button>
                    <button
                      type="button"
                      className="cr-mod-sheet-btn"
                      onClick={() => {
                        moderateRoomParticipant(room.id, modTarget.user_id, 'move_to_audience').then(() => {
                          setModTarget(null);
                          syncLiveRoom(room.id);
                        });
                      }}
                    >
                      Move to Audience
                    </button>
                  </>
                )}
                {myRole === 'host' && (
                  <>
                    <button
                      type="button"
                      className="cr-mod-sheet-btn"
                      onClick={() => {
                        const act = modTarget.role === 'admin' ? 'revoke_admin' : 'grant_admin';
                        moderateRoomParticipant(room.id, modTarget.user_id, act).then(() => {
                          setModTarget(null);
                          syncLiveRoom(room.id);
                        });
                      }}
                    >
                      {modTarget.role === 'admin' ? 'Revoke Admin' : 'Make Admin'}
                    </button>
                    <button
                      type="button"
                      className="cr-mod-sheet-btn"
                      onClick={() => {
                        moderateRoomParticipant(room.id, modTarget.user_id, 'transfer_host').then(() => {
                          setModTarget(null);
                          syncLiveRoom(room.id);
                        });
                      }}
                    >
                      Transfer Host
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="cr-mod-sheet-btn is-danger"
                  onClick={() => {
                    moderateRoomParticipant(room.id, modTarget.user_id, 'remove_participant').then(() => {
                      setModTarget(null);
                      syncLiveRoom(room.id);
                    });
                  }}
                >
                  Remove from Room
                </button>
              </div>
            </div>
          </div>
        )}
        {/* Host Leave Ownership Confirmation Sheet */}
        {persistentSession.hostLeavePromptOpen && (
          <div
            className="cr-chat-backdrop"
            onClick={() => persistentAudioSessionManager.dismissHostLeavePrompt()}
            role="presentation"
          >
            <div className="cr-chat-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="sheet-handle" />
              <div className="cr-chat-header">
                <span>You are the Room Host</span>
                <button
                  type="button"
                  className="cr-chat-close"
                  onClick={() => persistentAudioSessionManager.dismissHostLeavePrompt()}
                >
                  Cancel
                </button>
              </div>
              <p className="rooms-search-error" style={{ color: 'rgba(255,255,255,0.78)', marginBottom: 12 }}>
                Transfer host ownership before leaving, or end the room for everyone.
              </p>
              <div className="cr-mod-actions-grid">
                {participants
                  .filter((p) => p.user_id !== currentUser?.id)
                  .map((candidate) => (
                    <button
                      key={candidate.user_id}
                      type="button"
                      className="cr-mod-sheet-btn"
                      onClick={async () => {
                        triggerLightHaptic();
                        await persistentAudioSessionManager.transferHostAndLeave(candidate.user_id);
                        refreshPublicRooms();
                      }}
                    >
                      Transfer Host to @{candidate.username} &amp; Leave
                    </button>
                  ))}
                <button
                  type="button"
                  className="cr-mod-sheet-btn is-danger"
                  onClick={handleEndLiveRoom}
                >
                  End Room for Everyone
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 2. PRESERVED EXISTING TEST 1-5 ROOMS VIEW
  // =========================================================================
  if (activeRoom) {
    const handCount = 2 + (handRaised ? 1 : 0);
    const likeCount = 13 + (liked ? 1 : 0);
    const chatCount = 82 + (activeRoom.messages?.length || 1);

    return (
      <div className="cr-screen">
        <header className="cr-topbar">
          <button
            type="button"
            className="cr-title-btn"
            onClick={() => {
              triggerLightHaptic();
              setRoomChatOpen(false);
              setActiveRoomId(null);
            }}
            aria-label="Back to Your Rooms"
          >
            <span className="cr-title-script">Chat</span>
            <span className="cr-title-sans">Room</span>
          </button>

          <div className="cr-top-actions">
            <button
              type="button"
              className="cr-top-icon-btn"
              onClick={() => {
                triggerLightHaptic();
                setActiveRoomId(null);
                setCreateOpen(true);
              }}
              aria-label="Create new room"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M12 5V19M5 12H19" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
            <button
              type="button"
              className="cr-top-icon-btn"
              onClick={() => {
                triggerLightHaptic();
                setActiveRoomId(null);
              }}
              aria-label="Search rooms"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="11" cy="11" r="6.5" stroke="#FFFFFF" strokeWidth="1.9" />
                <path d="M16 16L20 20" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </header>

        <div className="cr-scroll">
          <div className="cr-section-title">Top Hosts</div>

          <div className="cr-hosts-grid">
            <div className="cr-host-card">
              <img src={chatAlice} alt="Colleen" className="cr-host-img" />
              <div className="cr-host-gradient" aria-hidden="true" />
              <div className="cr-host-footer">
                <span className="cr-host-name">Colleen</span>
                <span className="cr-wave-bars" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
              </div>
            </div>

            <div className="cr-host-card">
              <img src={chatBella} alt="Gladys" className="cr-host-img" />
              <span className="cr-host-mute-badge" aria-label="Muted">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M9 5V11C9 12.66 10.34 14 12 14C13.66 14 15 12.66 15 11V5C15 3.34 13.66 2 12 2C10.34 2 9 3.34 9 5Z" stroke="#FFFFFF" strokeWidth="1.9" />
                  <path d="M5 11C5 14.87 8.13 18 12 18C15.87 18 19 14.87 19 11M12 18V22M4 4L20 20" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
                </svg>
              </span>
              <div className="cr-host-gradient" aria-hidden="true" />
              <div className="cr-host-footer">
                <span className="cr-host-name">Gladys</span>
              </div>
            </div>
          </div>

          <div className="cr-members-grid">
            {ROOM_PARTICIPANTS.map((person) => (
              <div key={person.id} className="cr-member-item">
                <div className="cr-member-avatar-wrap">
                  <img
                    src={person.avatar}
                    alt={person.name}
                    className="cr-member-avatar"
                  />
                  {person.handRaised && (
                    <span className="cr-hand-badge" aria-label="Hand raised">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path
                          d="M12 3V13M8.5 5.5V13M15.5 6V13M5.5 10.5V14.5C5.5 18.09 8.41 21 12 21C15.59 21 18.5 18.09 18.5 14.5V9"
                          stroke="#FFFFFF"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                        />
                      </svg>
                    </span>
                  )}
                </div>
                <span className="cr-member-name">{person.name}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="cr-controls-row">
          <button type="button" className="cr-ctrl-btn" onClick={() => triggerLightHaptic()} aria-label="Switch audio">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M17 2L21 6L17 10M3 11V9C3 7.34 4.34 6 6 6H21M7 22L3 18L7 14M21 13V15C21 16.66 19.66 18 18 18H3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>

          <button type="button" className={`cr-ctrl-btn ${camOff ? 'is-off' : ''}`} onClick={() => { triggerLightHaptic(); setCamOff((v) => !v); }} aria-label="Toggle camera">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="3" y="6.5" width="13" height="11" rx="2.5" stroke="currentColor" strokeWidth="1.7" />
              <path d="M16 10.5L21 7.5V16.5L16 13.5" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
            </svg>
          </button>

          <button type="button" className={`cr-ctrl-btn ${micMuted ? 'is-off' : ''}`} onClick={() => { triggerLightHaptic(); setMicMuted((v) => !v); }} aria-label="Toggle microphone">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="9" y="3" width="6" height="11" rx="3" stroke="currentColor" strokeWidth="1.7" />
              <path d="M5.5 11C5.5 14.59 8.41 17.5 12 17.5C15.59 17.5 18.5 14.59 18.5 11M12 17.5V21" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>

          <button type="button" className="cr-ctrl-btn" onClick={() => triggerLightHaptic()} aria-label="Invite to room">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="9.5" cy="8.5" r="3.5" stroke="currentColor" strokeWidth="1.7" />
              <path d="M3.5 19C4.4 15.8 6.8 14.2 9.5 14.2C12.2 14.2 14.6 15.8 15.5 19M18.5 9V15M15.5 12H21.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>

          <button type="button" className="cr-ctrl-btn" onClick={() => { triggerLightHaptic(); setRoomChatOpen(false); setActiveRoomId(null); }} aria-label="Leave room">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="4" y="4" width="16" height="16" rx="3" stroke="currentColor" strokeWidth="1.7" />
              <path d="M12 8V16M12 16L9 13M12 16L15 13" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>

        <div className="cr-pills-row">
          <button type="button" className="cr-stat-pill is-accent" onClick={() => triggerLightHaptic()}>
            <img src={currentUser?.avatar || avatarDefault} alt="Listeners" className="cr-pill-avatar" />
            <span>83</span>
          </button>

          <button type="button" className="cr-stat-pill" onClick={() => { triggerLightHaptic(); setRoomChatOpen((v) => !v); }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 4C7.3 4 3.5 7.2 3.5 11.2C3.5 13.1 4.3 14.8 5.6 16.1L4.8 19.2L8.4 17.8C9.5 18.2 10.7 18.4 12 18.4C16.7 18.4 20.5 15.2 20.5 11.2C20.5 7.2 16.7 4 12 4Z" stroke="#FFFFFF" strokeWidth="1.8" strokeLinejoin="round" />
            </svg>
            <span>{chatCount}</span>
          </button>

          <button type="button" className={`cr-stat-pill ${handRaised ? 'is-active' : ''}`} onClick={() => { triggerLightHaptic(); setHandRaised((v) => !v); }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 4V13M8.5 6.5V13M15.5 7V13M5.5 11V14.5C5.5 18.09 8.41 21 12 21C15.59 21 18.5 18.09 18.5 14.5V9.5" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
            <span>{handCount}</span>
          </button>

          <button type="button" className={`cr-stat-pill ${liked ? 'is-active' : ''}`} onClick={() => { triggerLightHaptic(); setLiked((v) => !v); }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M7 11V20H4V11H7ZM7 11L11.2 4.5C11.8 3.6 13.2 4 13.2 5.1V9.5H18.5C19.7 9.5 20.6 10.6 20.4 11.8L19.1 18.3C18.9 19.3 18 20 17 20H7" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>{likeCount}</span>
          </button>
        </div>

        {roomChatOpen && (
          <div className="cr-chat-backdrop" onClick={() => setRoomChatOpen(false)} role="presentation">
            <div className="cr-chat-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="sheet-handle" />
              <div className="cr-chat-header">
                <span>{activeRoom.name} · Chat</span>
                <button type="button" className="cr-chat-close" onClick={() => setRoomChatOpen(false)}>Close</button>
              </div>
              <div className="cr-chat-messages">
                {activeRoom.messages.map((msg) => (
                  <div key={msg.id} className={`cr-chat-bubble ${msg.me ? 'is-me' : ''}`}>
                    <strong>{msg.sender}: </strong>
                    <span>{msg.text}</span>
                  </div>
                ))}
              </div>
              <form className="cr-chat-form" onSubmit={sendMessage}>
                <input type="text" className="cr-chat-input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`Message ${activeRoom.name}...`} />
                <button type="submit" className="cr-chat-send">Send</button>
              </form>
            </div>
          </div>
        )}
        {/* Host Leave Ownership Confirmation Sheet */}
        {persistentSession.hostLeavePromptOpen && (
          <div
            className="cr-chat-backdrop"
            onClick={() => persistentAudioSessionManager.dismissHostLeavePrompt()}
            role="presentation"
          >
            <div className="cr-chat-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="sheet-handle" />
              <div className="cr-chat-header">
                <span>You are the Room Host</span>
                <button
                  type="button"
                  className="cr-chat-close"
                  onClick={() => persistentAudioSessionManager.dismissHostLeavePrompt()}
                >
                  Cancel
                </button>
              </div>
              <p className="rooms-search-error" style={{ color: 'rgba(255,255,255,0.78)', marginBottom: 12 }}>
                Transfer host ownership before leaving, or end the room for everyone.
              </p>
              <div className="cr-mod-actions-grid">
                {participants
                  .filter((p) => p.user_id !== currentUser?.id)
                  .map((candidate) => (
                    <button
                      key={candidate.user_id}
                      type="button"
                      className="cr-mod-sheet-btn"
                      onClick={async () => {
                        triggerLightHaptic();
                        await persistentAudioSessionManager.transferHostAndLeave(candidate.user_id);
                        refreshPublicRooms();
                      }}
                    >
                      Transfer Host to @{candidate.username} &amp; Leave
                    </button>
                  ))}
                <button
                  type="button"
                  className="cr-mod-sheet-btn is-danger"
                  onClick={handleEndLiveRoom}
                >
                  End Room for Everyone
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 3. MAIN ROOMS PAGE (Preserves TEST 1-5 + Live Public Rooms + Exact ID Search)
  // =========================================================================
  const hasRemoteResults = displayedPublicRooms.length > 0;
  const showNotFound =
    Boolean(searchQuery.trim()) &&
    !searchingRemote &&
    !hasRemoteResults &&
    filteredTestRooms.length === 0;

  const PULL_THRESHOLD = 58;

  const triggerRoomsPullRefresh = async () => {
    if (isRefreshingRooms) return;
    setIsRefreshingRooms(true);
    setPullDistance(56);
    try {
      await Promise.all([
        refreshPublicRooms({ force: true }),
        syncPrivateCallState(),
      ]);
      triggerLightHaptic();
    } finally {
      setIsRefreshingRooms(false);
      setPullDistance(0);
    }
  };

  const handleRoomsTouchStart = (e) => {
    const scroller = roomsScrollRef.current;
    if (!scroller || scroller.scrollTop > 2 || isRefreshingRooms) {
      pullStartYRef.current = null;
      return;
    }
    const touch = e.touches?.[0];
    if (!touch) return;
    pullStartYRef.current = touch.clientY;
    pullStartXRef.current = touch.clientX;
    pullTriggeredHapticRef.current = false;
  };

  const handleRoomsTouchMove = (e) => {
    if (pullStartYRef.current === null || isRefreshingRooms) return;
    const scroller = roomsScrollRef.current;
    if (!scroller || scroller.scrollTop > 2) {
      pullStartYRef.current = null;
      setPullDistance(0);
      return;
    }
    const touch = e.touches?.[0];
    if (!touch) return;
    const dy = touch.clientY - pullStartYRef.current;
    const dx = Math.abs(touch.clientX - (pullStartXRef.current || 0));
    if (dy <= 8 || dx > dy) {
      if (dy <= 0) setPullDistance(0);
      return;
    }
    const damped = Math.min(84, Math.pow(dy - 8, 0.84));
    setPullDistance(damped);
    if (damped >= PULL_THRESHOLD && !pullTriggeredHapticRef.current) {
      pullTriggeredHapticRef.current = true;
      triggerLightHaptic();
    }
  };

  const handleRoomsTouchEnd = () => {
    if (pullStartYRef.current === null) return;
    pullStartYRef.current = null;
    if (pullDistance >= PULL_THRESHOLD) {
      triggerRoomsPullRefresh();
    } else {
      setPullDistance(0);
    }
  };

  const roomsSwipeHandlers = useHorizontalSwipe({
    disabled: Boolean(
      activeRoom ||
        liveRoomId ||
        createOpen ||
        privateGate ||
        switchCallConfirmRoom ||
        modTarget ||
        profileDrawerTarget ||
        callState.incoming_request ||
        callState.outgoing_request ||
        callState.active_session
    ),
    onSwipeLeft: () => {
      triggerLightHaptic();
      onSelectTab?.('home');
    },
  });

  const ptrVisible = pullDistance > 0 || isRefreshingRooms;
  const pullProgress = Math.min(1, pullDistance / PULL_THRESHOLD);
  const arcCircumference = 2 * Math.PI * 12;
  const arcDashOffset = isRefreshingRooms
    ? arcCircumference * 0.28
    : arcCircumference * (1 - pullProgress * 0.85);

  return (
    <div className="rooms-screen" {...roomsSwipeHandlers}>
      {ptrVisible && (
        <div
          className={`feed-ptr-aurora ${isRefreshingRooms ? 'is-refreshing' : ''}`}
          style={{
            height: `${Math.max(48, Math.round(pullDistance + 22))}px`,
            opacity: isRefreshingRooms ? 1 : Math.min(1, pullProgress * 1.15),
          }}
          aria-live="polite"
        >
          <div
            className="feed-ptr-orb"
            style={
              isRefreshingRooms
                ? undefined
                : {
                    transform: `scale(${0.68 + pullProgress * 0.38}) rotate(${Math.round(
                      pullProgress * 220
                    )}deg)`,
                  }
            }
          >
            <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
              <defs>
                <linearGradient id="roomsPtrRingGrad" x1="0" y1="0" x2="32" y2="32">
                  <stop stopColor="#38BDF8" />
                  <stop offset="1" stopColor="#1A66FF" />
                </linearGradient>
              </defs>
              <circle cx="16" cy="16" r="12" stroke="rgba(96, 165, 250, 0.22)" strokeWidth="2.5" />
              <circle
                cx="16"
                cy="16"
                r="12"
                stroke="url(#roomsPtrRingGrad)"
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeDasharray={arcCircumference}
                strokeDashoffset={arcDashOffset}
                transform="rotate(-90 16 16)"
              />
            </svg>
          </div>
        </div>
      )}
      <div
        ref={roomsScrollRef}
        className="rooms-scroll"
        onTouchStart={handleRoomsTouchStart}
        onTouchMove={handleRoomsTouchMove}
        onTouchEnd={handleRoomsTouchEnd}
        onTouchCancel={handleRoomsTouchEnd}
        style={
          pullDistance > 0
            ? {
                transform: `translateY(${pullDistance}px)`,
                transition: pullStartYRef.current
                  ? 'none'
                  : 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
              }
            : { transition: 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)' }
        }
      >
        {returnRoomId && (
          <div className="rooms-return-banner">
            <span>Call ended</span>
            <div className="rooms-return-actions">
              <button
                type="button"
                className="rooms-return-btn"
                onClick={async () => {
                  const idToRejoin = returnRoomId;
                  setReturnRoomId(null);
                  await handleOpenLiveRoom({ id: idToRejoin, visibility: 'public', status: 'live' });
                }}
              >
                Return to Previous Room
              </button>
              <button
                type="button"
                className="rooms-return-dismiss"
                onClick={() => setReturnRoomId(null)}
              >
                ✕
              </button>
            </div>
          </div>
        )}

        <header className="rooms-header">
          <div className="rooms-header-left">
            <img
              src={currentUser?.avatar || avatarDefault}
              alt={currentUser?.fullName || 'Your avatar'}
              className="rooms-user-avatar"
            />
            <div className="rooms-header-text">
              <span className="rooms-welcome">Welcome back</span>
              <h1 className="rooms-heading">Your Rooms</h1>
            </div>
          </div>
          <button
            type="button"
            className="rooms-bell-btn"
            onClick={() => {
              triggerLightHaptic();
              setCreateError('');
              setCreateOpen(true);
            }}
            aria-label="Create room"
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 5V19M5 12H19" stroke="#111827" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        <label className="rooms-search-pill" aria-label="Search by Room ID or room name">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="6.5" stroke="#6B7280" strokeWidth="1.9" />
            <path d="M15.5 15.5L20 20" stroke="#6B7280" strokeWidth="1.9" strokeLinecap="round" />
          </svg>
          <input
            type="search"
            className="rooms-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by Room ID or room name"
          />
        </label>

        {searchError && <p className="rooms-search-error">{searchError}</p>}

        {/* Trending Rooms Row (Preserved) */}
        <section className="rooms-stories-section" aria-label="Trending Rooms">
          <h2 className="rooms-section-label">Trending Rooms</h2>
          <div className="rooms-stories-row">
            {INITIAL_STORIES.map((story) => (
              <button
                key={story.id}
                type="button"
                className="rooms-story-item"
                onClick={() => {
                  const match = rooms.find(
                    (r) => r.name.toLowerCase() === story.name.toLowerCase()
                  );
                  if (match) openLegacyRoom(match);
                }}
              >
                <span className="rooms-story-ring">
                  <img src={story.avatar} alt={story.name} className="rooms-story-avatar" />
                </span>
                <span className="rooms-story-name">{story.name}</span>
              </button>
            ))}
          </div>
        </section>

        {/* Live Audio Rooms from Backend */}
        {displayedPublicRooms.length > 0 && (
          <section className="rooms-list" aria-label="Live Audio Rooms">
            <h2 className="rooms-section-label">Live Rooms</h2>
            {displayedPublicRooms.map((room) => (
              <button
                key={room.id}
                type="button"
                className="rooms-row"
                onClick={() => handleOpenLiveRoom(room)}
              >
                <div className="rooms-row-avatar-wrap">
                  <img
                    src={room.host_avatar || avatarDefault}
                    alt={room.host_name || room.name}
                    className="rooms-row-avatar"
                    loading="lazy"
                    decoding="async"
                  />
                  <span className="rooms-online-dot" aria-hidden="true" />
                </div>

                <div className="rooms-row-body">
                  <div className="rooms-row-name">
                    {room.name}
                    {room.visibility === 'private' ? ' (Private)' : ''}
                  </div>
                  <div className="rooms-row-preview">
                    Host: @{room.host_username || 'host'} · ID {room.room_code} · {room.participant_count || 1} in room
                  </div>
                </div>

                <div className="rooms-row-right">
                  <span className="rooms-live-badge">
                    {joiningRoomId === room.id ? 'JOINING...' : 'LIVE'}
                  </span>
                </div>
              </button>
            ))}
          </section>
        )}

        {showNotFound && (
          <div className="rooms-not-found">Room not found.</div>
        )}

        {/* Preserved TEST 1-5 Rooms */}
        {filteredTestRooms.length > 0 && (
          <section className="rooms-list" aria-label="Rooms list">
            {filteredTestRooms.map((room) => (
              <button
                key={room.id}
                type="button"
                className="rooms-row"
                onClick={() => openLegacyRoom(room)}
              >
                <div className="rooms-row-avatar-wrap">
                  <img src={room.avatar} alt={room.name} className="rooms-row-avatar" />
                  {room.online && <span className="rooms-online-dot" aria-hidden="true" />}
                </div>

                <div className="rooms-row-body">
                  <div className="rooms-row-name">{room.name}</div>
                  <div className="rooms-row-preview">{room.preview}</div>
                </div>

                <div className="rooms-row-right">
                  <span className="rooms-row-time">{room.time}</span>
                  {room.unread > 0 && (
                    <span className="rooms-unread-badge">{room.unread}</span>
                  )}
                </div>
              </button>
            ))}
          </section>
        )}
      </div>

      {/* Private Room Approval Gate */}
      {privateGate && (
        <div className="rooms-create-backdrop" onClick={() => setPrivateGate(null)} role="presentation">
          <div className="rooms-create-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <div className="rooms-create-header">
              <h2>{privateGate.room.name}</h2>
              <button type="button" className="rooms-create-cancel" onClick={() => setPrivateGate(null)}>
                Close
              </button>
            </div>
            <p className="rooms-private-sub">
              Private Room · ID {privateGate.room.room_code} · Host @{privateGate.room.host_username}
            </p>
            {privateGate.status === 'pending' ? (
              <div className="rooms-private-status">Waiting for host approval.</div>
            ) : privateGate.status === 'denied' ? (
              <div className="rooms-private-status is-denied">
                Your request to join the room has been denied.
              </div>
            ) : (
              <button
                type="button"
                className="rooms-create-submit"
                onClick={async () => {
                  triggerLightHaptic();
                  try {
                    await requestPrivateRoomJoin(
                      privateGate.room.id,
                      [privateGate.room.host_id],
                      currentUser?.username
                    );
                    setPrivateGate((prev) => (prev ? { ...prev, status: 'pending' } : prev));
                  } catch (err) {
                    showToast(err?.message || 'Could not send join request.');
                  }
                }}
              >
                Request to Join
              </button>
            )}
          </div>
        </div>
      )}

      {/* Create Room Modal (Room Name + Public/Private Visibility) */}
      {createOpen && (
        <div className="rooms-create-backdrop" onClick={() => setCreateOpen(false)} role="presentation">
          <form className="rooms-create-sheet" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateRoom}>
            <div className="sheet-handle" />
            <div className="rooms-create-header">
              <h2>Create Room</h2>
              <button type="button" className="rooms-create-cancel" onClick={() => setCreateOpen(false)}>
                Cancel
              </button>
            </div>
            <label className="rooms-create-label">
              <span>Room Name</span>
              <input
                type="text"
                className="rooms-create-input"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="Enter room name"
                autoFocus
              />
            </label>
            <div className="rooms-create-label">
              <span>Room Visibility</span>
              <div className="rooms-vis-segmented" role="radiogroup" aria-label="Room Visibility">
                <button
                  type="button"
                  role="radio"
                  aria-checked={roomVisibility === 'public'}
                  className={`rooms-vis-btn ${roomVisibility === 'public' ? 'active' : ''}`}
                  onClick={() => setRoomVisibility('public')}
                >
                  Public
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={roomVisibility === 'private'}
                  className={`rooms-vis-btn ${roomVisibility === 'private' ? 'active' : ''}`}
                  onClick={() => setRoomVisibility('private')}
                >
                  Private
                </button>
              </div>
            </div>
            {createError && <p className="rooms-search-error">{createError}</p>}
            <button
              type="submit"
              className="rooms-create-submit"
              disabled={!roomName.trim() || creatingRoom}
            >
              {creatingRoom ? 'Creating...' : 'Create Room'}
            </button>
          </form>
        </div>
      )}

      {callState.active_session && callMinimized && (
        <PrivateCallScreen
          session={callState.active_session}
          myUserId={currentUser?.id}
          minimized
          onToggleMinimize={(min) => setCallMinimized(min)}
          onCallEnded={handleCallEnded}
        />
      )}

      {switchCallConfirmRoom && (
        <div
          className="rooms-create-backdrop"
          onClick={() => setSwitchCallConfirmRoom(null)}
          role="presentation"
        >
          <div className="rooms-create-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <div className="rooms-create-header">
              <h2>Active Voice Call</h2>
              <button
                type="button"
                className="rooms-create-cancel"
                onClick={() => setSwitchCallConfirmRoom(null)}
              >
                Cancel
              </button>
            </div>
            <p className="rooms-search-error" style={{ color: 'rgba(255,255,255,0.8)', marginBottom: 14 }}>
              You are currently in a private voice call. End the call to join &ldquo;{switchCallConfirmRoom.name}&rdquo;?
            </p>
            <button
              type="button"
              className="rooms-create-submit"
              onClick={() => {
                const target = switchCallConfirmRoom;
                setSwitchCallConfirmRoom(null);
                handleOpenLiveRoom(target, true);
              }}
            >
              End Call &amp; Join Room
            </button>
          </div>
        </div>
      )}

      <BottomNav tabs={tabs} activeTab={activeTab} onSelectTab={onSelectTab} />
    </div>
  );
}
