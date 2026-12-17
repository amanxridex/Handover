import { isSupabaseConfigured, resolveAwsEndpointUrl, supabase } from '../lib/supabase';
import {
  fetchRedisEndpoint,
  getCachedValue,
  invalidateCachePrefix,
  invalidateServerRedisTags,
  withSwrCache,
} from './clientCache';
import { getStoredSessionToken } from './profileService';
import { broadcastRealtimeEvent, subscribeRealtimeChannel } from './realtimeService';

function compactRoomHostAvatar(room) {
  if (!room || typeof room !== 'object') return room;
  const rawAvatar = String(room.host_avatar || '');
  if (
    import.meta.env.PROD &&
    room.host_id &&
    (!rawAvatar || (rawAvatar.startsWith('data:') && rawAvatar.length > 16000))
  ) {
    return {
      ...room,
      host_avatar: `/api/avatar?id=${room.host_id}&kind=avatar`,
    };
  }
  return room;
}

export function getCachedPublicAudioRooms() {
  const cached = getCachedValue('rooms:public', { maxAgeMs: 120000 });
  return Array.isArray(cached) ? cached.map(compactRoomHostAvatar) : null;
}

function requireSession() {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) {
    throw new Error('AUTHENTICATION_REQUIRED');
  }
  return token;
}

export function roomChannelName(roomId) {
  return `audio_room:${roomId}`;
}

export function userRoomChannelName(userId) {
  return `audio_room_user:${userId}`;
}

export function roomsLobbyChannelName() {
  return 'rooms_lobby';
}

export function subscribeRoomsLobbyEvents(onEvent) {
  return subscribeRealtimeChannel(roomsLobbyChannelName(), 'lobby_sync', onEvent);
}

export function notifyRoomsLobby(payload = {}) {
  broadcastRealtimeEvent(roomsLobbyChannelName(), 'lobby_sync', {
    ts: Date.now(),
    ...payload,
  }).catch(() => {});
}

export function subscribeAudioRoomEvents(roomId, onEvent) {
  return subscribeRealtimeChannel(roomChannelName(roomId), 'room_sync', onEvent);
}

export function subscribeUserRoomNotifications(userId, onNotify) {
  return subscribeRealtimeChannel(userRoomChannelName(userId), 'room_notify', onNotify);
}

export async function createAudioRoom({ name, visibility }) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('create_audio_room', {
    p_session_token: token,
    p_name: name,
    p_visibility: visibility,
  });
  if (error) throw new Error(error.message || 'CREATE_ROOM_FAILED');
  invalidateCachePrefix('rooms:');
  invalidateServerRedisTags(['rooms']);
  notifyRoomsLobby({ type: 'room_created', roomId: data?.id });
  return data;
}

export async function listPublicAudioRooms({ force = false } = {}) {
  const rows = await withSwrCache(
    'rooms:public',
    async () => {
      const redisRows = await fetchRedisEndpoint('/api/founders?kind=rooms', { force });
      if (Array.isArray(redisRows)) {
        return redisRows.map(compactRoomHostAvatar);
      }

      const token = getStoredSessionToken();
      if (!token || !isSupabaseConfigured || !supabase) return [];
      const { data, error } = await supabase.rpc('list_public_audio_rooms', {
        p_session_token: token,
      });
      if (error || !Array.isArray(data)) return [];
      return data.map(compactRoomHostAvatar);
    },
    { ttlMs: 12000, force }
  );
  return Array.isArray(rows) ? rows : [];
}

export async function searchAudioRooms(query) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('search_audio_rooms', {
    p_session_token: token,
    p_query: query,
  });
  if (error) throw new Error(error.message || 'SEARCH_FAILED');
  return Array.isArray(data) ? data.map(compactRoomHostAvatar) : [];
}

export async function joinAudioRoom(roomId) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('join_audio_room', {
    p_session_token: token,
    p_room_id: roomId,
  });
  if (error) throw new Error(error.message || 'JOIN_FAILED');
  invalidateCachePrefix('rooms:');
  invalidateServerRedisTags(['rooms']);
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', { type: 'participant_joined', roomId }).catch(() => {});
  notifyRoomsLobby({ type: 'participant_joined', roomId });
  return data;
}

