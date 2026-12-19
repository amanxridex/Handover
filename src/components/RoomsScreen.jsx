import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import BottomNav from './BottomNav';
import RoomEmojiDrawer from './RoomEmojiDrawer';
import RoomStickerFlightOverlay from './RoomStickerFlightOverlay';
import FullRoomGiftOverlay from './FullRoomGiftOverlay';
import StageSeatsWebGL from './StageSeatsWebGL';
import SyncedYouTubeStage from './SyncedYouTubeStage';
import RoomChestDrawer from './RoomChestDrawer';
import { getNextRoomChestTier } from '../data/roomChests';
import { formatDiamondCount, getRoomStickerById } from '../data/roomStickers';
import {
  buildRoomThemeVars,
  DEFAULT_ROOM_THEME_ID,
  getRoomBackgroundByUrl,
  getRoomThemeById,
  ROOM_BACKGROUNDS,
  ROOM_THEMES,
} from '../data/roomAppearance';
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
  deleteAudioRoom,
  getCachedPublicAudioRooms,
  getMyAudioRoomNotifications,
  listMyAudioRooms,
  listPublicAudioRooms,
  moderateRoomParticipant,
  requestPrivateRoomJoin,
  requestToSpeak,
  resolvePrivateRoomJoin,
  resolveSpeakerRequest,
  roomChannelName,
  searchAudioRooms,
  subscribeRoomsLobbyEvents,
  subscribeUserRoomNotifications,
  takeAudioRoomSeat,
  toggleAudioRoomFollow,
  toggleAudioRoomSeatLock,
  updateAudioRoomAppearance,
  updateAudioRoomSettings,
  uploadRoomBackgroundImage,
} from '../services/audioRoomsService';
import {
  persistentAudioSessionManager,
  SESSION_STATES,
  SESSION_TYPES,
  usePersistentAudioSession,
} from '../services/persistentAudioSessionManager';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/nativeBridge';
import avatarDefault from '../assets/avatar-default.jpg';
import { AvatarFrameOverlay, FramedCircleAvatar } from './AvatarFrameRing';
import { getCachedAvatarFrames } from '../services/profileService';
import { broadcastRealtimeEvent } from '../services/realtimeService';

