import { isSupabaseConfigured, supabase } from '../lib/supabase';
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
  return Array.isArray(data) ? data : [];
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
  await broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', { type: 'participant_joined', roomId });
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
  await broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', { type: 'speaker_request', roomId });
  for (const modId of modIds) {
    await broadcastRealtimeEvent(userRoomChannelName(modId), 'room_notify', {
      type: 'speaker_request',
      roomId,
      message: `${requesterName || 'A listener'} is requesting permission to speak.`,
    });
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
    await broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', { type: 'speaker_resolved', roomId });
  }
  if (targetUserId) {
    const msg =
      data?.expired
        ? 'Your request to speak has expired.'
        : decision === 'accepted'
          ? 'Your request to speak has been accepted.'
          : 'Your request to speak has been denied.';
    await broadcastRealtimeEvent(userRoomChannelName(targetUserId), 'room_notify', {
      type: data?.expired ? 'speaker_expired' : decision === 'accepted' ? 'speaker_accepted' : 'speaker_denied',
      roomId,
      message: msg,
    });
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
  await broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', {
    type: 'moderation',
    action,
    targetUserId,
    roomId,
  });
  await broadcastRealtimeEvent(userRoomChannelName(targetUserId), 'room_notify', {
    type: action,
    roomId,
  });
  return data;
}

export async function updateAudioRoomMicState(roomId, isMuted, isSpeaking = false) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('update_audio_room_mic_state', {
    p_session_token: token,
    p_room_id: roomId,
    p_is_muted: isMuted,
    p_is_speaking: isSpeaking,
  });
  if (error) throw new Error(error.message || 'MIC_UPDATE_FAILED');
  await broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', {
    type: 'mic_state',
    roomId,
    isMuted,
    isSpeaking,
  });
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
  await broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', { type: 'participant_left', roomId });
}

export async function endAudioRoom(roomId) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('end_audio_room', {
    p_session_token: token,
    p_room_id: roomId,
  });
  if (error) throw new Error(error.message || 'END_ROOM_FAILED');
  invalidateCachePrefix('rooms:');
  invalidateServerRedisTags(['rooms']);
  await broadcastRealtimeEvent(roomChannelName(roomId), 'room_sync', { type: 'room_ended', roomId });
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