export async function joinOfficialSupportRoom() {
  const token = requireSession();
  const { data, error } = await supabase.rpc('join_official_support_room', {
    p_session_token: token,
  });
  if (error) throw new Error(error.message || 'SUPPORT_ROOM_JOIN_FAILED');
  const roomId = data?.room_id || data?.room_state?.room?.id;
  invalidateCachePrefix('rooms:');
  invalidateServerRedisTags(['rooms']);
  if (roomId) {
    broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', {
      type: 'participant_joined',
      roomId,
    }).catch(() => {});
    notifyRoomsLobby({ type: 'participant_joined', roomId });
  }
  return data;
}

export async function requestPrivateRoomJoin(roomId, modIds = [], requesterName = '') {
  const token = requireSession();
  const { data, error } = await supabase.rpc('request_private_room_join', {
    p_session_token: token,
    p_room_id: roomId,
  });
  if (error) throw new Error(error.message || 'REQUEST_JOIN_FAILED');
  await broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', { type: 'join_request', roomId });
  for (const modId of modIds) {
    await broadcastRealtimeEvent(userRoomChannelName(modId), 'room_notify', {
      type: 'private_join_request',
      roomId,
      message: `${requesterName || 'Someone'} wants to join your room.`,
    });
  }
  return data;
}

export async function resolvePrivateRoomJoin(requestId, decision, roomId, targetUserId) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('resolve_private_room_join', {
    p_session_token: token,
    p_request_id: requestId,
    p_decision: decision,
  });
  if (error) throw new Error(error.message || 'RESOLVE_JOIN_FAILED');
  if (roomId) {
    await broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', { type: 'join_resolved', roomId });
  }
  if (targetUserId) {
    await broadcastRealtimeEvent(userRoomChannelName(targetUserId), 'room_notify', {
      type: decision === 'accepted' ? 'join_accepted' : 'join_denied',
      roomId,
      message:
        decision === 'accepted'
          ? 'Your request to join the room has been accepted.'
          : 'Your request to join the room has been denied.',
    });
  }
  return data;
}

export async function requestToSpeak(roomId, modIds = [], requesterName = '') {
  const token = requireSession();
  const { data, error } = await supabase.rpc('request_to_speak', {
    p_session_token: token,
    p_room_id: roomId,
  });
  if (error) throw new Error(error.message || 'SPEAK_REQUEST_FAILED');
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', { type: 'speaker_request', roomId }).catch(() => {});
  for (const modId of modIds) {
    broadcastRealtimeEvent(userRoomChannelName(modId), 'room_notify', {
      type: 'speaker_request',
      roomId,
      message: `${requesterName || 'A listener'} raised their hand to speak.`,
    }).catch(() => {});
  }
  return data;
}

export async function resolveSpeakerRequest(requestId, decision, roomId, targetUserId) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('resolve_speaker_request', {
    p_session_token: token,
    p_request_id: requestId,
    p_decision: decision,
  });
  if (error) throw new Error(error.message || 'RESOLVE_SPEAKER_FAILED');
  if (roomId) {
    broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', { type: 'speaker_resolved', roomId }).catch(() => {});
  }
  if (targetUserId) {
    const msg =
      data?.expired
        ? 'Your request to speak has expired.'
        : decision === 'accepted'
          ? 'You are now a Speaker on Stage!'
          : 'Your request to speak was declined.';
    broadcastRealtimeEvent(userRoomChannelName(targetUserId), 'room_notify', {
      type: data?.expired ? 'speaker_expired' : decision === 'accepted' ? 'speaker_accepted' : 'speaker_denied',
      roomId,
      message: msg,
    }).catch(() => {});
  }
  return data;
}

export async function moderateRoomParticipant(roomId, targetUserId, action) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('moderate_room_participant', {
    p_session_token: token,
    p_room_id: roomId,
    p_target_user_id: targetUserId,
    p_action: action,
  });
  if (error) throw new Error(error.message || 'MODERATION_FAILED');
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', {
    type: 'moderation',
    action,
    targetUserId,
    roomId,
  }).catch(() => {});
  broadcastRealtimeEvent(userRoomChannelName(targetUserId), 'room_notify', {
    type: action,
    roomId,
  }).catch(() => {});
  return data;
}

export function broadcastRoomSpeakingState(roomId, userId, isMuted, isSpeaking) {
  if (!roomId || !userId) return;
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', {
    type: 'speaking_state',
    roomId,
    userId,
    isMuted: Boolean(isMuted),
    isSpeaking: Boolean(isSpeaking && !isMuted),
  }).catch(() => {});
}