function extractYouTubeVideoId(raw = '') {
  const txt = String(raw || '').trim();
  if (!txt) return '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(txt)) return txt;
  try {
    const u = new URL(txt.startsWith('http') ? txt : `https://${txt}`);
    if (u.hostname.includes('youtu.be')) {
      const id = u.pathname.replace(/^\/+/, '').split('/')[0];
      if (/^[a-zA-Z0-9_-]{11}$/.test(id)) return id;
    }
    const v = u.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
    const m = u.pathname.match(/\/(?:shorts|live|embed)\/([a-zA-Z0-9_-]{11})/);
    if (m?.[1]) return m[1];
  } catch {
    // Not a URL
  }
  return '';
}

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
  onOpenNotifications,
  onOpenUserProfile,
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
  const [emojiDrawerOpen, setEmojiDrawerOpen] = useState(false);
  const [emojiDrawerInitialTab, setEmojiDrawerInitialTab] = useState('All');
  const [roomDockDrawerOpen, setRoomDockDrawerOpen] = useState(false);
  const [appearanceTab, setAppearanceTab] = useState('backgrounds');
  const [uploadingRoomBg, setUploadingRoomBg] = useState(false);
  const bgUploadInputRef = useRef(null);
  const [roomChatDraft, setRoomChatDraft] = useState('');
  const [lastReadChatCount, setLastReadChatCount] = useState(0);
  const [profileDrawerUserId, setProfileDrawerUserId] = useState(null);
  const [seatActionModal, setSeatActionModal] = useState(null);
  const [seatActionBusy, setSeatActionBusy] = useState(false);
  const [myRoomsOpen, setMyRoomsOpen] = useState(false);
  const [myRooms, setMyRooms] = useState([]);
  const [loadingMyRooms, setLoadingMyRooms] = useState(false);
  const [reopeningRoomId, setReopeningRoomId] = useState('');
  const [roomSettingsTarget, setRoomSettingsTarget] = useState(null);
  const [roomSettingsForm, setRoomSettingsForm] = useState({
    name: '',
    bio: '',
    avatar_url: '',
    visibility: 'public',
  });
  const [roomSettingsBusy, setRoomSettingsBusy] = useState(false);
  const [uploadingRoomAvatar, setUploadingRoomAvatar] = useState(false);
  const roomAvatarInputRef = useRef(null);
  const liveRoomAvatarInputRef = useRef(null);
  const [roomFollowBusy, setRoomFollowBusy] = useState(false);
  const [optimisticFollowByRoom, setOptimisticFollowByRoom] = useState({});
  const dockPullStartYRef = useRef(null);
  const dockDraggedOpenRef = useRef(false);
  const chatSheetDragStartYRef = useRef(null);
  const dockSheetDragStartYRef = useRef(null);
  const crScreenRef = useRef(null);
  const participantTileRefs = useRef({});
  const stageWrapRef = useRef(null);
  const seatCircleRefs = useRef({});

  const [callState, setCallState] = useState({
    incoming_request: null,
    outgoing_request: null,
    active_session: null,
  });
  const [callMinimized, setCallMinimized] = useState(false);
  const [returnRoomId, setReturnRoomId] = useState(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const [myEquippedFrameId, setMyEquippedFrameId] = useState(
    () => getCachedAvatarFrames()?.equipped_frame_id || ''
  );

  const roomsScrollRef = useRef(null);
  const pullStartYRef = useRef(null);
  const pullStartXRef = useRef(null);
  const pullTriggeredHapticRef = useRef(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshingRooms, setIsRefreshingRooms] = useState(false);
  const chatScrollRef = useRef(null);

  // In-app Room YouTube Player
  const [ytOpen, setYtOpen] = useState(false);
  const [chestOpen, setChestOpen] = useState(false);
  const [chestSummary, setChestSummary] = useState({ totalDiamonds: 0, claims: [] });
  useEffect(() => {
    if (!liveRoomId || String(liveRoomId).startsWith('creating-')) return undefined;
    let active = true;
    fetch(`/api/rooms/chest?roomId=${encodeURIComponent(liveRoomId)}`)
      .then((r) => r.json())
      .then((json) => {
        if (active && json?.ok) setChestSummary(json);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [liveRoomId, persistentSession?.myDiamonds]);

  const [ytQuery, setYtQuery] = useState('');
  const [ytResults, setYtResults] = useState([]);
  const [ytLoading, setYtLoading] = useState(false);
  const [ytActiveVideo, setYtActiveVideo] = useState(null);
  const ytRoomContextRef = useRef({ isMod: false, roomId: '' });
  const ytSyncedVideo = persistentSession?.roomYouTube || null;

  useEffect(() => {
    if (ytSyncedVideo?.videoId) {
      setYtActiveVideo(ytSyncedVideo);
    } else if (ytSyncedVideo === null) {
      setYtActiveVideo(null);
    }
  }, [ytSyncedVideo]);

  const broadcastRoomYouTubeState = useCallback(
    (payload) => {
      const { isMod: canBroadcastYt, roomId: activeYtRoomId } = ytRoomContextRef.current;
      if (!canBroadcastYt || !activeYtRoomId) return;
      broadcastRealtimeEvent(roomChannelName(activeYtRoomId), 'room_sync', {
        type: 'room_youtube',
        videoId: String(payload?.videoId || ''),
        title: String(payload?.title || ''),
        isPlaying: payload?.isPlaying !== false,
        currentTime: Number(payload?.currentTime || 0),
        updatedAt: Number(payload?.updatedAt || Date.now()),
        sharedBy: currentUser?.username || 'host',
      }).catch(() => {});
    },
    [currentUser?.username]
  );

  const playRoomYouTube = useCallback(
    (videoObj) => {
      if (!videoObj?.videoId) return;
      const { isMod: canBroadcastYt, roomId: activeYtRoomId } = ytRoomContextRef.current;
      if (!canBroadcastYt || !activeYtRoomId) return;
      const nextPayload = {
        videoId: videoObj.videoId,
        title: videoObj.title || 'YouTube',
        isPlaying: true,
        currentTime: 0,
        updatedAt: Date.now(),
      };
      setYtActiveVideo(nextPayload);
      broadcastRoomYouTubeState(nextPayload);
      setYtOpen(false);
    },
    [broadcastRoomYouTubeState]
  );

  const closeRoomYouTube = useCallback(() => {
    const { isMod: canBroadcastYt, roomId: activeYtRoomId } = ytRoomContextRef.current;
    if (!canBroadcastYt || !activeYtRoomId) return;
    triggerLightHaptic();
    setYtActiveVideo(null);
    broadcastRoomYouTubeState({
      videoId: '',
      title: '',
      isPlaying: false,
      currentTime: 0,
      updatedAt: Date.now(),
    });
  }, [broadcastRoomYouTubeState]);

  const runYouTubeSearch = useCallback(async (queryText) => {
    const clean = String(queryText || '').trim() || 'trending music india';
    const directId = extractYouTubeVideoId(clean);
    if (directId) {
      playRoomYouTube({ videoId: directId, title: 'YouTube Video' });
      return;
    }
    setYtLoading(true);
    try {
      const res = await fetch(`/api/youtube/search?q=${encodeURIComponent(clean)}`);
      const data = await res.json().catch(() => null);
      if (data?.ok && Array.isArray(data.items)) {
        setYtResults(data.items);
      }
    } catch {
      // Ignore search error
    } finally {
      setYtLoading(false);
    }
  }, []);

  const openYouTubePanel = useCallback(() => {
    if (!ytRoomContextRef.current.isMod) return;
    triggerLightHaptic();
    setRoomChatOpen(false);
    setEmojiDrawerOpen(false);
    setRoomDockDrawerOpen(false);
    setYtOpen(true);
    if (ytResults.length === 0) {
      runYouTubeSearch(ytQuery || 'trending music india');
    }
  }, [ytResults.length, ytQuery, runYouTubeSearch]);

  const showToast = useCallback((msg) => {
    if (!msg) return;
    setRoomToast(msg);
    setTimeout(() => {
      setRoomToast((prev) => (prev === msg ? '' : prev));
    }, 2600);
  }, []);

  const refreshMyRooms = useCallback(async () => {
    setLoadingMyRooms(true);
    try {
      const list = await listMyAudioRooms();
      setMyRooms(Array.isArray(list) ? list : []);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    } finally {
      setLoadingMyRooms(false);
    }
  }, []);

  const handleOpenRoomLauncher = async () => {
    triggerLightHaptic();
    const list = await refreshMyRooms();
    if (list.length === 0) {
      setCreateError('');
      setCreateOpen(true);
    } else {
      setMyRoomsOpen(true);
    }
  };

  const openRoomSettingsModal = (targetRoom) => {
    if (!targetRoom) return;
    triggerLightHaptic();
    setRoomSettingsTarget(targetRoom);
    setRoomSettingsForm({
      name: targetRoom.name || '',
      bio: targetRoom.bio || '',
      avatar_url: targetRoom.avatar_url || '',
      visibility: targetRoom.visibility === 'private' ? 'private' : 'public',
    });
  };

  const handleReopenSavedRoom = async (savedRoom) => {
    if (!savedRoom?.id || reopeningRoomId) return;
    triggerLightHaptic();
    setReopeningRoomId(savedRoom.id);
    try {
      await persistentAudioSessionManager.reopenAndEnterRoom({
        room: savedRoom,
        currentUser,
        forceEndCall: true,
      });
      setMyRoomsOpen(false);
      refreshPublicRooms({ force: true });
    } catch (err) {
      if (String(err?.message || '').includes('ROOM_NOT_FOUND')) {
        setMyRooms((prev) => prev.filter((r) => r.id !== savedRoom.id));
        setLivePublicRooms((prev) => prev.filter((r) => r.id !== savedRoom.id));
        refreshMyRooms();
        refreshPublicRooms({ force: true });
      }
      showToast(err?.message || 'Unable to open room');
    } finally {
      setReopeningRoomId('');
    }
  };

  const handleQuickLiveRoomAvatarUpload = async (e, targetRoom, myRoleNow) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !targetRoom?.id || myRoleNow !== 'host') return;
    setUploadingRoomAvatar(true);
    let nextAvatarUrl = '';
    try {
      const res = await uploadRoomBackgroundImage(file, `roomavatar-${currentUser?.id || 'host'}`);
      if (res?.publicUrl) {
        nextAvatarUrl = res.publicUrl;
      }
    } catch {
      // Fallback to compact JPEG data URL
    }
    try {
      if (!nextAvatarUrl) {
        nextAvatarUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const img = new Image();
            img.onload = () => {
              const canvas = document.createElement('canvas');
              const size = 256;
              canvas.width = size;
              canvas.height = size;
              const ctx = canvas.getContext('2d');
              const minSide = Math.min(img.width, img.height);
              const sx = (img.width - minSide) / 2;
              const sy = (img.height - minSide) / 2;
              ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
              resolve(canvas.toDataURL('image/jpeg', 0.82));
            };
            img.onerror = reject;
            img.src = reader.result;
          };
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
      }
      await updateAudioRoomSettings(targetRoom.id, {
        avatar_url: nextAvatarUrl,
      });
      await Promise.all([
        refreshMyRooms(),
        refreshPublicRooms({ force: true }),
        persistentAudioSessionManager.syncRoomState(),
      ]);
      showToast('Room profile picture updated!');
    } catch (err) {
      showToast(err?.message || 'Could not update room picture');
    } finally {
      setUploadingRoomAvatar(false);
    }
  };

  const handleRoomAvatarUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingRoomAvatar(true);
    try {
      const res = await uploadRoomBackgroundImage(file, `roomavatar-${currentUser?.id || 'host'}`);
      if (res?.publicUrl) {
        setRoomSettingsForm((prev) => ({ ...prev, avatar_url: res.publicUrl }));
        showToast('Room picture uploaded! Tap Save.');
        return;
      }
    } catch {
      // Fallback to compact client-side JPEG data URL
    }
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            const size = 256;
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext('2d');
            const minSide = Math.min(img.width, img.height);
            const sx = (img.width - minSide) / 2;
            const sy = (img.height - minSide) / 2;
            ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
            resolve(canvas.toDataURL('image/jpeg', 0.82));
          };
          img.onerror = reject;
          img.src = reader.result;
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      setRoomSettingsForm((prev) => ({ ...prev, avatar_url: dataUrl }));
      showToast('Room picture ready! Tap Save.');
    } catch {
      showToast('Could not process room picture');
    } finally {
      setUploadingRoomAvatar(false);
    }
  };

  const handleSaveRoomSettings = async (e) => {
    e.preventDefault();
    if (!roomSettingsTarget?.id || roomSettingsBusy) return;
    const cleanName = roomSettingsForm.name.trim();
    if (!cleanName) {
      showToast('Room name cannot be empty.');
      return;
    }
    setRoomSettingsBusy(true);
    try {
      await updateAudioRoomSettings(roomSettingsTarget.id, {
        name: cleanName,
        bio: roomSettingsForm.bio.trim(),
        avatar_url: roomSettingsForm.avatar_url.trim(),
        visibility: roomSettingsForm.visibility,
      });
      await Promise.all([
        refreshMyRooms(),
        refreshPublicRooms({ force: true }),
        liveRoomId === roomSettingsTarget.id
          ? persistentAudioSessionManager.syncRoomState()
          : Promise.resolve(),
      ]);
      showToast('Room settings saved');
      setRoomSettingsTarget(null);
    } catch (err) {
      showToast(err?.message || 'Failed to save room settings');
    } finally {
      setRoomSettingsBusy(false);
    }
  };

  const deleteOwnedRoom = async (targetRoom) => {
    if (!targetRoom?.id || roomSettingsBusy || targetRoom.is_permanent) return;
    setRoomSettingsBusy(true);
    try {
      if (liveRoomId === targetRoom.id) {
        await persistentAudioSessionManager.endRoomForEveryone().catch(() => {});
      }
      await deleteAudioRoom(targetRoom.id);
      setMyRooms((prev) => prev.filter((r) => r.id !== targetRoom.id));
      setLivePublicRooms((prev) => prev.filter((r) => r.id !== targetRoom.id));
      await Promise.all([refreshMyRooms(), refreshPublicRooms({ force: true })]);
      showToast('Room deleted');
      if (roomSettingsTarget?.id === targetRoom.id) {
        setRoomSettingsTarget(null);
      }
    } catch (err) {
      if (String(err?.message || '').includes('ROOM_NOT_FOUND')) {
        setMyRooms((prev) => prev.filter((r) => r.id !== targetRoom.id));
        setLivePublicRooms((prev) => prev.filter((r) => r.id !== targetRoom.id));
        await Promise.all([refreshMyRooms(), refreshPublicRooms({ force: true })]);
        if (roomSettingsTarget?.id === targetRoom.id) {
          setRoomSettingsTarget(null);
        }
        showToast('Room deleted');
        return;
      }
      showToast(err?.message || 'Failed to delete room');
    } finally {
      setRoomSettingsBusy(false);
    }
  };

  const handleDeleteSavedRoom = () => deleteOwnedRoom(roomSettingsTarget);

  const renderRoomSettingsModal = () =>
    roomSettingsTarget ? (
      <div
        className="rooms-create-backdrop cr-settings-backdrop"
        onClick={() => !roomSettingsBusy && setRoomSettingsTarget(null)}
        role="presentation"
      >
        <form
          className="rooms-create-sheet"
          onClick={(e) => e.stopPropagation()}
          onSubmit={handleSaveRoomSettings}
        >
          <div className="sheet-handle" />
          <div className="rooms-create-header">
            <h2>Room Settings</h2>
            <button
              type="button"
              className="rooms-create-cancel"
              disabled={roomSettingsBusy}
              onClick={() => setRoomSettingsTarget(null)}
            >
              Cancel
            </button>
          </div>

          <div className="rooms-settings-avatar-row">
            <img
              src={roomSettingsForm.avatar_url || currentUser?.avatar || avatarDefault}
              alt="Room profile"
              className="rooms-settings-avatar-preview"
            />
            <input
              ref={roomAvatarInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleRoomAvatarUpload}
            />
            <button
              type="button"
              className="rooms-settings-avatar-btn"
              disabled={uploadingRoomAvatar || roomSettingsBusy}
              onClick={() => roomAvatarInputRef.current?.click()}
            >
              {uploadingRoomAvatar ? 'Uploading...' : 'Change Room Picture'}
            </button>
          </div>

          <label className="rooms-create-label">
            <span>Room Name</span>
            <input
              type="text"
              maxLength={60}
              value={roomSettingsForm.name}
              onChange={(e) =>
                setRoomSettingsForm((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="Room name"
              className="rooms-create-input"
            />
          </label>

          <label className="rooms-create-label">
            <span>Room Bio</span>
            <input
              type="text"
              maxLength={140}
              value={roomSettingsForm.bio}
              onChange={(e) =>
                setRoomSettingsForm((prev) => ({ ...prev, bio: e.target.value }))
              }
              placeholder="What is this room about?"
              className="rooms-create-input"
            />
          </label>

          {!roomSettingsTarget.is_permanent && (
            <div className="rooms-create-label">
              <span>Room Access</span>
              <div className="rooms-vis-segmented" role="radiogroup" aria-label="Room Access">
                <button
                  type="button"
                  role="radio"
                  aria-checked={roomSettingsForm.visibility === 'public'}
                  className={`rooms-vis-btn ${roomSettingsForm.visibility === 'public' ? 'active' : ''}`}
                  onClick={() =>
                    setRoomSettingsForm((prev) => ({ ...prev, visibility: 'public' }))
                  }
                >
                  🌍 Open Public
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={roomSettingsForm.visibility === 'private'}
                  className={`rooms-vis-btn ${roomSettingsForm.visibility === 'private' ? 'active' : ''}`}
                  onClick={() =>
                    setRoomSettingsForm((prev) => ({ ...prev, visibility: 'private' }))
                  }
                >
                  🔒 Locked Private
                </button>
              </div>
            </div>
          )}

          <button
            type="submit"
            className="rooms-create-submit"
            disabled={roomSettingsBusy || !roomSettingsForm.name.trim()}
          >
            {roomSettingsBusy ? 'Saving...' : 'Save Settings'}
          </button>

          {!roomSettingsTarget.is_permanent && (
            <button
              type="button"
              className="rooms-settings-delete-btn"
              disabled={roomSettingsBusy}
              onClick={handleDeleteSavedRoom}
            >
              Delete Room
            </button>
          )}
        </form>
      </div>
    ) : null;

  const refreshPublicRooms = useCallback(async ({ force = false } = {}) => {
    const list = await listPublicAudioRooms({ force });
    setLivePublicRooms(list);
    setRoomsHydrated(true);
  }, []);

  // Load live rooms immediately + subscribe to real-time global lobby updates (<5ms via WebSocket)
  useEffect(() => {
    refreshPublicRooms();
    const onFramesUpdate = (e) => {
      if (e?.detail && typeof e.detail === 'object') {
        setMyEquippedFrameId(String(e.detail.equipped_frame_id || ''));
      }
    };
    window.addEventListener('handover-avatar-frames-updated', onFramesUpdate);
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

  useEffect(() => {
    setRoomChatOpen(false);
    setEmojiDrawerOpen(false);
    setRoomDockDrawerOpen(false);
  }, [liveRoomId]);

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

  const hasFastCountdown = Boolean(
    (liveState?.speaker_requests?.length || 0) > 0 ||
      liveState?.my_speaker_request?.status === 'pending' ||
      callState.incoming_request ||
      callState.outgoing_request
  );
  const needsCountdownTick = Boolean(
    hasFastCountdown || livePublicRooms.some((r) => !r?.is_permanent && r?.empty_since)
  );

  useEffect(() => {
    if (!needsCountdownTick) return undefined;
    const t = setInterval(
      () => setNowTick(Date.now()),
      hasFastCountdown ? 1000 : 5000
    );
    return () => clearInterval(t);
  }, [needsCountdownTick, hasFastCountdown]);

  // 0ms client-side instant filter + merge remote results, always pinning permanent Official Support Room #1
  const displayedPublicRooms = useMemo(() => {
    const pinPermanentFirst = (list) =>
      [...list].sort((a, b) => (b?.is_permanent ? 1 : 0) - (a?.is_permanent ? 1 : 0));
    const q = searchQuery.trim().toLowerCase();
    if (!q) return pinPermanentFirst(livePublicRooms);
    const localFiltered = livePublicRooms.filter(
      (r) =>
        (r.name || '').toLowerCase().includes(q) ||
        String(r.room_code || '').toLowerCase().includes(q) ||
        (r.host_username || '').toLowerCase().includes(q) ||
        (r.host_name || '').toLowerCase().includes(q)
    );
    if (!Array.isArray(searchResults) || searchResults.length === 0) {
      return pinPermanentFirst(localFiltered);
    }
    const merged = [...searchResults];
    const seen = new Set(merged.map((r) => r.id));
    for (const r of localFiltered) {
      if (!seen.has(r.id)) merged.push(r);
    }
    return pinPermanentFirst(merged);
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

  const handleUpdateRoomAppearance = async ({ theme = null, background_url = null }) => {
    if (!liveRoomId || !liveState?.room) return;
    const role = liveState.my_role || 'listener';
    if (role !== 'host' && role !== 'admin') {
      showToast('Only host and admins can change background or theme.');
      return;
    }
    const prevTheme = liveState.room.theme || DEFAULT_ROOM_THEME_ID;
    const prevBg = liveState.room.background_url || '';
    triggerLightHaptic();
    persistentAudioSessionManager.applyOptimisticRoomAppearance({ theme, background_url });
    try {
      await updateAudioRoomAppearance(liveRoomId, { theme, background_url });
    } catch (err) {
      persistentAudioSessionManager.applyOptimisticRoomAppearance({
        theme: prevTheme,
        background_url: prevBg,
      });
      showToast(err?.message || 'Could not update room appearance.');
    }
  };

  const handleCustomRoomBgUpload = async (event) => {
    const file = event.target?.files?.[0];
    if (event.target) event.target.value = '';
    if (!file || !liveRoomId || !liveState?.room) return;
    const role = liveState.my_role || 'listener';
    if (role !== 'host' && role !== 'admin') {
      showToast('Only host and admins can add a background.');
      return;
    }
    setUploadingRoomBg(true);
    try {
      const { publicUrl } = await uploadRoomBackgroundImage(file, currentUser?.id);
      await handleUpdateRoomAppearance({ background_url: publicUrl });
      showToast('Room background updated.');
    } catch (err) {
      showToast(err?.message || 'Could not upload background image.');
    } finally {
      setUploadingRoomBg(false);
    }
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
    ytRoomContextRef.current = { isMod, roomId: room.id };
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
    const activeVipEntrance =
      reactions.find((r) => r?.kind === 'vip_entrance') || null;
    const flyingReactions = reactions.filter((r) => r?.kind !== 'vip_entrance');
    const activeStickersByTarget = new Map();
    for (const r of reactions) {
      if (r?.kind === 'sticker' && r.targetUserId) {
        activeStickersByTarget.set(r.targetUserId, r);
      }
    }

    const handleSendPaidSticker = async (sticker, targetParticipant = null) => {
      if (!sticker) return;
      const res = await persistentAudioSessionManager.sendRoomStickerWithDiamonds({
        sticker,
        currentUser,
        targetParticipant,
      });
      if (!res?.ok) {
        if (res?.error === 'INSUFFICIENT_DIAMONDS') {
          showToast(`Not enough diamonds! Need 💎 ${res.required || sticker.cost}.`);
        } else {
          showToast(res?.error || 'Could not send sticker.');
        }
      }
    };

    const liveMyDiamonds = Number.isFinite(Number(persistentSession.myDiamonds))
      ? Number(persistentSession.myDiamonds)
      : Number.isFinite(Number(currentUser?.diamonds))
        ? Number(currentUser.diamonds)
        : 10000;

    const activeThemeId = room.theme || DEFAULT_ROOM_THEME_ID;
    const activeTheme = getRoomThemeById(activeThemeId);
    const activeBackgroundUrl = String(room.background_url || '').trim();
    const activeBackgroundMeta = getRoomBackgroundByUrl(activeBackgroundUrl);
    const roomThemeVars = buildRoomThemeVars(activeThemeId, Boolean(activeBackgroundUrl));

    return (
      <div
        ref={crScreenRef}
        className={`cr-screen ${activeBackgroundUrl ? 'has-room-bg' : ''} ${activeTheme.isLight ? 'is-light-theme' : ''}`}
        style={roomThemeVars}
      >
        {activeBackgroundUrl && (
          <div className="cr-room-bg-layer" aria-hidden="true">
            <img src={activeBackgroundUrl} alt="" className="cr-room-bg-img" />
            <div className="cr-room-bg-scrim" />
          </div>
        )}
        <header className="cr-topbar">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              className="cr-minimize-chip"
              onClick={() => {
                triggerLightHaptic();
                persistentAudioSessionManager.setMinimized(true);
              }}
              aria-label="All rooms (keep listening)"
            >
              <img
                src={
                  room.avatar_url ||
                  participants.find((p) => p.role === 'host')?.avatar_url ||
                  avatarDefault
                }
                alt={room.name}
                className="cr-room-topbar-avatar"
              />
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M6 9L12 15L18 9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            {myRole === 'host' && (
              <>
                <input
                  ref={liveRoomAvatarInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={(e) => handleQuickLiveRoomAvatarUpload(e, room, myRole)}
                />
                <button
                  type="button"
                  disabled={uploadingRoomAvatar}
                  onClick={() => {
                    triggerLightHaptic();
                    liveRoomAvatarInputRef.current?.click();
                  }}
                  aria-label="Change room profile picture"
                  title="Change room profile picture (Host only)"
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 9999,
                    border: '1px solid rgba(148, 163, 184, 0.35)',
                    background: 'rgba(15, 23, 42, 0.88)',
                    color: '#f8fafc',
                    fontSize: 12,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  {uploadingRoomAvatar ? '…' : '📷'}
                </button>
              </>
            )}
          </div>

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

          <div className="cr-topbar-right-group">
            {myRole === 'host' && (
              <button
                type="button"
                className="cr-settings-top-btn"
                onClick={() => openRoomSettingsModal(room)}
                aria-label="Room settings"
                title="Room Settings"
              >
                ⚙
              </button>
            )}
            {myRole === 'host' && !room.is_permanent ? (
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
                Min
              </button>
            )}
          </div>
        </header>

        {room.bio ? (
          <div className="cr-room-bio-strip">{room.bio}</div>
        ) : null}

        <div className="cr-status-strip">
          <span>
            {isReconnecting
              ? 'Reconnecting audio...'
              : isConnecting
                ? 'Joining audio stage...'
                : room.is_permanent
                  ? `${participants.length} in room · Official Support · Always Live`
                  : `${participants.length} in room · ${room.visibility === 'private' ? 'Private' : 'Public'}`}
          </span>
          <div className="cr-status-right-pills">
            {(() => {
              const opt = optimisticFollowByRoom[room.id];
              const isFollowingRoom =
                opt !== undefined ? opt.following : Boolean(room.is_following);
              const followersCount =
                opt !== undefined
                  ? opt.count
                  : Number(room.followers_count || 0);
              return (
                <button
                  type="button"
                  className={`cr-room-follow-pill ${isFollowingRoom ? 'is-following' : ''}`}
                  disabled={roomFollowBusy}
                  onClick={async () => {
                    triggerLightHaptic();
                    setRoomFollowBusy(true);
                    const nextFollow = !isFollowingRoom;
                    const nextCount = Math.max(0, followersCount + (nextFollow ? 1 : -1));
                    setOptimisticFollowByRoom((prev) => ({
                      ...prev,
                      [room.id]: { following: nextFollow, count: nextCount },
                    }));
                    try {
                      const res = await toggleAudioRoomFollow(room.id);
                      if (res && typeof res.following === 'boolean') {
                        setOptimisticFollowByRoom((prev) => ({
                          ...prev,
                          [room.id]: {
                            following: res.following,
                            count: Number(res.followers_count ?? nextCount),
                          },
                        }));
                      }
                      persistentAudioSessionManager.syncRoomState();
                    } catch (err) {
                      setOptimisticFollowByRoom((prev) => {
                        const copy = { ...prev };
                        delete copy[room.id];
                        return copy;
                      });
                      showToast(err?.message || 'Could not update room follow');
                    } finally {
                      setRoomFollowBusy(false);
                    }
                  }}
                >
                  {isFollowingRoom ? 'Following' : '+ Follow'}
                  {followersCount > 0 ? ` · ${followersCount}` : ''}
                </button>
              );
            })()}
            <button
              type="button"
              className="cr-room-diamonds-pill"
              onClick={() => {
                triggerLightHaptic();
                setRoomChatOpen(false);
                setRoomDockDrawerOpen(false);
                setEmojiDrawerInitialTab('Stickers');
                setEmojiDrawerOpen(true);
              }}
              title="Your Diamonds balance — tap to send stickers"
            >
              💎 {formatDiamondCount(liveMyDiamonds)}
            </button>
          </div>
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
            <span className="cr-section-title">Stage · {stageUsers.length} / 10</span>
          </div>
          {(() => {
            const lockedSeatSet = new Set(
              Array.isArray(room?.locked_seats)
                ? room.locked_seats
                : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
            );
            const stageSeats = Array.from({ length: 10 }, (_, idx) => ({
              index: idx,
              locked: lockedSeatSet.has(idx),
              person: null,
              speaking: false,
            }));
            const unseated = [];
            for (const person of stageUsers) {
              const si =
                person.seat_index === null || person.seat_index === undefined
                  ? NaN
                  : Number(person.seat_index);
              if (Number.isInteger(si) && si >= 0 && si <= 9 && !stageSeats[si].person) {
                stageSeats[si].person = person;
                stageSeats[si].speaking = !person.is_muted && Boolean(person.is_speaking);
              } else {
                unseated.push(person);
              }
            }
            for (const person of unseated) {
              const emptySlot = stageSeats.find((s) => !s.person);
              if (emptySlot) {
                emptySlot.person = person;
                emptySlot.speaking = !person.is_muted && Boolean(person.is_speaking);
              }
            }

            return (
              <div ref={stageWrapRef} className="cr-stage-wrap">
                <StageSeatsWebGL
                  seats={stageSeats}
                  stageWrapRef={stageWrapRef}
                  seatCircleRefs={seatCircleRefs}
                />
                <div className="cr-stage-grid">
                  {stageSeats.map((seat) => {
                    const person = seat.person;
                    if (person) {
                      const speaking = seat.speaking;
                      const isHost = person.role === 'host';
                      const isAdmin = person.role === 'admin';
                      const firstName =
                        (person.full_name || person.username || 'Speaker').split(' ')[0];
                      const incomingSticker = activeStickersByTarget.get(person.user_id);
                      const incomingStickerUrl = incomingSticker
                        ? getRoomStickerById(incomingSticker.stickerId)?.url || incomingSticker.stickerUrl
                        : '';
                      return (
                        <button
                          key={`seat-${seat.index}`}
                          ref={(el) => {
                            if (el) participantTileRefs.current[person.user_id] = el;
                            else delete participantTileRefs.current[person.user_id];
                          }}
                          type="button"
                          className="cr-stage-tile"
                          onClick={() => {
                            triggerLightHaptic();
                            setProfileDrawerUserId(person.user_id);
                          }}
                        >
                          <div
                            ref={(el) => {
                              if (el) seatCircleRefs.current[seat.index] = el;
                              else delete seatCircleRefs.current[seat.index];
                            }}
                            className={`cr-stage-avatar-ring ${speaking ? 'is-speaking' : ''}${
                              person.equipped_frame_id ? ' has-frame' : ''
                            }`}
                          >
                            <img
                              src={person.avatar_url || avatarDefault}
                              alt={person.full_name}
                              className="cr-stage-avatar"
                            />
                            <AvatarFrameOverlay frameId={person.equipped_frame_id} />
                            {incomingStickerUrl && (
                              <div key={incomingSticker.id} className="cr-avatar-sticker-pop" aria-hidden="true">
                                <img src={incomingStickerUrl} alt="" className="cr-avatar-sticker-img" />
                                <span className="cr-avatar-sticker-from">@{incomingSticker.username}</span>
                              </div>
                            )}
                            {person.is_muted && (
                              <span
                                className={`cr-stage-mic-badge ${person.user_id === currentUser?.id ? 'is-me-muted' : ''}`}
                                aria-label="Muted"
                                title={person.user_id === currentUser?.id ? 'You are muted' : 'Muted'}
                              >
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                  <rect x="9" y="3" width="6" height="10" rx="3" fill="#FFFFFF" />
                                  <path d="M5 11C5 14.87 8.13 18 12 18C15.87 18 19 14.87 19 11" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
                                  <path d="M12 18V21" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
                                  <path d="M4 4L20 20" stroke="#090D16" strokeWidth="3.6" strokeLinecap="round" />
                                  <path d="M4 4L20 20" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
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
                    }

                    return (
                      <button
                        key={`seat-${seat.index}`}
                        type="button"
                        className={`cr-stage-tile cr-stage-seat-empty ${seat.locked ? 'is-locked' : 'is-unlocked'}`}
                        onClick={async () => {
                          triggerLightHaptic();
                          if (isMod) {
                            setSeatActionModal({
                              seatIndex: seat.index,
                              locked: seat.locked,
                            });
                            return;
                          }
                          if (seat.locked) {
                            showToast(`Seat ${seat.index + 1} is locked by Host/Admin`);
                            return;
                          }
                          try {
                            persistentAudioSessionManager.applyOptimisticSeatMove(
                              currentUser?.id,
                              seat.index
                            );
                            await takeAudioRoomSeat(room.id, seat.index);
                            await persistentAudioSessionManager.syncRoomState();
                            showToast(`Seated on Seat ${seat.index + 1}`);
                          } catch (err) {
                            await persistentAudioSessionManager.syncRoomState().catch(() => {});
                            showToast(err?.message || 'Unable to take seat');
                          }
                        }}
                        aria-label={seat.locked ? `Locked seat ${seat.index + 1}` : `Open seat ${seat.index + 1}`}
                      >
                        <div
                          ref={(el) => {
                            if (el) seatCircleRefs.current[seat.index] = el;
                            else delete seatCircleRefs.current[seat.index];
                          }}
                          className={`cr-stage-seat-circle ${seat.locked ? 'is-locked' : 'is-unlocked'}`}
                        >
                          {seat.locked ? (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                              <rect x="5" y="11" width="14" height="10" rx="2.5" stroke="currentColor" strokeWidth="2" />
                              <path d="M8 11V7C8 4.8 9.8 3 12 3C14.2 3 16 4.8 16 7V11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                            </svg>
                          ) : (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                              <path d="M12 5V19M5 12H19" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                            </svg>
                          )}
                        </div>
                        <span className="cr-stage-name cr-seat-label">
                          {seat.locked ? `Seat ${seat.index + 1}` : 'Open'}
                        </span>
                        <span className="cr-stage-handle cr-seat-sub">
                          {seat.locked ? 'Locked' : `Seat ${seat.index + 1}`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}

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
                const incomingSticker = activeStickersByTarget.get(person.user_id);
                const incomingStickerUrl = incomingSticker
                  ? getRoomStickerById(incomingSticker.stickerId)?.url || incomingSticker.stickerUrl
                  : '';
                return (
                  <button
                    key={person.user_id}
                    ref={(el) => {
                      if (el) participantTileRefs.current[person.user_id] = el;
                      else delete participantTileRefs.current[person.user_id];
                    }}
                    type="button"
                    className="cr-member-item cr-member-btn"
                    onClick={() => {
                      triggerLightHaptic();
                      setProfileDrawerUserId(person.user_id);
                    }}
                  >
                    <div
                      className={`cr-member-avatar-wrap${
                        person.equipped_frame_id ? ' has-frame' : ''
                      }`}
                    >
                      <img
                        src={person.avatar_url || avatarDefault}
                        alt={person.full_name}
                        className="cr-member-avatar"
                      />
                      <AvatarFrameOverlay frameId={person.equipped_frame_id} />
                      {incomingStickerUrl && (
                        <div key={incomingSticker.id} className="cr-avatar-sticker-pop" aria-hidden="true">
                          <img src={incomingStickerUrl} alt="" className="cr-avatar-sticker-img" />
                          <span className="cr-avatar-sticker-from">@{incomingSticker.username}</span>
                        </div>
                      )}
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

        {/* Point-to-Point GPU Flying Animated Stickers */}
        <RoomStickerFlightOverlay
          roomId={room.id}
          reactions={reactions}
          crScreenRef={crScreenRef}
          participantTileRefs={participantTileRefs}
        />

        {/* Full-Room Transparent Big Gift Showcase + Ambient Glow */}
        <FullRoomGiftOverlay
          roomId={room.id}
          reactions={reactions}
          participants={participants}
        />

        {/* Ephemeral Floating Clubhouse Reactions */}
        {flyingReactions.length > 0 && (
          <div className="cr-reactions-float" aria-hidden="true">
            {flyingReactions.map((r) => {
              const sUrl =
                r.kind === 'sticker'
                  ? getRoomStickerById(r.stickerId)?.url || r.stickerUrl
                  : '';
              return (
                <span key={r.id} className="cr-reaction-chip">
                  {sUrl ? (
                    <img src={sUrl} alt="" className="cr-reaction-sticker-mini" />
                  ) : (
                    r.emoji
                  )}{' '}
                  <em>
                    @{r.username}
                    {r.targetUsername ? ` → @${r.targetUsername}` : ''}
                  </em>
                </span >
              );
            })}
          </div>
        )}

        {/* VIP 8 Room Entrance Effect (plays once when a VIP 8 member enters) */}
        {activeVipEntrance && (
          <div className="cr-vip-entrance-overlay" aria-hidden="true">
            <img
              key={activeVipEntrance.id}
              src={`${activeVipEntrance.entranceUrl || '/vip-entrances/vip8-entrance.webp'}?play=${encodeURIComponent(activeVipEntrance.id)}`}
              alt=""
              className="cr-vip-entrance-gif"
            />
            <div className="cr-vip-entrance-banner">
              👑 VIP {activeVipEntrance.vipLevel || 8} @{activeVipEntrance.username || 'member'} entered the room
            </div>
          </div>
        )}

        {/* Clubhouse Bottom Action Dock */}
        <div
          className="cr-club-dock-wrap"
          onPointerDown={(e) => {
            if (e.button && e.button !== 0) return;
            dockPullStartYRef.current = e.clientY;
            dockDraggedOpenRef.current = false;
          }}
          onPointerMove={(e) => {
            if (dockPullStartYRef.current === null) return;
            if (dockPullStartYRef.current - e.clientY > 22) {
              dockPullStartYRef.current = null;
              dockDraggedOpenRef.current = true;
              triggerLightHaptic();
              setRoomChatOpen(false);
              setEmojiDrawerOpen(false);
              setRoomDockDrawerOpen(true);
            }
          }}
          onPointerUp={() => {
            dockPullStartYRef.current = null;
          }}
          onPointerCancel={() => {
            dockPullStartYRef.current = null;
          }}
        >
          <button
            type="button"
            className="cr-dock-pull-handle"
            onClick={() => {
              if (dockDraggedOpenRef.current) {
                dockDraggedOpenRef.current = false;
                return;
              }
              triggerLightHaptic();
              setRoomChatOpen(false);
              setEmojiDrawerOpen(false);
              setRoomDockDrawerOpen((v) => !v);
            }}
            aria-label="Pull up room drawer"
            aria-expanded={roomDockDrawerOpen}
          >
            <span className="cr-dock-pull-pill" aria-hidden="true" />
            <svg width="14" height="10" viewBox="0 0 14 10" fill="none" aria-hidden="true">
              <path
                d="M2.5 7L7 2.5L11.5 7"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <div className="cr-club-dock">
            <div className="cr-dock-left-group">
              <button
                type="button"
                className="cr-dock-icon-btn cr-gift-dock-btn"
                onClick={() => {
                  triggerLightHaptic();
                  setRoomChatOpen(false);
                  setRoomDockDrawerOpen(false);
                  setEmojiDrawerInitialTab('Stickers');
                  setEmojiDrawerOpen(true);
                }}
                aria-label="Send Gift"
                title="Send Gift"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <g>
                    <animateTransform
                      attributeName="transform"
                      type="rotate"
                      values="-4 12 14;4 12 14;-4 12 14"
                      dur="2.2s"
                      repeatCount="indefinite"
                    />
                    <rect x="4" y="10" width="16" height="10" rx="2" fill="#f43f5e" />
                    <rect x="3" y="7" width="18" height="4" rx="1.2" fill="#fbbf24" />
                    <rect x="10.8" y="7" width="2.4" height="13" fill="#fde047" />
                    <path
                      d="M12 7C10.3 4.2 7.2 4.3 7.2 6.1C7.2 7 9.4 7 12 7ZM12 7C13.7 4.2 16.8 4.3 16.8 6.1C16.8 7 14.6 7 12 7Z"
                      fill="#fde047"
                    />
                  </g>
                  <circle cx="19" cy="4.5" r="1.4" fill="#fef08a">
                    <animate attributeName="opacity" values="0.2;1;0.2" dur="1.6s" repeatCount="indefinite" />
                  </circle>
                </svg>
              </button>

              <button
                type="button"
                className="cr-dock-icon-btn cr-leave-emoji-btn"
                onClick={handleLeaveLiveRoom}
                aria-label="Leave room"
                title="Leave room"
              >
                <span aria-hidden="true">✌</span>
              </button>
            </div>

            <div className="cr-dock-right">
              {(() => {
                const isSpeakerOn = audioRoute === 'speaker';
                return (
                  <button
                    type="button"
                    className={`cr-dock-icon-btn cr-speaker-btn ${isSpeakerOn ? 'is-active' : ''}`}
                    onClick={() => {
                      triggerLightHaptic();
                      persistentAudioSessionManager.toggleSpeakerRoute();
                    }}
                    aria-pressed={isSpeakerOn}
                    aria-label={isSpeakerOn ? 'Device speaker on (tap for off)' : 'Device speaker off (tap for on)'}
                    title={isSpeakerOn ? 'Speaker On' : 'Speaker Off'}
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path
                        d="M11 5L6 9H3V15H6L11 19V5Z"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinejoin="round"
                        fill={isSpeakerOn ? 'currentColor' : 'none'}
                        fillOpacity={isSpeakerOn ? 0.18 : 0}
                      />
                      {isSpeakerOn ? (
                        <>
                          <path
                            d="M15.5 8.5C16.8 9.8 16.8 14.2 15.5 15.5"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                          />
                          <path
                            d="M18.6 5.9C21.1 8.8 21.1 15.2 18.6 18.1"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                          />
                        </>
                      ) : (
                        <path
                          d="M16 9.5L21 14.5M21 9.5L16 14.5"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                        />
                      )}
                    </svg>
                  </button>
                );
              })()}

              <button
                type="button"
                className={`cr-dock-icon-btn ${roomChatOpen ? 'is-active' : ''}`}
                onClick={() => {
                  triggerLightHaptic();
                  setEmojiDrawerOpen(false);
                  setRoomDockDrawerOpen(false);
                  setRoomChatOpen(true);
                }}
                aria-label="Open live room chat"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M21 11.5C21 16.19 16.97 20 12 20C10.48 20 9.05 19.65 7.8 19.03L3 20.5L4.35 16.45C3.5 15.02 3 13.32 3 11.5C3 6.81 7.03 3 12 3C16.97 3 21 6.81 21 11.5Z"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {unreadChatCount > 0 && (
                  <span className="cr-dock-badge">{unreadChatCount}</span>
                )}
              </button>

              <button
                type="button"
                className={`cr-dock-icon-btn cr-emoji-trigger-btn ${emojiDrawerOpen ? 'is-active' : ''}`}
                onClick={() => {
                  triggerLightHaptic();
                  setRoomChatOpen(false);
                  setRoomDockDrawerOpen(false);
                  setEmojiDrawerInitialTab('All');
                  setEmojiDrawerOpen(true);
                }}
                aria-label="Open emoji reactions drawer"
                aria-expanded={emojiDrawerOpen}
              >
                <span aria-hidden="true">😊</span>
              </button>

              {isMod && (
                <button
                  type="button"
                  className={`cr-dock-icon-btn cr-yt-trigger-btn ${ytOpen || ytActiveVideo ? 'is-active' : ''}`}
                  onClick={() => (ytOpen ? setYtOpen(false) : openYouTubePanel())}
                  aria-label="Open YouTube player"
                  title="YouTube"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <rect x="2" y="5" width="20" height="14" rx="4" fill="#FF0033" />
                    <path d="M10 9.2L15.5 12L10 14.8V9.2Z" fill="#FFFFFF" />
                  </svg>
                </button>
              )}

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
                    className={`cr-dock-icon-btn ${playbackMuted ? 'is-muted-audio' : ''}`}
                    onClick={() => {
                      triggerLightHaptic();
                      persistentAudioSessionManager.togglePlaybackMuted();
                    }}
                    aria-label={playbackMuted ? 'Unmute room audio' : 'Mute room audio'}
                    title={playbackMuted ? 'Room Audio Muted' : 'Listening'}
                  >
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path
                        d="M3 10V14C3 15.1 3.9 16 5 16H7.5L13 20V4L7.5 8H5C3.9 8 3 8.9 3 10Z"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinejoin="round"
                      />
                      {playbackMuted ? (
                        <path d="M17 9L21 15M21 9L17 15" stroke="#FCA5A5" strokeWidth="2" strokeLinecap="round" />
                      ) : (
                        <path d="M17 9C18.5 10.5 18.5 13.5 17 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                      )}
                    </svg>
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
        </div>

        {/* Pulled-Up Room Controls, Themes & 9:16 Backgrounds Drawer */}
        {roomDockDrawerOpen && (
          <div
            className="cr-chat-backdrop"
            onClick={() => setRoomDockDrawerOpen(false)}
            role="presentation"
          >
            <div
              className="cr-dock-drawer-sheet"
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => {
                const el = e.currentTarget;
                if (el.scrollTop <= 2) {
                  dockSheetDragStartYRef.current = e.touches?.[0]?.clientY ?? null;
                } else {
                  dockSheetDragStartYRef.current = null;
                }
              }}
              onTouchMove={(e) => {
                if (dockSheetDragStartYRef.current === null) return;
                const y = e.touches?.[0]?.clientY;
                if (y !== undefined && y - dockSheetDragStartYRef.current > 64) {
                  dockSheetDragStartYRef.current = null;
                  setRoomDockDrawerOpen(false);
                }
              }}
              onTouchEnd={() => {
                dockSheetDragStartYRef.current = null;
              }}
            >
              <div className="sheet-handle" />
              <div className="cr-chat-header">
                <span>{room.name} · Room Drawer</span>
                <button
                  type="button"
                  className="cr-chat-close"
                  onClick={() => setRoomDockDrawerOpen(false)}
                >
                  Close
                </button>
              </div>

              <div className="cr-drawer-quick-reactions">
                {['👏', '🔥', '❤️', '🙌', '🎉', '😂', '😍'].map((em) => (
                  <button
                    key={`dq-${em}`}
                    type="button"
                    className="cr-drawer-react-pill"
                    onClick={() => {
                      triggerLightHaptic();
                      persistentAudioSessionManager.sendRoomReaction(em, currentUser);
                    }}
                    aria-label={`React ${em}`}
                  >
                    {em}
                  </button>
                ))}
                <button
                  type="button"
                  className="cr-drawer-all-emojis-btn"
                  onClick={() => {
                    triggerLightHaptic();
                    setRoomDockDrawerOpen(false);
                    setEmojiDrawerInitialTab('All');
                    setEmojiDrawerOpen(true);
                  }}
                >
                  All Emojis &amp; Stickers
                </button>
              </div>

              <div className="cr-drawer-actions-grid">
                <button
                  type="button"
                  className={`cr-drawer-action-card ${audioRoute === 'speaker' ? 'is-active' : ''}`}
                  onClick={() => {
                    triggerLightHaptic();
                    persistentAudioSessionManager.toggleSpeakerRoute();
                  }}
                >
                  <strong>{audioRoute === 'speaker' ? 'Speaker ON' : 'Speaker OFF'}</strong>
                  <span>{audioRoute === 'speaker' ? 'Loudspeaker active' : 'Earpiece / normal route'}</span>
                </button>

                <button
                  type="button"
                  className="cr-drawer-action-card"
                  onClick={() => {
                    triggerLightHaptic();
                    setRoomDockDrawerOpen(false);
                    setRoomChatOpen(true);
                  }}
                >
                  <strong>Live Chat {unreadChatCount > 0 ? `(${unreadChatCount})` : ''}</strong>
                  <span>Message everyone in room</span>
                </button>

                {isMod && (
                  <button
                    type="button"
                    className={`cr-drawer-action-card ${ytOpen || ytActiveVideo ? 'is-active' : ''}`}
                    onClick={openYouTubePanel}
                  >
                    <strong>▶ YouTube Player</strong>
                    <span>Search &amp; play videos inside app</span>
                  </button>
                )}

                <button
                  type="button"
                  className={`cr-drawer-action-card ${playbackMuted ? '' : 'is-active'}`}
                  onClick={() => {
                    triggerLightHaptic();
                    persistentAudioSessionManager.togglePlaybackMuted();
                  }}
                >
                  <strong>{playbackMuted ? 'Room Muted' : 'Room Sound ON'}</strong>
                  <span>{playbackMuted ? 'Tap to unmute audio' : 'Tap to mute room'}</span>
                </button>

                <button
                  type="button"
                  className="cr-drawer-action-card"
                  onClick={() => {
                    triggerLightHaptic();
                    if (room.room_code && typeof navigator !== 'undefined' && navigator.clipboard) {
                      navigator.clipboard.writeText(room.room_code).catch(() => {});
                    }
                    showToast(`Room ID #${room.room_code} copied`);
                  }}
                >
                  <strong>Room #{room.room_code}</strong>
                  <span>Tap to copy invite code</span>
                </button>
              </div>

              <div className="cr-appearance-section">
                <div className="cr-appearance-head">
                  <span className="cr-appearance-title">Room Look</span>
                  {isMod && (
                    <div className="cr-appearance-tabs" role="tablist" aria-label="Room appearance mode">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={appearanceTab === 'backgrounds'}
                        className={`cr-appearance-tab ${appearanceTab === 'backgrounds' ? 'is-active' : ''}`}
                        onClick={() => {
                          triggerLightHaptic();
                          setAppearanceTab('backgrounds');
                        }}
                      >
                        Backgrounds (8)
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={appearanceTab === 'themes'}
                        className={`cr-appearance-tab ${appearanceTab === 'themes' ? 'is-active' : ''}`}
                        onClick={() => {
                          triggerLightHaptic();
                          setAppearanceTab('themes');
                        }}
                      >
                        Themes (8)
                      </button>
                    </div>
                  )}
                </div>

                {isMod ? (
                  appearanceTab === 'backgrounds' ? (
                    <>
                      <input
                        ref={bgUploadInputRef}
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={handleCustomRoomBgUpload}
                      />
                      <div className="cr-bg-picker-grid">
                        <button
                          type="button"
                          className={`cr-bg-tile is-none ${!activeBackgroundUrl ? 'is-selected' : ''}`}
                          onClick={() => handleUpdateRoomAppearance({ background_url: '' })}
                        >
                          {!activeBackgroundUrl && <span className="cr-bg-check-pill">✓</span>}
                          <span aria-hidden="true" style={{ fontSize: 18, fontWeight: 700 }}>∅</span>
                          <span className="cr-bg-tile-label">Default</span>
                        </button>

                        <button
                          type="button"
                          className="cr-bg-tile is-upload"
                          disabled={uploadingRoomBg}
                          onClick={() => {
                            triggerLightHaptic();
                            bgUploadInputRef.current?.click();
                          }}
                        >
                          <span aria-hidden="true" style={{ fontSize: 20, fontWeight: 700 }}>
                            {uploadingRoomBg ? '…' : '+'}
                          </span>
                          <span className="cr-bg-tile-label">
                            {uploadingRoomBg ? 'Uploading' : 'Add Photo'}
                          </span>
                        </button>

                        {ROOM_BACKGROUNDS.map((bg) => {
                          const isSelected = activeBackgroundUrl === bg.url;
                          return (
                            <button
                              key={bg.id}
                              type="button"
                              className={`cr-bg-tile ${isSelected ? 'is-selected' : ''}`}
                              style={{ background: bg.swatch }}
                              onClick={() => handleUpdateRoomAppearance({ background_url: bg.url })}
                            >
                              <img
                                src={bg.url}
                                alt={bg.label}
                                loading="lazy"
                                className="cr-bg-thumb-img"
                              />
                              {isSelected && <span className="cr-bg-check-pill">✓</span>}
                              <span className="cr-bg-tile-label">{bg.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    <div className="cr-theme-picker-grid">
                      {ROOM_THEMES.map((t) => {
                        const isSelected = activeThemeId === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            className={`cr-theme-tile ${isSelected ? 'is-selected' : ''}`}
                            style={{ background: t.canvas, color: t.text }}
                            onClick={() => handleUpdateRoomAppearance({ theme: t.id })}
                          >
                            <div className="cr-theme-tile-top">
                              <div className="cr-theme-swatches" aria-hidden="true">
                                <span className="cr-theme-swatch-dot" style={{ background: t.surface }} />
                                <span className="cr-theme-swatch-dot" style={{ background: t.pillBg }} />
                                <span className="cr-theme-swatch-dot" style={{ background: t.accent }} />
                              </div>
                              {isSelected && (
                                <span
                                  className="cr-theme-active-pill"
                                  style={{ background: t.accent, color: t.accentText }}
                                >
                                  Active
                                </span>
                              )}
                            </div>
                            <span className="cr-theme-tile-name">{t.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <div className="cr-appearance-readonly">
                    <strong>
                      {activeTheme.label} ·{' '}
                      {activeBackgroundMeta
                        ? activeBackgroundMeta.label
                        : activeBackgroundUrl
                          ? 'Custom Background'
                          : 'Solid Canvas'}
                    </strong>
                    <span>Only the host and admins can change or add backgrounds and themes.</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 16:9 Live-Synced YouTube Video Frame Above Room Bottom Bar */}
        {!ytOpen && ytActiveVideo?.videoId && (
          <SyncedYouTubeStage
            video={ytActiveVideo}
            isMod={isMod}
            onOpenSearch={openYouTubePanel}
            onClose={closeRoomYouTube}
            onBroadcastSync={broadcastRoomYouTubeState}
          />
        )}

        {/* In-App YouTube Player & Search Drawer */}
        {ytOpen && (
          <div className="cr-chat-backdrop" onClick={() => setYtOpen(false)} role="presentation">
            <div
              className="cr-chat-sheet cr-yt-sheet"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sheet-handle" />
              <div className="cr-chat-header">
                <span>▶ YouTube in Room</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  {ytActiveVideo?.videoId && (
                    <button
                      type="button"
                      className="cr-chat-close"
                      onClick={() => {
                        setYtActiveVideo(null);
                        if (isMod) {
                          broadcastRealtimeEvent(roomChannelName(room.id), 'room_sync', {
                            type: 'room_youtube',
                            videoId: '',
                            title: '',
                          }).catch(() => {});
                        }
                      }}
                    >
                      Stop
                    </button>
                  )}
                  <button
                    type="button"
                    className="cr-chat-close"
                    onClick={() => setYtOpen(false)}
                  >
                    Minimize
                  </button>
                </div>
              </div>

              <form
                className="cr-chat-form"
                style={{ padding: '0 0 8px', borderTop: 'none' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  runYouTubeSearch(ytQuery);
                }}
              >
                <input
                  type="search"
                  className="cr-chat-input"
                  value={ytQuery}
                  onChange={(e) => setYtQuery(e.target.value)}
                  placeholder="Search YouTube or paste YouTube URL..."
                />
                <button type="submit" className="cr-chat-send">
                  Search
                </button>
              </form>

              <div className="cr-yt-chips">
                {['Trending Music', 'Lofi Beats', 'Bollywood Hits', 'Punjabi', 'Podcasts'].map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    className="cr-yt-chip"
                    onClick={() => {
                      setYtQuery(chip);
                      runYouTubeSearch(chip);
                    }}
                  >
                    {chip}
                  </button>
                ))}
              </div>

              {ytActiveVideo?.videoId && (
                <div className="cr-yt-player-wrap">
                  <iframe
                    key={ytActiveVideo.videoId}
                    src={`https://www.youtube.com/embed/${encodeURIComponent(ytActiveVideo.videoId)}?autoplay=1&rel=0&playsinline=1`}
                    title={ytActiveVideo.title || 'YouTube Player'}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                    className="cr-yt-iframe"
                  />
                  <div className="cr-yt-now-bar">
                    <span className="cr-yt-now-title">{ytActiveVideo.title}</span>
                    {isMod && (
                      <button
                        type="button"
                        className="cr-yt-sync-btn"
                        onClick={() => {
                          broadcastRealtimeEvent(roomChannelName(room.id), 'room_sync', {
                            type: 'room_youtube',
                            videoId: ytActiveVideo.videoId,
                            title: ytActiveVideo.title,
                            sharedBy: currentUser?.username || 'host',
                          }).catch(() => {});
                          showToast('Synced YouTube to everyone in room');
                        }}
                      >
                        Sync to Room
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="cr-yt-results">
                {ytLoading ? (
                  <p className="cr-chat-empty">Searching YouTube...</p>
                ) : ytResults.length === 0 ? (
                  <p className="cr-chat-empty">Search any song, video, or paste a YouTube link above.</p>
                ) : (
                  ytResults.map((vid) => {
                    const isPlaying = ytActiveVideo?.videoId === vid.id;
                    return (
                      <button
                        key={vid.id}
                        type="button"
                        className={`cr-yt-result-row ${isPlaying ? 'is-playing' : ''}`}
                        onClick={() => {
                          triggerLightHaptic();
                          playRoomYouTube({ videoId: vid.id, title: vid.title });
                        }}
                      >
                        <img src={vid.thumbnail} alt={vid.title} className="cr-yt-thumb" />
                        <div className="cr-yt-meta">
                          <strong>{vid.title}</strong>
                          <span>
                            {vid.channel}
                            {vid.duration ? ` · ${vid.duration}` : ''}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}

        {/* Floating Room Treasure Chest Button (bottom-right above bottom bar) */}
        {!ytOpen && !emojiDrawerOpen && !roomChatOpen && !chestOpen && (
          (() => {
            const totalD = Number(chestSummary?.totalDiamonds || 0);
            const nextTier = getNextRoomChestTier(totalD);
            const pct = Math.min(100, Math.round((totalD / nextTier.threshold) * 100));
            const claimCount = Array.isArray(chestSummary?.claims) ? chestSummary.claims.length : 0;
            const hasReadyChest =
              (totalD >= 110000 && claimCount < 1) ||
              (totalD >= 500000 && claimCount < 2) ||
              (totalD >= 1500000 && claimCount < 3);
            return (
              <button
                type="button"
                className={`cr-chest-fab ${hasReadyChest ? 'is-ready' : ''}`}
                onClick={() => {
                  triggerLightHaptic();
                  setChestOpen(true);
                }}
                aria-label="Open Room Treasure Chest"
                title="Room Treasure Chest"
              >
                <img src="/room-chest.png" alt="Chest" className="cr-chest-fab-img" />
                <span className="cr-chest-fab-pill">
                  {hasReadyChest ? 'OPEN!' : `${pct}%`}
                </span>
              </button>
            );
          })()
        )}

        <RoomChestDrawer
          open={chestOpen}
          roomId={room.id}
          roomName={room.name}
          myUserId={currentUser?.id || ''}
          onClose={() => setChestOpen(false)}
          onChestSummaryUpdate={(summary) => setChestSummary(summary)}
        />

        {/* All Emojis & Paid Stickers Bottom Drawer */}
        <RoomEmojiDrawer
          open={emojiDrawerOpen}
          myDiamonds={liveMyDiamonds}
          initialGroup={emojiDrawerInitialTab}
          participants={participants}
          myUserId={currentUser?.id || ''}
          onClose={() => setEmojiDrawerOpen(false)}
          onSelectEmoji={(emoji) => {
            persistentAudioSessionManager.sendRoomReaction(emoji, currentUser);
          }}
          onSelectSticker={(sticker, recipient) => {
            handleSendPaidSticker(sticker, recipient || null);
          }}
        />

        {/* Live WebSocket Room Chat Sheet */}
        {roomChatOpen && (
          <div className="cr-chat-backdrop" onClick={() => setRoomChatOpen(false)} role="presentation">
            <div
              className="cr-chat-sheet"
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => {
                const scroller = chatScrollRef.current;
                if (scroller && scroller.scrollTop > 4 && e.target?.closest?.('.cr-chat-messages')) {
                  chatSheetDragStartYRef.current = null;
                  return;
                }
                chatSheetDragStartYRef.current = e.touches?.[0]?.clientY ?? null;
              }}
              onTouchMove={(e) => {
                if (chatSheetDragStartYRef.current === null) return;
                const y = e.touches?.[0]?.clientY;
                if (y !== undefined && y - chatSheetDragStartYRef.current > 56) {
                  chatSheetDragStartYRef.current = null;
                  setRoomChatOpen(false);
                }
              }}
              onTouchEnd={() => {
                chatSheetDragStartYRef.current = null;
              }}
            >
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
            myDiamonds={liveMyDiamonds}
            isPermanentRoom={Boolean(room.is_permanent)}
            outgoingRequest={callState.outgoing_request}
            onSendSticker={(target, sticker) => {
              setProfileDrawerUserId(null);
              handleSendPaidSticker(sticker, target);
            }}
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
            onOpenFullProfile={(targetUser) => {
              setProfileDrawerUserId(null);
              onOpenUserProfile?.(targetUser?.username, targetUser);
            }}
            onClose={() => setProfileDrawerUserId(null)}
          />
        )}

        {/* Host Leave Ownership Confirmation Sheet (never shown on permanent room) */}
        {persistentSession.hostLeavePromptOpen && !room.is_permanent && (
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
        {seatActionModal && isMod && (
          <div
            className="cr-seat-modal-backdrop"
            onClick={() => !seatActionBusy && setSeatActionModal(null)}
            role="presentation"
          >
            <div
              className="cr-seat-modal-sheet"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-label={`Seat ${seatActionModal.seatIndex + 1} Options`}
            >
              <div className="sheet-handle" />
              <div className="cr-seat-modal-title">
                Seat {seatActionModal.seatIndex + 1} ·{' '}
                {seatActionModal.locked ? 'Locked' : 'Unlocked'}
              </div>
              <div className="cr-seat-modal-actions">
                <button
                  type="button"
                  className="cr-seat-modal-btn is-primary"
                  disabled={seatActionBusy}
                  onClick={async () => {
                    triggerLightHaptic();
                    setSeatActionBusy(true);
                    const nextLocked = !seatActionModal.locked;
                    const seatIdx = seatActionModal.seatIndex;
                    persistentAudioSessionManager.applyOptimisticSeatLock(seatIdx, nextLocked);
                    try {
                      const lockRes = await toggleAudioRoomSeatLock(
                        room.id,
                        seatIdx,
                        nextLocked
                      );
                      if (Array.isArray(lockRes?.locked_seats)) {
                        persistentAudioSessionManager.applyOptimisticSeatLock(
                          seatIdx,
                          nextLocked,
                          lockRes.locked_seats
                        );
                      }
                      persistentAudioSessionManager.syncRoomState();
                      showToast(
                        nextLocked
                          ? `Seat ${seatIdx + 1} locked`
                          : `Seat ${seatIdx + 1} unlocked`
                      );
                      setSeatActionModal(null);
                    } catch (err) {
                      persistentAudioSessionManager.applyOptimisticSeatLock(seatIdx, !nextLocked);
                      showToast(err?.message || 'Could not update seat lock');
                    } finally {
                      setSeatActionBusy(false);
                    }
                  }}
                >
                  {seatActionBusy
                    ? 'Updating...'
                    : seatActionModal.locked
                      ? 'Unlock Seat'
                      : 'Lock Seat'}
                </button>
                <button
                  type="button"
                  className="cr-seat-modal-btn"
                  disabled={seatActionBusy}
                  onClick={async () => {
                    triggerLightHaptic();
                    setSeatActionBusy(true);
                    const targetIdx = seatActionModal.seatIndex;
                    try {
                      persistentAudioSessionManager.applyOptimisticSeatMove(
                        currentUser?.id,
                        targetIdx
                      );
                      await takeAudioRoomSeat(room.id, targetIdx);
                      await persistentAudioSessionManager.syncRoomState();
                      showToast(`Moved to Seat ${targetIdx + 1}`);
                      setSeatActionModal(null);
                    } catch (err) {
                      await persistentAudioSessionManager.syncRoomState().catch(() => {});
                      showToast(err?.message || 'Could not take seat');
                    } finally {
                      setSeatActionBusy(false);
                    }
                  }}
                >
                  Move to This Seat
                </button>
                <button
                  type="button"
                  className="cr-seat-modal-btn is-cancel"
                  disabled={seatActionBusy}
                  onClick={() => setSeatActionModal(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
        {renderRoomSettingsModal()}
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
        <>
          <div
            className="feed-ptr-aurora"
            style={{
              height: `${Math.max(48, Math.round(pullDistance + 22))}px`,
              opacity: isRefreshingRooms ? 1 : Math.min(1, pullProgress * 1.15),
            }}
            aria-hidden="true"
          />
          <div
            className={`feed-ptr-stage ${
              pullDistance >= PULL_THRESHOLD ? 'is-ready' : ''
            } ${isRefreshingRooms ? 'is-refreshing' : ''}`}
            style={{
              transform: `translate(-50%, ${Math.max(
                4,
                Math.round(pullDistance * 0.42)
              )}px)`,
              opacity: isRefreshingRooms ? 1 : Math.min(1, pullProgress * 1.15),
            }}
            aria-live="polite"
          >
            {isRefreshingRooms && <span className="feed-ptr-ripple" />}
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
        </>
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
            <FramedCircleAvatar
              src={currentUser?.avatar || avatarDefault}
              alt={currentUser?.fullName || 'Your avatar'}
              frameId={myEquippedFrameId}
              size={44}
              compact
              imgClassName="rooms-user-avatar"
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
            onClick={handleOpenRoomLauncher}
            aria-label="Open or create a room"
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
              const isPermanent = Boolean(room.is_permanent);
              const totalCount =
                typeof room.participant_count === 'number'
                  ? room.participant_count
                  : Array.isArray(room.speakers_preview)
                    ? room.speakers_preview.length
                    : 0;
              const speakers =
                Array.isArray(room.speakers_preview) && room.speakers_preview.length > 0
                  ? room.speakers_preview
                  : isPermanent || totalCount > 0
                    ? [
                        {
                          user_id: room.host_id,
                          full_name: room.host_name || 'Host',
                          username: room.host_username || 'host',
                          avatar_url: room.host_avatar || avatarDefault,
                        },
                      ]
                    : [];
              const stageCount =
                typeof room.speakers_count === 'number'
                  ? room.speakers_count
                  : speakers.length || 0;
              const emptyRemainingSec =
                !isPermanent && totalCount === 0 && room.empty_since
                  ? Math.max(
                      0,
                      Math.ceil(
                        (new Date(room.empty_since).getTime() + 5 * 60 * 1000 - nowTick) / 1000
                      )
                    )
                  : null;
              const isJoining = joiningRoomId === room.id;

              return (
                <button
                  key={room.id}
                  type="button"
                  className={`cr-lobby-card ${isPermanent ? 'is-permanent' : ''}`}
                  onClick={() => handleOpenLiveRoom(room)}
                >
                  <div className="cr-lobby-card-top">
                    <div className="cr-lobby-tags-row">
                      <span className={`cr-lobby-live-tag ${room.visibility === 'private' ? 'is-private' : ''}`}>
                        <i /> {room.visibility === 'private' ? 'PRIVATE' : 'LIVE'}
                      </span>
                      {isPermanent && (
                        <span className="cr-lobby-official-tag">OFFICIAL 24/7</span>
                      )}
                    </div>
                    <span className="cr-lobby-code">ID {room.room_code}</span>
                  </div>

                  <h3 className="cr-lobby-title">{room.name}</h3>

                  {speakers.length > 0 ? (
                    <div className="cr-lobby-speakers-row">
                      <div className="cr-lobby-avatars-stack">
                        {speakers.slice(0, 3).map((sp) => {
                          const spFrame =
                            sp.equipped_frame_id ||
                            (sp.user_id === room.host_id
                              ? room.host_equipped_frame_id
                              : '');
                          return (
                            <span
                              key={sp.user_id || sp.username}
                              className="cr-lobby-speaker-avatar-wrap"
                            >
                              <img
                                src={sp.avatar_url || avatarDefault}
                                alt={sp.full_name || sp.username}
                                className="cr-lobby-speaker-avatar"
                                loading="lazy"
                                decoding="async"
                              />
                              <AvatarFrameOverlay frameId={spFrame} compact />
                            </span>
                          );
                        })}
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
                  ) : (
                    <div className="cr-lobby-speakers-row">
                      <div className="cr-lobby-speakers-names">
                        <div className="cr-lobby-speaker-line">
                          <span>No one inside right now · Tap Join to enter</span>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="cr-lobby-card-foot">
                    <span className="cr-lobby-counts">
                      {isPermanent && totalCount === 0
                        ? `Host @${room.host_username || 'madhav'} · Permanent Support Room`
                        : totalCount === 0 && emptyRemainingSec !== null
                          ? emptyRemainingSec === 0
                            ? '0 listening · Auto-ending shortly...'
                            : `0 listening · Auto-ends in ${Math.floor(emptyRemainingSec / 60)}m ${String(emptyRemainingSec % 60).padStart(2, '0')}s`
                          : `${totalCount} listening · ${stageCount} on stage`}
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
              onClick={handleOpenRoomLauncher}
            >
              + Open or Start a Room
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
      {/* Saved Host Rooms Chooser Sheet */}
      {myRoomsOpen && (
        <div
          className="rooms-create-backdrop"
          onClick={() => setMyRoomsOpen(false)}
          role="presentation"
        >
          <div className="rooms-create-sheet rooms-myrooms-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <div className="rooms-create-header">
              <h2>Your Rooms</h2>
              <button
                type="button"
                className="rooms-create-cancel"
                onClick={() => setMyRoomsOpen(false)}
              >
                Close
              </button>
            </div>

            <div className="rooms-myrooms-list">
              {loadingMyRooms && myRooms.length === 0 ? (
                <p className="rooms-private-sub">Loading your rooms...</p>
              ) : (
                myRooms.map((mr) => (
                  <div key={mr.id} className="rooms-myroom-row">
                    <img
                      src={mr.avatar_url || currentUser?.avatar || avatarDefault}
                      alt={mr.name}
                      className="rooms-myroom-avatar"
                    />
                    <div className="rooms-myroom-meta">
                      <div className="rooms-myroom-title-row">
                        <strong>{mr.name}</strong>
                        <span className={`rooms-myroom-status ${mr.status === 'live' ? 'is-live' : ''}`}>
                          {mr.status === 'live' ? 'LIVE' : 'Saved'}
                        </span>
                      </div>
                      <span className="rooms-myroom-code">
                        #{mr.room_code}{mr.bio ? ` · ${mr.bio}` : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="rooms-myroom-settings-btn"
                      onClick={() => {
                        setMyRoomsOpen(false);
                        openRoomSettingsModal(mr);
                      }}
                      aria-label={`Settings for ${mr.name}`}
                    >
                      ⚙
                    </button>
                    {!mr.is_permanent && (
                      <button
                        type="button"
                        className="rooms-myroom-settings-btn rooms-myroom-delete-btn"
                        disabled={roomSettingsBusy}
                        onClick={() => deleteOwnedRoom(mr)}
                        aria-label={`Delete ${mr.name}`}
                        title="Delete Room"
                      >
                        🗑
                      </button>
                    )}
                    <button
                      type="button"
                      className="rooms-myroom-open-btn"
                      disabled={Boolean(reopeningRoomId)}
                      onClick={() => handleReopenSavedRoom(mr)}
                    >
                      {reopeningRoomId === mr.id ? '...' : 'Open'}
                    </button>
                  </div>
                ))
              )}
            </div>

            <button
              type="button"
              className="rooms-create-submit"
              onClick={() => {
                setMyRoomsOpen(false);
                setCreateError('');
                setCreateOpen(true);
              }}
            >
              + Create New Room
            </button>
          </div>
        </div>
      )}

      {/* Room Settings Modal (Edit Name, Bio, Room Profile Picture, Delete) */}
      {renderRoomSettingsModal()}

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
