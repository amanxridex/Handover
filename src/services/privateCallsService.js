import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { getStoredSessionToken } from './profileService';
import { broadcastRealtimeEvent, subscribeRealtimeChannel } from './realtimeService';
import { roomChannelName } from './audioRoomsService';

function requireSession() {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) {
    throw new Error('AUTHENTICATION_REQUIRED');
  }
  return token;
}

export function userCallChannelName(userId) {
  return `private_call_user:${userId}`;
}

export function callSessionChannelName(sessionId) {
  return `private_call_session:${sessionId}`;
}

export function subscribePrivateCallUserEvents(userId, onEvent) {
  return subscribeRealtimeChannel(userCallChannelName(userId), 'call_event', onEvent);
}

export function subscribePrivateCallSessionEvents(sessionId, onEvent) {
  return subscribeRealtimeChannel(callSessionChannelName(sessionId), 'call_sync', onEvent);
}

export async function getRoomParticipantProfile(roomId, targetUserId) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('get_room_participant_profile', {
    p_session_token: token,
    p_room_id: roomId,
    p_target_user_id: targetUserId,
  });
  if (error) throw new Error(error.message || 'PROFILE_LOAD_FAILED');
  return data;
}

export async function requestPrivateCall(receiverId, originRoomId) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('request_private_call', {
    p_session_token: token,
    p_receiver_id: receiverId,
    p_origin_room_id: originRoomId,
  });
  if (error) throw new Error(error.message || 'CALL_REQUEST_FAILED');
  await broadcastRealtimeEvent(userCallChannelName(receiverId), 'call_event', {
    type: 'incoming_call',
    requestId: data?.id,
  });
  return data;
}

export async function cancelPrivateCallRequest(requestId, receiverId) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('cancel_private_call_request', {
    p_session_token: token,
    p_request_id: requestId,
  });
  if (error) throw new Error(error.message || 'CANCEL_CALL_FAILED');
  if (receiverId) {
    await broadcastRealtimeEvent(userCallChannelName(receiverId), 'call_event', {
      type: 'call_cancelled',
      requestId,
    });
  }
  return data;
}

export async function respondPrivateCallRequest(requestId, decision, senderId, originRoomId) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('respond_private_call_request', {
    p_session_token: token,
    p_request_id: requestId,
    p_decision: decision,
  });
  if (error) throw new Error(error.message || 'CALL_RESPONSE_FAILED');
  if (senderId) {
    await broadcastRealtimeEvent(userCallChannelName(senderId), 'call_event', {
      type: decision === 'accepted' ? 'call_accepted' : 'call_declined',
      requestId,
      sessionId: data?.session_id || null,
      message: decision === 'declined' ? 'Your call request was declined.' : '',
    });
  }
  if (decision === 'accepted' && originRoomId) {
    await broadcastRealtimeEvent(roomChannelName(originRoomId), 'room_sync', {
      type: 'participants_moved_to_call',
      roomId: originRoomId,
    });
  }
  return data;
}

export async function markPrivateCallConnected(sessionId) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('mark_private_call_connected', {
    p_session_token: token,
    p_session_id: sessionId,
  });
  if (error) throw new Error(error.message || 'MARK_CONNECTED_FAILED');
  await broadcastRealtimeEvent(callSessionChannelName(sessionId), 'call_sync', {
    type: 'connected',
    sessionId,
  });
  return data;
}

export async function updatePrivateCallMediaState(sessionId, isMuted, isSpeaking = false) {
  const token = requireSession();
  const { data, error } = await supabase.rpc('update_private_call_media_state', {
    p_session_token: token,
    p_session_id: sessionId,
    p_is_muted: isMuted,
    p_is_speaking: isSpeaking,
  });
  if (error) throw new Error(error.message || 'MEDIA_STATE_FAILED');
  await broadcastRealtimeEvent(callSessionChannelName(sessionId), 'call_sync', {
    type: 'media_state',
    sessionId,
  });
  return data;
}

export async function endPrivateCall(sessionId, reason = 'completed') {
  const token = requireSession();
  const { data, error } = await supabase.rpc('end_private_call', {
    p_session_token: token,
    p_session_id: sessionId,
    p_reason: reason,
  });
  if (error) throw new Error(error.message || 'END_CALL_FAILED');
  await broadcastRealtimeEvent(callSessionChannelName(sessionId), 'call_sync', {
    type: 'ended',
    sessionId,
  });
  if (data?.other_user_id) {
    await broadcastRealtimeEvent(userCallChannelName(data.other_user_id), 'call_event', {
      type: 'call_ended',
      sessionId,
      message: 'Call ended.',
    });
  }
  return data;
}

export async function getMyPrivateCallState() {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) {
    return { incoming_request: null, outgoing_request: null, active_session: null };
  }
  const { data, error } = await supabase.rpc('get_my_private_call_state', {
    p_session_token: token,
  });
  if (error || !data) {
    return { incoming_request: null, outgoing_request: null, active_session: null };
  }
  return data;
}
