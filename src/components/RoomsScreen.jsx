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
  getCachedPublicAudioRooms,
  getMyAudioRoomNotifications,
  listPublicAudioRooms,
  moderateRoomParticipant,
  requestPrivateRoomJoin,
  requestToSpeak,
  resolvePrivateRoomJoin,
  resolveSpeakerRequest,
  searchAudioRooms,
  subscribeRoomsLobbyEvents,
  subscribeUserRoomNotifications,
} from '../services/audioRoomsService';
import {
  persistentAudioSessionManager,
  SESSION_STATES,
  SESSION_TYPES,
  usePersistentAudioSession,
} from '../services/persistentAudioSessionManager';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/nativeBridge';
import avatarDefault from '../assets/avatar-default.jpg';

const CLUBHOUSE_REACTIONS = ['👏', '🔥', '❤️', '🙌'];

function RoomListSkeleton() {
  return (
    <div className="rooms-skeleton-stack" aria-hidden="true">
      {[1, 2, 3].map((i) => (
        <div key={i} className="cr-lobby-card is-skeleton">
          <div className="cr-skel-line is-sm" />
          <div className="cr-skel-line is-lg" />
          <div className="cr-skel-avatars">
            <span className="cr-skel-circle" />
            <span className="cr-skel-circle" />
            <span className="cr-skel-circle" />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function RoomsScreen({
  currentUser,
  tabs,
  activeTab,
  onSelectTab,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [livePublicRooms, setLivePublicRooms] = useState(
    () => getCachedPublicAudioRooms() || []
  );
  const [roomsHydrated, setRoomsHydrated] = useState(() =>
    Array.isArray(getCachedPublicAudioRooms())
  );
  const [joiningRoomId, setJoiningRoomId] = useState(null);
  const [searchResults, setSearchResults] = useState(null);
  const [searchingRemote, setSearchingRemote] = useState(false);
  const [searchError, setSearchError] = useState('');

  // Create Room sheet state
  const [createOpen, setCreateOpen] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [roomVisibility, setRoomVisibility] = useState('public');
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [createError, setCreateError] = useState('');

  // Private room gate & active-call switch confirm
  const [privateGate, setPrivateGate] = useState(null); // { room, status: 'idle'|'pending'|'denied', requestedAtMs? }
  const privateGateRef = useRef(null);
  privateGateRef.current = privateGate;
  const [switchCallConfirmRoom, setSwitchCallConfirmRoom] = useState(null);

  // Persistent Audio Room session (owned globally so navigation keeps live audio running)
  const persistentSession = usePersistentAudioSession();
  const isRoomSession =
    persistentSession.sessionType === SESSION_TYPES.PUBLIC_ROOM ||
    persistentSession.sessionType === SESSION_TYPES.PRIVATE_ROOM;
  const liveRoomId = isRoomSession ? persistentSession.roomId : null;
  const liveState = isRoomSession ? persistentSession.roomData : null;
  const micActive = isRoomSession ? !persistentSession.micMuted : false;
  const playbackMuted = isRoomSession ? persistentSession.playbackMuted : false;
  const audioRoute = isRoomSession ? persistentSession.speakerState || 'speaker' : 'speaker';

  const [roomToast, setRoomToast] = useState('');
  const [optimisticHandRaised, setOptimisticHandRaised] = useState(false);
  const [roomChatOpen, setRoomChatOpen] = useState(false);
  const [roomChatDraft, setRoomChatDraft] = useState('');
  const [lastReadChatCount, setLastReadChatCount] = useState(0);
  const [profileDrawerUserId, setProfileDrawerUserId] = useState(null);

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
  const chatScrollRef = useRef(null);

  const showToast = useCallback((msg) => {
    if (!msg) return;
    setRoomToast(msg);
    setTimeout(() => {
      setRoomToast((prev) => (prev === msg ? '' : prev));
    }, 2600);
  }, []);

  const refreshPublicRooms = useCallback(async ({ force = false } = {}) => {
    const list = await listPublicAudioRooms({ force });
    setLivePublicRooms(list);
    setRoomsHydrated(true);
  }, []);

  // Load live rooms immediately + subscribe to real-time global lobby updates (<5ms via WebSocket)
  useEffect(() => {
    refreshPublicRooms();
    const unsubLobby = subscribeRoomsLobbyEvents(() => {
      refreshPublicRooms({ force: true });
    });
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      refreshPublicRooms();
    }, 25000);
    return () => {
      unsubLobby();
      clearInterval(timer);
    };
  }, [refreshPublicRooms]);

  // Remote search (180ms debounce) for exact 8-digit private Room ID or backend match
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
        }
      } finally {
        if (!cancelled) setSearchingRemote(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery]);

  const enterApprovedPrivateRoom = useCallback(
    async (roomId, roomPreview = null) => {
      if (!roomId || !currentUser?.id) return;
      setPrivateGate(null);
      try {
        const res = await persistentAudioSessionManager.joinRoomSession({
          roomId,
          userId: currentUser.id,
          roomPreview,
          currentUser,
        });
        if (res?.requiresConfirmation === 'ACTIVE_CALL') {
          setSwitchCallConfirmRoom(roomPreview || { id: roomId, visibility: 'private' });
        }
      } catch (err) {
        showToast(err?.message || 'Unable to join room.');
      }
    },
    [currentUser, showToast]
  );

  // Real-time notifications for private room join approvals
  useEffect(() => {
    if (!currentUser?.id) return undefined;
    return subscribeUserRoomNotifications(currentUser.id, (notif) => {
      if (notif?.message) showToast(notif.message);
      if (notif?.type === 'join_accepted' && notif.roomId) {
        const preview =
          privateGateRef.current?.room?.id === notif.roomId ? privateGateRef.current.room : null;
        enterApprovedPrivateRoom(notif.roomId, preview);
      } else if (notif?.type === 'join_denied') {
        setPrivateGate((prev) => (prev ? { ...prev, status: 'denied' } : prev));
      } else if (notif?.type === 'room_ended' || notif?.type === 'remove_participant') {
        refreshPublicRooms({ force: true });
      }
    });
  }, [currentUser, showToast, refreshPublicRooms, enterApprovedPrivateRoom]);

  // Safety-net fallback poll while waiting in privateGate so a dropped WebSocket frame still auto-enters the guest
  const pendingPrivateRoomId =
    privateGate?.status === 'pending' ? privateGate?.room?.id || '' : '';
  const pendingPrivateRequestedAt = privateGate?.requestedAtMs || 0;
  useEffect(() => {
    if (!pendingPrivateRoomId || !currentUser?.id) return undefined;
    let cancelled = false;
    let checking = false;

    const checkApproval = async () => {
      if (cancelled || checking) return;
      checking = true;
      try {
        const notifs = await getMyAudioRoomNotifications();
        if (cancelled || !Array.isArray(notifs)) return;
        const minTs = pendingPrivateRequestedAt ? pendingPrivateRequestedAt - 30000 : 0;
        const match = notifs.find(
          (n) =>
            n?.room_id === pendingPrivateRoomId &&
            (n?.type === 'join_accepted' || n?.type === 'join_denied') &&
            (!n?.created_at || Date.parse(n.created_at) >= minTs)
        );
        if (!match) return;
        if (match.type === 'join_accepted') {
          if (match.message) showToast(match.message);
          const preview =
            privateGateRef.current?.room?.id === pendingPrivateRoomId
              ? privateGateRef.current.room
              : null;
          enterApprovedPrivateRoom(pendingPrivateRoomId, preview);
        } else if (match.type === 'join_denied') {
          setPrivateGate((prev) => (prev ? { ...prev, status: 'denied' } : prev));
        }
      } catch {
        // Ignore transient poll errors; next tick retries
      } finally {
        checking = false;
      }
    };

    const timer = setInterval(checkApproval, 2200);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    pendingPrivateRoomId,
    pendingPrivateRequestedAt,
    currentUser?.id,
    showToast,
    enterApprovedPrivateRoom,
  ]);

  // Clear local optimistic hand-raise when authoritative state changes or user joins/leaves stage
  useEffect(() => {
    setOptimisticHandRaised(false);
  }, [liveRoomId, liveState?.my_role, liveState?.my_speaker_request?.status]);

  // Auto-scroll live room chat sheet when opened or message arrives
  const roomChatList = persistentSession.chatMessages || [];
  useEffect(() => {
    if (roomChatOpen) {
      setLastReadChatCount(roomChatList.length);
      if (chatScrollRef.current) {
        chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
      }
    }
  }, [roomChatOpen, roomChatList.length]);

  const unreadChatCount = roomChatOpen
    ? 0
    : Math.max(0, roomChatList.length - lastReadChatCount);

  // Minimize room pill when leaving Rooms tab so live audio keeps playing smoothly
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

  const syncPrivateCallState = useCallback(async () => {
    if (!currentUser?.id) return;
    const next = await getMyPrivateCallState();
    setCallState(next);
    if (next?.active_session) {
      setProfileDrawerUserId(null);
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
      const delayMs = pollFastRef.current ? 4000 : 15000;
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

  useEffect(() => {
    if (!needsCountdownTick) return undefined;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [needsCountdownTick]);

  // 0ms client-side instant filter + merge remote results (catches private 8-digit code rooms)
  const displayedPublicRooms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return livePublicRooms;
    const localFiltered = livePublicRooms.filter(
      (r) =>
        (r.name || '').toLowerCase().includes(q) ||
        String(r.room_code || '').toLowerCase().includes(q) ||
        (r.host_username || '').toLowerCase().includes(q) ||
        (r.host_name || '').toLowerCase().includes(q)
    );
    if (!Array.isArray(searchResults) || searchResults.length === 0) {
      return localFiltered;
    }
    const merged = [...searchResults];
    const seen = new Set(merged.map((r) => r.id));
    for (const r of localFiltered) {
      if (!seen.has(r.id)) merged.push(r);
    }
    return merged;
  }, [searchQuery, searchResults, livePublicRooms]);

  const activeDrawerParticipant = useMemo(() => {
    if (!profileDrawerUserId) return null;
    return (
      (liveState?.participants || []).find((p) => p.user_id === profileDrawerUserId) || null
    );
  }, [profileDrawerUserId, liveState?.participants]);

  const handleOpenLiveRoom = async (room, forceEndCall = false) => {
    triggerLightHaptic();
    if (!room?.id || joiningRoomId === room.id) return;
    if (room.status === 'ended') {
      showToast('This room has ended.');
      refreshPublicRooms({ force: true });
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
        console.warn('[RoomsScreen] join room failed:', err);
        showToast(err?.message || 'Unable to join room.');
        refreshPublicRooms({ force: true });
      }
    } finally {
      setJoiningRoomId((prev) => (prev === room.id ? null : prev));
    }
  };

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    const name = roomName.trim();
    const vis = roomVisibility;
    if (!name || creatingRoom) return;
    triggerLightHaptic();
    // 0ms instant close + straight onto the live Clubhouse Stage
    setRoomName('');
    setRoomVisibility('public');
    setCreateError('');
    setCreateOpen(false);
    persistentAudioSessionManager
      .createAndEnterRoom({
        name,
        visibility: vis,
        currentUser,
        forceEndCall: true,
      })
      .then((res) => {
        if (!res?.ok || !res.created) return;
        triggerSuccessHaptic();
        if (vis !== 'private') {
          const created = res.created;
          setRoomsHydrated(true);
          setLivePublicRooms((prev) => [
            {
              ...created,
              host_name: currentUser?.fullName || currentUser?.name || 'You',
              host_username: currentUser?.username || 'you',
              host_avatar: currentUser?.avatar || '',
              participant_count: 1,
              speakers_count: 1,
              speakers_preview: [
                {
                  user_id: currentUser?.id,
                  role: 'host',
                  is_muted: true,
                  full_name: currentUser?.fullName || currentUser?.name || 'You',
                  username: currentUser?.username || 'you',
                  avatar_url: currentUser?.avatar || '',
                },
              ],
            },
            ...prev.filter((r) => r.id !== created.id),
          ]);
        }
      })
      .catch((err) => {
        console.warn('[RoomsScreen] create room failed:', err);
        showToast(err?.message || 'Could not start room. Please try again.');
        refreshPublicRooms({ force: true });
      });
  };

  const handleToggleLiveMic = () => {
    if (!liveRoomId || !liveState) return;
    triggerLightHaptic();
    if (liveState.my_role === 'listener') {
      showToast('Listeners cannot unmute. Raise your hand to speak.');
      return;
    }
    // 0ms optimistic toggle inside persistentAudioSessionManager
    persistentAudioSessionManager.toggleMic().catch(() => {});
  };

  const handleLeaveLiveRoom = () => {
    if (!liveRoomId) return;
    triggerLightHaptic();
    persistentAudioSessionManager.requestLeaveRoom().then((res) => {
      if (!res?.requiresHostAction) {
        refreshPublicRooms({ force: true });
      }
    });
  };

  const handleEndLiveRoom = () => {
    if (!liveRoomId) return;
    triggerLightHaptic();
    setRoomChatOpen(false);
    setProfileDrawerUserId(null);
    persistentAudioSessionManager.endRoomForEveryone().then(() => {
      refreshPublicRooms({ force: true });
    });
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

  const roomsSwipeHandlers = useHorizontalSwipe({
    disabled: Boolean(
      liveRoomId ||
        createOpen ||
        privateGate ||
        switchCallConfirmRoom ||
        profileDrawerUserId ||
        callState.incoming_request ||
        callState.outgoing_request ||
        callState.active_session
    ),
    onSwipeLeft: () => {
      triggerLightHaptic();
      onSelectTab?.('home');
    },
  });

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
  // 1. LIVE CLUBHOUSE REAL-TIME AUDIO ROOM VIEW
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
    const raisedUserIds = new Set(speakerRequests.map((sr) => sr.user_id));
    const mySpeakerReq = liveState.my_speaker_request;
    const myPendingSpeak =
      optimisticHandRaised ||
      (mySpeakerReq?.status === 'pending' &&
        new Date(mySpeakerReq.expires_at).getTime() > nowTick);
    const isConnecting =
      persistentSession.connectionState === SESSION_STATES.CONNECTING;
    const isReconnecting =
      persistentSession.connectionState === SESSION_STATES.RECONNECTING;
    const reactions = persistentSession.reactions || [];

    return (
      <div className="cr-screen">
        <header className="cr-topbar">
          <button
            type="button"
            className="cr-minimize-chip"
            onClick={() => {
              triggerLightHaptic();
              persistentAudioSessionManager.setMinimized(true);
            }}
            aria-label="All rooms (keep listening)"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 9L12 15L18 9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>All rooms</span>
          </button>

          <div className="cr-room-meta-pill">
            <span className={`cr-room-live-dot ${isReconnecting ? 'is-warn' : ''}`} />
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
              #{room.room_code}
            </button>
          </div>

          {myRole === 'host' ? (
            <button
              type="button"
              className="cr-end-top-btn"
              onClick={handleEndLiveRoom}
              aria-label="End room for everyone"
            >
              End
            </button>
          ) : (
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
          )}
        </header>

        <div className="cr-status-strip">
          <span>
            {isReconnecting
              ? 'Reconnecting audio...'
              : isConnecting
                ? 'Joining audio stage...'
                : `${participants.length} in room · ${room.visibility === 'private' ? 'Private' : 'Public'}`}
          </span>
        </div>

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
                  Private call invite (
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
                          ? 'Transfer Host or End Room before starting a private call.'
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
                  onClick={() => {
                    triggerLightHaptic();
                    respondPrivateCallRequest(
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

        {/* Raised Hands & Private Join Moderation Requests */}
        {isMod && (joinRequests.length > 0 || speakerRequests.length > 0) && (
          <div className="cr-mod-banner-stack">
            {joinRequests.map((jr) => (
              <div key={jr.id} className="cr-mod-banner">
                <span className="cr-mod-banner-text">
                  @{jr.username} wants to enter this private room
                </span>
                <div className="cr-mod-banner-actions">
                  <button
                    type="button"
                    className="cr-mod-btn accept"
                    onClick={() => {
                      triggerLightHaptic();
                      resolvePrivateRoomJoin(jr.id, 'accepted', room.id, jr.user_id).then(() =>
                        persistentAudioSessionManager.syncRoomState()
                      );
                    }}
                  >
                    Allow
                  </button>
                  <button
                    type="button"
                    className="cr-mod-btn decline"
                    onClick={() => {
                      triggerLightHaptic();
                      resolvePrivateRoomJoin(jr.id, 'denied', room.id, jr.user_id).then(() =>
                        persistentAudioSessionManager.syncRoomState()
                      );
                    }}
                  >
                    Ignore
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
                    ✋ @{sr.username} raised hand ({secsLeft}s)
                  </span>
                  <div className="cr-mod-banner-actions">
                    <button
                      type="button"
                      className="cr-mod-btn accept"
                      onClick={() => {
                        triggerLightHaptic();
                        persistentAudioSessionManager.applyOptimisticSpeakerDecision(
                          sr.id,
                          sr.user_id,
                          'accepted'
                        );
                        resolveSpeakerRequest(sr.id, 'accepted', room.id, sr.user_id).catch(() =>
                          persistentAudioSessionManager.syncRoomState()
                        );
                      }}
                    >
                      Invite
                    </button>
                    <button
                      type="button"
                      className="cr-mod-btn decline"
                      onClick={() => {
                        triggerLightHaptic();
                        persistentAudioSessionManager.applyOptimisticSpeakerDecision(
                          sr.id,
                          sr.user_id,
                          'denied'
                        );
                        resolveSpeakerRequest(sr.id, 'denied', room.id, sr.user_id).catch(() =>
                          persistentAudioSessionManager.syncRoomState()
                        );
                      }}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Clubhouse Stage & Audience Scroll */}
        <div className="cr-scroll">
          <div className="cr-section-header">
            <span className="cr-section-title">Stage · {stageUsers.length}</span>
          </div>
          <div className="cr-stage-grid">
            {stageUsers.map((person) => {
              const speaking = !person.is_muted && Boolean(person.is_speaking);
              const isHost = person.role === 'host';
              const isAdmin = person.role === 'admin';
              const firstName =
                (person.full_name || person.username || 'Speaker').split(' ')[0];
              return (
                <button
                  key={person.user_id}
                  type="button"
                  className="cr-stage-tile"
                  onClick={() => {
                    triggerLightHaptic();
                    setProfileDrawerUserId(person.user_id);
                  }}
                >
                  <div className={`cr-stage-avatar-ring ${speaking ? 'is-speaking' : ''}`}>
                    <img
                      src={person.avatar_url || avatarDefault}
                      alt={person.full_name}
                      className="cr-stage-avatar"
                    />
                    {person.is_muted && (
                      <span className="cr-stage-mic-badge" aria-label="Muted">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                          <path d="M9 5V11C9 12.66 10.34 14 12 14C13.66 14 15 12.66 15 11V5C15 3.34 13.66 2 12 2C10.34 2 9 3.34 9 5Z" stroke="#FFFFFF" strokeWidth="2" />
                          <path d="M4 4L20 20" stroke="#F87171" strokeWidth="2.2" strokeLinecap="round" />
                        </svg>
                      </span>
                    )}
                  </div>
                  <div className="cr-stage-name-row">
                    {(isHost || isAdmin) && (
                      <span className={`cr-club-star ${isHost ? 'is-host' : 'is-mod'}`} title={isHost ? 'Host' : 'Moderator'}>
                        ★
                      </span>
                    )}
                    <span className="cr-stage-name">{firstName}</span>
                  </div>
                  <span className="cr-stage-handle">@{person.username}</span>
                </button>
              );
            })}
          </div>

          <div className="cr-section-header" style={{ marginTop: 6 }}>
            <span className="cr-section-title">Audience · {audienceUsers.length}</span>
          </div>
          {audienceUsers.length === 0 ? (
            <div className="cr-audience-empty">
              Others who join as listeners will appear here. Share ID <strong>#{room.room_code}</strong> to invite.
            </div>
          ) : (
            <div className="cr-members-grid">
              {audienceUsers.map((person) => {
                const handUp = raisedUserIds.has(person.user_id);
                return (
                  <button
                    key={person.user_id}
                    type="button"
                    className="cr-member-item cr-member-btn"
                    onClick={() => {
                      triggerLightHaptic();
                      setProfileDrawerUserId(person.user_id);
                    }}
                  >
                    <div className="cr-member-avatar-wrap">
                      <img
                        src={person.avatar_url || avatarDefault}
                        alt={person.full_name}
                        className="cr-member-avatar"
                      />
                      {handUp && (
                        <span className="cr-hand-badge" aria-label="Hand raised">
                          ✋
                        </span>
                      )}
                    </div>
                    <span className="cr-member-name">@{person.username}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Ephemeral Floating Clubhouse Reactions */}
        {reactions.length > 0 && (
          <div className="cr-reactions-float" aria-hidden="true">
            {reactions.map((r) => (
              <span key={r.id} className="cr-reaction-chip">
                {r.emoji} <em>@{r.username}</em>
              </span>
            ))}
          </div>
        )}

        {/* Clubhouse Bottom Action Dock */}
        <div className="cr-club-dock">
          <button
            type="button"
            className="cr-leave-quiet-btn"
            onClick={handleLeaveLiveRoom}
            aria-label="Leave quietly"
          >
            <span aria-hidden="true">✌</span>
            <span>Leave</span>
            <span className="cr-leave-extra"> quietly</span>
          </button>

          <div className="cr-dock-right">
            <button
              type="button"
              className="cr-dock-icon-btn"
              onClick={() => {
                triggerLightHaptic();
                persistentAudioSessionManager.cycleAudioRoute();
              }}
              aria-label={`Audio output: ${audioRoute}`}
              title={`Output: ${audioRoute}`}
            >
              {audioRoute === 'bluetooth' ? 'BT' : audioRoute === 'speaker' ? '🔊' : '🎧'}
            </button>

            <button
              type="button"
              className="cr-dock-icon-btn"
              onClick={() => {
                triggerLightHaptic();
                setRoomChatOpen(true);
              }}
              aria-label="Open live room chat"
            >
              💬
              {unreadChatCount > 0 && (
                <span className="cr-dock-badge">{unreadChatCount}</span>
              )}
            </button>

            <button
              type="button"
              className="cr-dock-icon-btn"
              onClick={() => {
                triggerLightHaptic();
                const emoji =
                  CLUBHOUSE_REACTIONS[Math.floor(Math.random() * CLUBHOUSE_REACTIONS.length)];
                persistentAudioSessionManager.sendRoomReaction(emoji, currentUser);
              }}
              aria-label="Send reaction"
            >
              👏
            </button>

            {isStage ? (
              <button
                type="button"
                className={`cr-mic-primary-btn ${micActive ? 'is-live' : 'is-muted'}`}
                onClick={handleToggleLiveMic}
                aria-label={micActive ? 'Mute microphone' : 'Unmute microphone'}
              >
                {micActive ? '🎤 Mic On' : '🔇 Muted'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="cr-dock-icon-btn"
                  onClick={() => {
                    triggerLightHaptic();
                    persistentAudioSessionManager.togglePlaybackMuted();
                  }}
                  aria-label={playbackMuted ? 'Unmute room audio' : 'Mute room audio'}
                  title={playbackMuted ? 'Room Audio Muted' : 'Listening'}
                >
                  {playbackMuted ? '🔇' : '🔈'}
                </button>
                <button
                  type="button"
                  className={`cr-raise-primary-btn ${myPendingSpeak ? 'is-pending' : ''}`}
                  disabled={myPendingSpeak}
                  onClick={() => {
                    triggerLightHaptic();
                    setOptimisticHandRaised(true);
                    const modIds = stageUsers
                      .filter((p) => p.role === 'host' || p.role === 'admin')
                      .map((p) => p.user_id);
                    requestToSpeak(room.id, modIds, currentUser?.username)
                      .then(() => persistentAudioSessionManager.syncRoomState())
                      .catch((err) => {
                        setOptimisticHandRaised(false);
                        showToast(err?.message || 'Could not raise hand.');
                      });
                  }}
                >
                  {myPendingSpeak ? '✋ Hand Raised' : '✋ Raise Hand'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Live WebSocket Room Chat Sheet */}
        {roomChatOpen && (
          <div className="cr-chat-backdrop" onClick={() => setRoomChatOpen(false)} role="presentation">
            <div className="cr-chat-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="sheet-handle" />
              <div className="cr-chat-header">
                <span>{room.name} · Live Chat</span>
                <button type="button" className="cr-chat-close" onClick={() => setRoomChatOpen(false)}>
                  Close
                </button>
              </div>
              <div ref={chatScrollRef} className="cr-chat-messages">
                {roomChatList.length === 0 ? (
                  <p className="cr-chat-empty">Say hello to everyone in the room...</p>
                ) : (
                  roomChatList.map((msg) => {
                    const isMe = msg.userId === currentUser?.id;
                    return (
                      <div key={msg.id} className={`cr-chat-bubble ${isMe ? 'is-me' : ''}`}>
                        <strong>@{msg.username}: </strong>
                        <span>{msg.text}</span>
                      </div>
                    );
                  })
                )}
              </div>
              <form
                className="cr-chat-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const txt = roomChatDraft.trim();
                  if (!txt) return;
                  triggerLightHaptic();
                  setRoomChatDraft('');
                  persistentAudioSessionManager.sendRoomChatMessage(txt, currentUser);
                }}
              >
                <input
                  type="text"
                  className="cr-chat-input"
                  value={roomChatDraft}
                  onChange={(e) => setRoomChatDraft(e.target.value)}
                  placeholder="Message the room..."
                  autoFocus
                />
                <button type="submit" className="cr-chat-send">
                  Send
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Participant Profile & 1-Tap Moderation Drawer */}
        {activeDrawerParticipant && (
          <ParticipantProfileDrawer
            roomId={room.id}
            participant={activeDrawerParticipant}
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
                  showToast('Transfer Host or End Room before starting a private call.');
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
              triggerLightHaptic();
              setProfileDrawerUserId(null);
              persistentAudioSessionManager.applyOptimisticModeration(target.user_id, act);
              moderateRoomParticipant(room.id, target.user_id, act)
                .then(() => persistentAudioSessionManager.syncRoomState())
                .catch((err) => {
                  showToast(err?.message || 'Action failed');
                  persistentAudioSessionManager.syncRoomState();
                });
            }}
            onClose={() => setProfileDrawerUserId(null)}
          />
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
                Make someone else Host before leaving, or end the room for everyone.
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
                        refreshPublicRooms({ force: true });
                      }}
                    >
                      Make @{candidate.username} Host &amp; Leave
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
  // 2. CLUBHOUSE ROOMS LOBBY (Instant Cached List + Live WebSocket Updates)
  // =========================================================================
  const hasRemoteResults = displayedPublicRooms.length > 0;
  const showNotFound =
    Boolean(searchQuery.trim()) && !searchingRemote && !hasRemoteResults;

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

  const ptrVisible = pullDistance > 0 || isRefreshingRooms;
  const pullProgress = Math.min(1, pullDistance / PULL_THRESHOLD);
  const arcCircumference = 2 * Math.PI * 12;
  const arcDashOffset = isRefreshingRooms
    ? arcCircumference * 0.28
    : arcCircumference * (1 - pullProgress * 0.85);

  return (
    <div className="rooms-screen" {...roomsSwipeHandlers}>
      {roomToast && (
        <div className="feed-toast" role="status" aria-live="polite">
          {roomToast}
        </div>
      )}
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
                Return to Room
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
              <span className="rooms-welcome">
                {livePublicRooms.length > 0
                  ? `${livePublicRooms.length} live ${livePublicRooms.length === 1 ? 'room' : 'rooms'} now`
                  : 'Live Audio Hallway'}
              </span>
              <h1 className="rooms-heading">Rooms</h1>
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
            aria-label="Start a room"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 5V19M5 12H19" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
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
            placeholder="Search room name, host, or 8-digit ID"
          />
          {searchQuery && (
            <button
              type="button"
              className="rooms-search-clear"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
            >
              ✕
            </button>
          )}
        </label>

        {searchError && <p className="rooms-search-error">{searchError}</p>}

        {/* Live Clubhouse Room Cards */}
        {!roomsHydrated && livePublicRooms.length === 0 ? (
          <RoomListSkeleton />
        ) : displayedPublicRooms.length > 0 ? (
          <section className="rooms-lobby-cards" aria-label="Live Audio Rooms">
            <div className="rooms-lobby-section-bar">
              <h2 className="rooms-section-label">
                {searchQuery.trim() ? 'Matching Rooms' : 'Happening Now'}
              </h2>
              <span className="rooms-live-counter">
                <i /> Real-time
              </span>
            </div>

            {displayedPublicRooms.map((room) => {
              const speakers =
                Array.isArray(room.speakers_preview) && room.speakers_preview.length > 0
                  ? room.speakers_preview
                  : [
                      {
                        user_id: room.host_id,
                        full_name: room.host_name || 'Host',
                        username: room.host_username || 'host',
                        avatar_url: room.host_avatar || avatarDefault,
                      },
                    ];
              const totalCount = room.participant_count || speakers.length || 1;
              const stageCount = room.speakers_count || speakers.length || 1;
              const isJoining = joiningRoomId === room.id;

              return (
                <button
                  key={room.id}
                  type="button"
                  className="cr-lobby-card"
                  onClick={() => handleOpenLiveRoom(room)}
                >
                  <div className="cr-lobby-card-top">
                    <span className={`cr-lobby-live-tag ${room.visibility === 'private' ? 'is-private' : ''}`}>
                      <i /> {room.visibility === 'private' ? 'PRIVATE' : 'LIVE'}
                    </span>
                    <span className="cr-lobby-code">ID {room.room_code}</span>
                  </div>

                  <h3 className="cr-lobby-title">{room.name}</h3>

                  <div className="cr-lobby-speakers-row">
                    <div className="cr-lobby-avatars-stack">
                      {speakers.slice(0, 3).map((sp) => (
                        <img
                          key={sp.user_id || sp.username}
                          src={sp.avatar_url || avatarDefault}
                          alt={sp.full_name || sp.username}
                          className="cr-lobby-speaker-avatar"
                          loading="lazy"
                          decoding="async"
                        />
                      ))}
                    </div>
                    <div className="cr-lobby-speakers-names">
                      {speakers.slice(0, 3).map((sp) => (
                        <div key={sp.user_id || sp.username} className="cr-lobby-speaker-line">
                          <span>{sp.full_name || `@${sp.username}`}</span>
                          <span className="cr-lobby-speech-dot" aria-hidden="true">💬</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="cr-lobby-card-foot">
                    <span className="cr-lobby-counts">
                      {totalCount} listening · {stageCount} on stage
                    </span>
                    <span className="cr-lobby-join-pill">
                      {isJoining ? 'Joining...' : 'Join Room'}
                    </span>
                  </div>
                </button>
              );
            })}
          </section>
        ) : showNotFound ? (
          <div className="rooms-empty-card">
            <div className="rooms-empty-title">No matching room found</div>
            <p className="rooms-empty-desc">
              Try another name or enter a host&apos;s exact 8-digit Room ID.
            </p>
          </div>
        ) : (
          <div className="rooms-empty-card">
            <div className="rooms-empty-icon" aria-hidden="true">🎙️</div>
            <h2 className="rooms-empty-title">Start a live audio room</h2>
            <p className="rooms-empty-desc">
              Launch a public Clubhouse hallway or an invite-only private voice room in one tap.
            </p>
            <button
              type="button"
              className="rooms-empty-cta"
              onClick={() => {
                triggerLightHaptic();
                setCreateError('');
                setCreateOpen(true);
              }}
            >
              + Start a Room
            </button>
          </div>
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
              <div className="rooms-private-status">Waiting for host approval...</div>
            ) : privateGate.status === 'denied' ? (
              <div className="rooms-private-status is-denied">
                Your request to join this room was declined.
              </div>
            ) : (
              <button
                type="button"
                className="rooms-create-submit"
                onClick={async () => {
                  triggerLightHaptic();
                  try {
                    const reqRes = await requestPrivateRoomJoin(
                      privateGate.room.id,
                      [privateGate.room.host_id],
                      currentUser?.username
                    );
                    if (reqRes?.status === 'accepted') {
                      await enterApprovedPrivateRoom(privateGate.room.id, privateGate.room);
                      return;
                    }
                    setPrivateGate((prev) =>
                      prev ? { ...prev, status: 'pending', requestedAtMs: Date.now() } : prev
                    );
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

      {/* Create Room Modal */}
      {createOpen && (
        <div className="rooms-create-backdrop" onClick={() => setCreateOpen(false)} role="presentation">
          <form className="rooms-create-sheet" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateRoom}>
            <div className="sheet-handle" />
            <div className="rooms-create-header">
              <h2>Start a Room</h2>
              <button type="button" className="rooms-create-cancel" onClick={() => setCreateOpen(false)}>
                Cancel
              </button>
            </div>
            <label className="rooms-create-label">
              <span>Topic / Room Name</span>
              <input
                type="text"
                className="rooms-create-input"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="e.g. Late Night Founder Lounge"
                autoFocus
              />
            </label>
            <div className="rooms-create-label">
              <span>Visibility</span>
              <div className="rooms-vis-segmented" role="radiogroup" aria-label="Room Visibility">
                <button
                  type="button"
                  role="radio"
                  aria-checked={roomVisibility === 'public'}
                  className={`rooms-vis-btn ${roomVisibility === 'public' ? 'active' : ''}`}
                  onClick={() => setRoomVisibility('public')}
                >
                  🌍 Open Public
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={roomVisibility === 'private'}
                  className={`rooms-vis-btn ${roomVisibility === 'private' ? 'active' : ''}`}
                  onClick={() => setRoomVisibility('private')}
                >
                  🔒 Closed Private
                </button>
              </div>
            </div>
            {createError && <p className="rooms-search-error">{createError}</p>}
            <button
              type="submit"
              className="rooms-create-submit"
              disabled={!roomName.trim() || creatingRoom}
            >
              {creatingRoom ? 'Starting Room...' : 'Let’s Go Live'}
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
            <p className="rooms-private-sub" style={{ marginBottom: 4 }}>
              End your active private call to join &ldquo;{switchCallConfirmRoom.name}&rdquo;?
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