export function broadcastRoomChatMessage(roomId, messageObj) {
  if (!roomId || !messageObj) return;
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', {
    type: 'room_chat',
    roomId,
    message: messageObj,
  }).catch(() => {});
}

export function broadcastRoomReaction(roomId, reactionObj) {
  if (!roomId || !reactionObj) return;
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', {
    type: 'room_reaction',
    roomId,
    reaction: reactionObj,
  }).catch(() => {});
}

export function broadcastRoomAvatarFrame(roomId, userId, equippedFrameId) {
  if (!roomId || !userId) return;
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', {
    type: 'frame_updated',
    roomId,
    userId,
    equippedFrameId: String(equippedFrameId || ''),
  }).catch(() => {});
  notifyRoomsLobby({ type: 'frame_updated', roomId });
}

export async function updateAudioRoomMicState(roomId, isMuted, isSpeaking = false, userId = null) {
  const token = requireSession();
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', {
    type: 'mic_state',
    roomId,
    userId,
    isMuted: Boolean(isMuted),
    isSpeaking: Boolean(isSpeaking && !isMuted),
  }).catch(() => {});
  const { data, error } = await supabase.rpc('update_audio_room_mic_state', {
    p_session_token: token,
    p_room_id: roomId,
    p_is_muted: isMuted,
    p_is_speaking: isSpeaking,
  });
  if (error) throw new Error(error.message || 'MIC_UPDATE_FAILED');
  return data;
}

export async function leaveAudioRoom(roomId) {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) return;
  await supabase.rpc('leave_audio_room', {
    p_session_token: token,
    p_room_id: roomId,
  });
  invalidateCachePrefix('rooms:');
  invalidateServerRedisTags(['rooms']);
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', { type: 'participant_left', roomId }).catch(() => {});
  notifyRoomsLobby({ type: 'participant_left', roomId });
}

export async function endAudioRoom(roomId) {
  const token = requireSession();
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', { type: 'room_ended', roomId }).catch(() => {});
  const { data, error } = await supabase.rpc('end_audio_room', {
    p_session_token: token,
    p_room_id: roomId,
  });
  if (error) throw new Error(error.message || 'END_ROOM_FAILED');
  invalidateCachePrefix('rooms:');
  invalidateServerRedisTags(['rooms']);
  notifyRoomsLobby({ type: 'room_ended', roomId });
  return data;
}

export async function getAudioRoomState(roomId) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('get_audio_room_state', {
    p_session_token: token,
    p_room_id: roomId,
  });
  if (error) throw new Error(error.message || 'ROOM_STATE_FAILED');
  return data;
}

export async function getMyAudioRoomNotifications() {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase.rpc('get_my_audio_room_notifications', {
    p_session_token: token,
  });
  if (error || !Array.isArray(data)) return [];
  return data;
}

export async function spendDiamondsForRoomSticker(roomId, stickerId, cost, targetUserId = null) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('spend_diamonds_for_room_sticker', {
    p_session_token: token,
    p_room_id: roomId,
    p_sticker_id: stickerId,
    p_cost: Number(cost) || 10,
    p_target_user_id: targetUserId || null,
  });
  if (error) {
    throw new Error(error.message || 'SPEND_DIAMONDS_FAILED');
  }
  if (data?.ok) {
    invalidateCachePrefix('profile:overview:');
    invalidateCachePrefix('profile:public:');
    if (targetUserId) {
      invalidateServerRedisTags([`profile:${targetUserId}`]);
    }
    try {
      window.dispatchEvent(
        new CustomEvent('handover-gifting-stats-updated', { detail: data })
      );
    } catch {
      // Ignore event error
    }
  }
  return data;
}

export async function updateAudioRoomAppearance(roomId, { theme = null, background_url = null } = {}) {
  const token = requireSession();
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', {
    type: 'room_appearance',
    roomId,
    ...(theme !== null ? { theme } : {}),
    ...(background_url !== null ? { background_url } : {}),
  }).catch(() => {});

  const { data, error } = await supabase.rpc('update_audio_room_appearance', {
    p_session_token: token,
    p_room_id: roomId,
    p_theme: theme,
    p_background_url: background_url,
  });
  if (error) throw new Error(error.message || 'UPDATE_ROOM_APPEARANCE_FAILED');
  return data;
}

export async function toggleAudioRoomSeatLock(roomId, seatIndex, locked) {
  const token = requireSession();
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', {
    type: 'seat_lock',
    roomId,
    seatIndex,
    locked: Boolean(locked),
  }).catch(() => {});

  const { data, error } = await supabase.rpc('toggle_audio_room_seat_lock', {
    p_session_token: token,
    p_room_id: roomId,
    p_seat_index: seatIndex,
    p_locked: Boolean(locked),
  });
  if (error) throw new Error(error.message || 'TOGGLE_SEAT_LOCK_FAILED');
  return data;
}

export async function takeAudioRoomSeat(roomId, seatIndex) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('take_audio_room_seat', {
    p_session_token: token,
    p_room_id: roomId,
    p_seat_index: seatIndex,
  });
  if (error) throw new Error(error.message || 'TAKE_SEAT_FAILED');
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', {
    type: 'seat_taken',
    roomId,
    seatIndex,
  }).catch(() => {});
  return data;
}

export async function listMyAudioRooms() {
  const token = getStoredSessionToken();
  if (!token) return [];
  const { data, error } = await supabase.rpc('list_my_audio_rooms', {
    p_session_token: token,
  });
  if (error || !Array.isArray(data)) return [];
  return data;
}

export async function reopenAudioRoom(roomId) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('reopen_audio_room', {
    p_session_token: token,
    p_room_id: roomId,
  });
  if (error) throw new Error(error.message || 'REOPEN_ROOM_FAILED');
  invalidateCachePrefix('rooms:');
  invalidateServerRedisTags(['rooms']);
  notifyRoomsLobby({ type: 'room_created', roomId });
  return data;
}

export async function updateAudioRoomSettings(
  roomId,
  { name = null, bio = null, avatar_url = null, visibility = null } = {}
) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('update_audio_room_settings', {
    p_session_token: token,
    p_room_id: roomId,
    p_name: name,
    p_bio: bio,
    p_avatar_url: avatar_url,
    p_visibility: visibility,
  });
  if (error) throw new Error(error.message || 'UPDATE_ROOM_SETTINGS_FAILED');
  invalidateCachePrefix('rooms:');
  invalidateServerRedisTags(['rooms']);
  broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', {
    type: 'room_settings',
    roomId,
    ...(data?.room || {}),
  }).catch(() => {});
  return data;
}

export async function deleteAudioRoom(roomId) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('delete_audio_room', {
    p_session_token: token,
    p_room_id: roomId,
  });
  if (error) throw new Error(error.message || 'DELETE_ROOM_FAILED');
  invalidateCachePrefix('rooms:');
  invalidateServerRedisTags(['rooms']);
  notifyRoomsLobby({ type: 'room_ended', roomId });
  return data;
}

export async function toggleAudioRoomFollow(roomId) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('toggle_audio_room_follow', {
    p_session_token: token,
    p_room_id: roomId,
  });
  if (error) throw new Error(error.message || 'TOGGLE_ROOM_FOLLOW_FAILED');
  return data;
}

export async function uploadRoomBackgroundImage(file, actorId = 'roomhost') {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('Please choose a valid image file.');
  }
  const safeActor = String(actorId || 'roomhost').replace(/[^a-zA-Z0-9_-]/g, '') || 'roomhost';
  const ext = (file.name?.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';

  // 1. Prefer direct Cloudflare R2 presigned PUT upload
  try {
    const presignRes = await fetch(resolveAwsEndpointUrl('/api/overs-upload'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: `roombg-${Date.now()}.${ext}`,
        contentType: file.type || 'image/jpeg',
        actorId: safeActor,
      }),
    });
    if (presignRes.ok) {
      const presign = await presignRes.json().catch(() => null);
      if (presign?.ok && presign.uploadUrl && presign.publicUrl) {
        const putRes = await fetch(presign.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
          body: file,
        });
        if (putRes.ok) {
          return { publicUrl: presign.publicUrl, storage: 'r2' };
        }
      }
    }
  } catch {
    // Fall back to direct AWS media endpoint below
  }

  // 2. Fallback to AWS server /api/storage/overs
  const uploadRes = await fetch(resolveAwsEndpointUrl('/api/storage/overs'), {
    method: 'POST',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'x-file-ext': ext,
      'x-actor-id': safeActor,
    },
    body: file,
  });
  if (!uploadRes.ok) {
    throw new Error('Could not upload room background image.');
  }
  const upJson = await uploadRes.json().catch(() => null);
  if (!upJson?.ok || !upJson.publicUrl) {
    throw new Error('Upload failed.');
  }
  return { publicUrl: upJson.publicUrl, storage: upJson.storage || 'aws' };
}
