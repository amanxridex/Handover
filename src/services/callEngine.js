import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { sendPriorityPushToRecipient } from './nativeNotifySender';
import { getStoredSessionToken } from './profileService';
import { broadcastRealtimeEvent, subscribeRealtimeChannel } from './realtimeService';
import { callNativeBridge } from '../utils/callNativeBridge';
import {
  playCallBusyTone,
  playCallConnectedTone,
  playCallEndedTone,
  startIncomingRingtone,
  startOutgoingRingback,
  stopAllCallSounds,
} from './soundService';

const INSTALLATION_ID_KEY = 'handover_installation_id_v1';

export const CALL_TERMINAL_STATES = new Set([
  'DECLINED',
  'CANCELLED',
  'MISSED',
  'BUSY',
  'FAILED',
  'ENDED',
]);

export function getInstallationId() {
  try {
    let id = window.localStorage.getItem(INSTALLATION_ID_KEY);
    if (!id) {
      id =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `inst-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      window.localStorage.setItem(INSTALLATION_ID_KEY, id);
    }
    return id;
  } catch {
    return `inst-${Date.now()}`;
  }
}

export function getRtcApiBase() {
  const raw =
    import.meta.env.VITE_RTC_API_URL ||
    import.meta.env.VITE_RTC_API_BASE ||
    '';
  if (raw) {
    return String(raw).replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname || '';
    if (host.endsWith('playstax.xyz')) {
      return 'https://rtc.playstax.xyz';
    }
  }
  return '';
}

async function callBackendApi(
  path,
  { method = 'GET', body = undefined, token, timeoutMs = 7500 } = {}
) {
  const base = getRtcApiBase();
  const url = base ? `${base}${path}` : null;
  if (!url || !token) return null;

  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;
  try {
    const res = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        Authorization: `Bearer ${token}`,
        'x-session-token': token,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller?.signal,
    });
    if (res.status >= 500 || res.status === 404) {
      return null;
    }
    const json = await res.json().catch(() => null);
    if (!json) return null;
    return { status: res.status, ...json };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function requireToken() {
  const token = getStoredSessionToken();
  if (!token) throw new Error('AUTHENTICATION_REQUIRED');
  return token;
}

export function formatCallStatusLabel(state, terminalBannerText = '') {
  if (terminalBannerText) return terminalBannerText;
  switch (state) {
    case 'INITIATED':
      return 'Calling...';
    case 'RINGING':
      return 'Ringing...';
    case 'ACCEPTED':
    case 'CONNECTING':
      return 'Connecting...';
    case 'ACTIVE':
      return 'Connected';
    case 'RECONNECTING':
      return 'Reconnecting...';
    case 'BUSY':
      return 'User busy';
    case 'MISSED':
      return 'No answer';
    case 'DECLINED':
      return 'Call declined';
    case 'CANCELLED':
    case 'ENDED':
      return 'Call ended';
    case 'FAILED':
      return 'Connection failed';
    default:
      return 'Calling...';
  }
}

export async function initiateVoiceCall({
  receiverId,
  originType = 'CHAT',
  originRoomId = null,
  idempotencyKey = null,
}) {
  const token = requireToken();
  const idem =
    idempotencyKey ||
    (typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  const apiRes = await callBackendApi('/api/calls/initiate', {
    method: 'POST',
    token,
    body: { receiverId, originType, originRoomId, idempotencyKey: idem },
  });
  if (apiRes) {
    if (apiRes.ok && apiRes.call) {
      callNativeBridge.startOutgoingCall(apiRes.call).catch(() => {});
    }
    return apiRes;
  }

  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: 'BACKEND_UNAVAILABLE' };
  }
  const { data, error } = await supabase.rpc('initiate_voice_call', {
    p_session_token: token,
    p_receiver_id: receiverId,
    p_origin_type: originType,
    p_origin_room_id: originRoomId,
    p_ring_timeout_seconds: 30,
    p_idempotency_key: idem,
  });
  if (error) return { ok: false, error: error.message || 'INITIATE_FAILED' };

  if (data?.ok && data?.call) {
    callNativeBridge.startOutgoingCall(data.call).catch(() => {});
    broadcastRealtimeEvent(`call_user:${receiverId}`, 'call.incoming', {
      call: { ...data.call, media_token: null },
      state_version: data.call.state_version,
    }).catch(() => {});
    sendPriorityPushToRecipient({
      recipientId: receiverId,
      kind: 'call',
      title: data.call.caller_name || 'Incoming Call',
      body: 'Incoming Handover Voice Call',
      url: '/',
      tag: `call-${data.call.id || receiverId}`,
      callData: data.call,
    });
  }
  return data;
}

export async function acknowledgeCallRinging(callId) {
  const token = getStoredSessionToken();
  if (!token || !callId) return null;
  const deviceId = getInstallationId();

  const apiRes = await callBackendApi(`/api/calls/${callId}/ringing`, {
    method: 'POST',
    token,
    body: { deviceId },
  });
  if (apiRes) return apiRes;

  if (!isSupabaseConfigured || !supabase) return null;
  const { data } = await supabase.rpc('mark_call_ringing', {
    p_session_token: token,
    p_call_id: callId,
    p_device_id: deviceId,
  });
  if (data?.ok && data?.call) {
    await broadcastRealtimeEvent(`call_user:${data.call.caller_id}`, 'call.ringing', {
      call: { ...data.call, media_token: null },
      state_version: data.call.state_version,
    });
  }
  return data;
}

async function recoverAcceptedCallState(callId, peerName, originalRes) {
  const errCode = originalRes?.error || '';
  if (
    originalRes?.already_accepted ||
    errCode === 'ALREADY_ACCEPTED_ON_DEVICE' ||
    errCode === 'CALL_ALREADY_RESOLVED'
  ) {
    const fresh = await fetchVoiceCallById(callId);
    if (fresh) {
      if (
        fresh.state === 'ACCEPTED' ||
        fresh.state === 'CONNECTING' ||
        fresh.state === 'ACTIVE' ||
        fresh.state === 'RECONNECTING'
      ) {
        callNativeBridge.acceptCall(callId, peerName || fresh.caller_name).catch(() => {});
        return { ok: true, idempotent: true, call: fresh };
      }
      return {
        ok: false,
        error: fresh.state === 'MISSED' ? 'CALL_EXPIRED' : 'CALL_ALREADY_RESOLVED',
        state: fresh.state,
        call: fresh,
      };
    }
  }
  return originalRes;
}

export async function acceptVoiceCall(callId, peerName = '') {
  if (!callId || callId === 'pending-call') {
    return { ok: false, error: 'INVALID_CALL_ID' };
  }
  const token = requireToken();
  const deviceId = getInstallationId();

  const apiRes = await callBackendApi(`/api/calls/${callId}/accept`, {
    method: 'POST',
    token,
    body: { deviceId },
  });
  if (apiRes) {
    if (apiRes.ok) {
      callNativeBridge.acceptCall(callId, peerName || apiRes.call?.caller_name).catch(() => {});
      return apiRes;
    }
    return recoverAcceptedCallState(callId, peerName, apiRes);
  }

  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: 'BACKEND_UNAVAILABLE' };
  }
  const { data, error } = await supabase.rpc('accept_voice_call', {
    p_session_token: token,
    p_call_id: callId,
    p_device_id: deviceId,
  });
  if (error) return { ok: false, error: error.message || 'ACCEPT_FAILED' };
  if (data?.ok && data?.call) {
    await broadcastRealtimeEvent(`call_user:${data.call.caller_id}`, 'call.accepted', {
      call: { ...data.call, media_token: null },
      state_version: data.call.state_version,
    });
    callNativeBridge.acceptCall(callId, peerName || data.call?.caller_name).catch(() => {});
    return data;
  }
  return recoverAcceptedCallState(callId, peerName, data || { ok: false, error: 'ACCEPT_FAILED' });
}

export async function declineVoiceCall(callId, reason = 'declined') {
  const token = requireToken();
  const apiRes = await callBackendApi(`/api/calls/${callId}/decline`, {
    method: 'POST',
    token,
    body: { reason },
  });
  callNativeBridge.declineCall(callId).catch(() => {});
  if (apiRes) return apiRes;

  if (!isSupabaseConfigured || !supabase) return { ok: false, error: 'BACKEND_UNAVAILABLE' };
  const { data, error } = await supabase.rpc('decline_voice_call', {
    p_session_token: token,
    p_call_id: callId,
    p_reason: reason,
  });
  if (error) return { ok: false, error: error.message || 'DECLINE_FAILED' };
  if (data?.ok && data?.call) {
    await broadcastRealtimeEvent(`call_user:${data.call.caller_id}`, 'call.declined', {
      call: { ...data.call, media_token: null },
      state_version: data.call.state_version,
    });
  }
  return data;
}

export async function cancelVoiceCall(callId) {
  if (!callId || callId === 'pending-call') return { ok: true };
  const token = requireToken();
  const apiRes = await callBackendApi(`/api/calls/${callId}/cancel`, {
    method: 'POST',
    token,
    body: {},
  });
  callNativeBridge.cancelCall(callId).catch(() => {});
  if (apiRes) {
    if (!apiRes.ok && apiRes.error === 'ALREADY_ACCEPTED') {
      return transitionVoiceCall(callId, 'end', 'caller_cancelled');
    }
    return apiRes;
  }

  if (!isSupabaseConfigured || !supabase) return { ok: false, error: 'BACKEND_UNAVAILABLE' };
  const { data, error } = await supabase.rpc('cancel_voice_call', {
    p_session_token: token,
    p_call_id: callId,
  });
  if (error) return { ok: false, error: error.message || 'CANCEL_FAILED' };
  if (!data?.ok && data?.error === 'ALREADY_ACCEPTED') {
    return transitionVoiceCall(callId, 'end', 'caller_cancelled');
  }
  if (data?.ok && data?.call) {
    await broadcastRealtimeEvent(`call_user:${data.call.receiver_id}`, 'call.cancelled', {
      call: { ...data.call, media_token: null },
      state_version: data.call.state_version,
    });
  }
  return data;
}

export async function transitionVoiceCall(callId, action, reason = null) {
  const token = getStoredSessionToken();
  if (!token || !callId) return null;

  const apiRes = await callBackendApi(`/api/calls/${callId}/${action}`, {
    method: 'POST',
    token,
    body: { reason, failed: action === 'end' && reason === 'connection_failed' },
  });
  if (action === 'end') {
    callNativeBridge.endCall(callId).catch(() => {});
  }
  if (apiRes) return apiRes;

  if (!isSupabaseConfigured || !supabase) return null;
  const nextStateMap = {
    connecting: 'CONNECTING',
    connected: 'ACTIVE',
    reconnecting: 'RECONNECTING',
    end: reason === 'connection_failed' ? 'FAILED' : 'ENDED',
  };
  const nextState = nextStateMap[action];
  if (!nextState) return null;

  const { data } = await supabase.rpc('transition_voice_call_state', {
    p_session_token: token,
    p_call_id: callId,
    p_next_state: nextState,
    p_reason: reason,
  });
  if (data?.ok && data?.call) {
    const eventName =
      nextState === 'ACTIVE'
        ? 'call.connected'
        : nextState === 'RECONNECTING'
          ? 'call.reconnecting'
          : nextState === 'FAILED'
            ? 'call.failed'
            : nextState === 'ENDED'
              ? 'call.ended'
              : 'call.connecting';
    await broadcastRealtimeEvent(`call_session:${callId}`, eventName, {
      call: { ...data.call, media_token: null },
      state_version: data.call.state_version,
    });
  }
  return data;
}

export async function updateVoiceCallMediaState(callId, isMuted, isSpeaking = false) {
  const token = getStoredSessionToken();
  if (!token || !callId) return null;

  const apiRes = await callBackendApi(`/api/calls/${callId}/media-state`, {
    method: 'POST',
    token,
    body: { isMuted: Boolean(isMuted), isSpeaking: Boolean(isSpeaking) },
  });
  if (apiRes) return apiRes;

  if (!isSupabaseConfigured || !supabase) return null;
  const { data } = await supabase.rpc('update_voice_call_media_state', {
    p_session_token: token,
    p_call_id: callId,
    p_is_muted: Boolean(isMuted),
    p_is_speaking: Boolean(isSpeaking),
  });
  return data;
}

export async function fetchMyActiveVoiceCallState() {
  const token = getStoredSessionToken();
  if (!token) return { incoming_call: null, outgoing_call: null, active_call: null };

  const apiRes = await callBackendApi('/api/calls/active', { method: 'GET', token });
  if (apiRes?.ok) return apiRes;

  if (!isSupabaseConfigured || !supabase) {
    return { incoming_call: null, outgoing_call: null, active_call: null };
  }
  const { data } = await supabase.rpc('get_my_voice_call_state', {
    p_session_token: token,
  });
  return data?.ok ? data : { incoming_call: null, outgoing_call: null, active_call: null };
}

export async function fetchVoiceCallById(callId) {
  const token = getStoredSessionToken();
  if (!token || !callId) return null;

  const apiRes = await callBackendApi(`/api/calls/${callId}`, { method: 'GET', token });
  if (apiRes?.ok) return apiRes.call;

  if (!isSupabaseConfigured || !supabase) return null;
  const { data } = await supabase.rpc('get_voice_call_by_id', {
    p_session_token: token,
    p_call_id: callId,
  });
  return data?.ok ? data.call : null;
}

export async function fetchVoiceCallHistory({ filter = 'all', limit = 30, offset = 0 } = {}) {
  const token = getStoredSessionToken();
  if (!token) return [];

  const apiRes = await callBackendApi(
    `/api/calls/history?filter=${encodeURIComponent(filter)}&limit=${limit}&offset=${offset}`,
    { method: 'GET', token }
  );
  if (apiRes?.ok && Array.isArray(apiRes.items)) return apiRes.items;

  if (!isSupabaseConfigured || !supabase) return [];
  const { data } = await supabase.rpc('get_voice_call_history', {
    p_session_token: token,
    p_filter: filter,
    p_limit: limit,
    p_offset: offset,
  });
  return Array.isArray(data?.items) ? data.items : [];
}

export async function registerDevicePushToken({ platform, pushToken, pushTokenType, appVersion = '1.0', notificationsEnabled = true }) {
  const token = getStoredSessionToken();
  if (!token || !pushToken) return { ok: false };
  const installationId = getInstallationId();

  const apiRes = await callBackendApi('/api/devices/register', {
    method: 'POST',
    token,
    body: {
      installationId,
      platform,
      pushToken,
      pushTokenType,
      appVersion,
      notificationsEnabled,
    },
  });
  if (apiRes) return apiRes;

  if (!isSupabaseConfigured || !supabase) return { ok: false };
  const { data } = await supabase.rpc('register_user_device', {
    p_session_token: token,
    p_installation_id: installationId,
    p_platform: platform,
    p_push_token: pushToken,
    p_push_token_type: pushTokenType,
    p_app_version: appVersion,
    p_notifications_enabled: notificationsEnabled,
  });
  return data || { ok: false };
}

export async function unregisterDeviceOnLogout() {
  const token = getStoredSessionToken();
  if (!token) return;
  const installationId = getInstallationId();

  await callBackendApi('/api/devices/unregister', {
    method: 'POST',
    token,
    body: { installationId },
  });

  if (isSupabaseConfigured && supabase) {
    await supabase
      .rpc('unregister_user_device', {
        p_session_token: token,
        p_installation_id: installationId,
      })
      .catch(() => {});
  }

  callNativeBridge.syncAuthContext({
    apiBaseUrl: '',
    sessionToken: '',
    userId: '',
    installationId,
  }).catch(() => {});
}

export async function fetchCallPrivacySettings() {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) {
    return {
      allow_voice_calls: true,
      who_can_call: 'everyone',
      call_notifications_enabled: true,
      call_ringtone_enabled: true,
      call_vibration_enabled: true,
      call_lockscreen_preview: true,
    };
  }
  const { data } = await supabase.rpc('get_call_privacy_settings', {
    p_session_token: token,
  });
  return data?.ok
    ? data
    : {
        allow_voice_calls: true,
        who_can_call: 'everyone',
        call_notifications_enabled: true,
        call_ringtone_enabled: true,
        call_vibration_enabled: true,
        call_lockscreen_preview: true,
      };
}

export async function saveCallPrivacySettings(patch = {}) {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) return null;
  const { data } = await supabase.rpc('save_call_privacy_settings', {
    p_session_token: token,
    p_allow_voice_calls: patch.allow_voice_calls ?? null,
    p_who_can_call: patch.who_can_call ?? null,
    p_call_notifications_enabled: patch.call_notifications_enabled ?? null,
    p_call_ringtone_enabled: patch.call_ringtone_enabled ?? null,
    p_call_vibration_enabled: patch.call_vibration_enabled ?? null,
    p_call_lockscreen_preview: patch.call_lockscreen_preview ?? null,
  });
  return data;
}

export async function blockUserForCalls(targetId) {
  const token = requireToken();
  const { data } = await supabase.rpc('block_user_for_calls', {
    p_session_token: token,
    p_target_id: targetId,
  });
  return data;
}

export async function unblockUserForCalls(targetId) {
  const token = requireToken();
  const { data } = await supabase.rpc('unblock_user_for_calls', {
    p_session_token: token,
    p_target_id: targetId,
  });
  return data;
}

export async function fetchBlockedUsersForCalls() {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) return [];
  const { data } = await supabase.rpc('get_blocked_users_for_calls', {
    p_session_token: token,
  });
  return Array.isArray(data) ? data : [];
}

/**
 * Subscribe to real-time call lifecycle events for the signed-in user,
 * coordinating WebSocket, native push bridge, ringtone/ringback audio, and state reconciliation.
 */
export function startCallEngineLifecycle({
  userId,
  onStateChange,
  onTerminalNotice,
  onNativeIncomingAction,
}) {
  if (!userId) return () => {};

  let stopped = false;
  let hasLiveCall = false;
  let pollTimer = null;
  let lastSeenVersionByCall = new Map();
  let lastNotifiedIncomingId = '';
  let lastSoundPhase = '';

  const applyCallState = (call, source = 'sync') => {
    if (stopped || !call) return;
    const callId = call.call_id || call.id;
    if (!callId) return;

    const state = call.state;
    // Ignore stale expired ringing sessions or already-finished calls during initial sync/poll
    if (
      (state === 'INITIATED' || state === 'RINGING') &&
      call.expires_at &&
      Date.parse(call.expires_at) < Date.now() - 2500
    ) {
      return;
    }
    if (
      CALL_TERMINAL_STATES.has(state) &&
      !lastSeenVersionByCall.has(callId) &&
      (source === 'poll' || source === 'ws_sync')
    ) {
      return;
    }

    const ver = Number(call.state_version || 1);
    const prevVer = lastSeenVersionByCall.get(callId) || 0;
    if (ver < prevVer) return;
    lastSeenVersionByCall.set(callId, ver);

    const isCaller = call.caller_id === userId;
    hasLiveCall = !CALL_TERMINAL_STATES.has(state);

    if (state === 'INITIATED' || state === 'RINGING') {
      if (isCaller) {
        if (lastSoundPhase !== `ringback:${callId}`) {
          lastSoundPhase = `ringback:${callId}`;
          startOutgoingRingback();
        }
      } else {
        if (lastNotifiedIncomingId !== callId) {
          lastNotifiedIncomingId = callId;
          acknowledgeCallRinging(callId).catch(() => {});
          if (callNativeBridge.isSupported()) {
            callNativeBridge.reportIncomingCall(call).catch(() => {});
          }
        }
        if (lastSoundPhase !== `ringtone:${callId}`) {
          lastSoundPhase = `ringtone:${callId}`;
          startIncomingRingtone({ nativeAlreadyRinging: callNativeBridge.isSupported() });
        }
      }
    } else if (state === 'ACCEPTED' || state === 'CONNECTING') {
      stopAllCallSounds();
      lastSoundPhase = '';
    } else if (state === 'ACTIVE') {
      if (lastSoundPhase !== `active:${callId}`) {
        lastSoundPhase = `active:${callId}`;
        playCallConnectedTone();
      }
    } else if (CALL_TERMINAL_STATES.has(state)) {
      if (state === 'BUSY') {
        playCallBusyTone();
      } else {
        playCallEndedTone();
      }
      lastSoundPhase = '';
      if (callNativeBridge.isSupported()) {
        callNativeBridge.endCall(callId).catch(() => {});
      }
      onTerminalNotice?.(call, source);
    }

    onStateChange?.(call, source);
  };

  const syncFromServer = async ({ force = false } = {}) => {
    if (stopped) return;
    if (
      !force &&
      typeof document !== 'undefined' &&
      document.visibilityState !== 'visible'
    ) {
      return;
    }
    const snap = await fetchMyActiveVoiceCallState();
    if (stopped) return;
    if (snap?.active_call) {
      applyCallState(snap.active_call, 'poll');
    } else if (snap?.outgoing_call) {
      applyCallState(snap.outgoing_call, 'poll');
    } else if (snap?.incoming_call) {
      applyCallState(snap.incoming_call, 'poll');
    } else {
      hasLiveCall = false;
      stopAllCallSounds();
      onStateChange?.(null, 'poll_clear');
    }
  };

  // Sync auth context & initialize native calling subsystem
  const token = getStoredSessionToken();
  if (callNativeBridge.isSupported() && token) {
    callNativeBridge.syncAuthContext({
      apiBaseUrl: getRtcApiBase(),
      sessionToken: token,
      userId,
      installationId: getInstallationId(),
    });
    callNativeBridge.initializeCalling({ userId }).then((res) => {
      if (res?.fcmToken) {
        registerDevicePushToken({
          platform: callNativeBridge.getPlatform(),
          pushToken: res.fcmToken,
          pushTokenType: callNativeBridge.getPlatform() === 'ios' ? 'apns_voip' : 'fcm',
        }).catch(() => {});
      }
      if (res?.voipToken) {
        registerDevicePushToken({
          platform: 'ios',
          pushToken: res.voipToken,
          pushTokenType: 'apns_voip',
        }).catch(() => {});
      }
    });

    callNativeBridge.getPendingCallAction().then((res) => {
      if (res?.action && res?.callId) {
        onNativeIncomingAction?.(res);
      }
    });
  }

  const events = [
    'call.incoming',
    'call.initiated',
    'call.ringing',
    'call.accepted',
    'call.declined',
    'call.cancelled',
    'call.connecting',
    'call.connected',
    'call.reconnecting',
    'call.missed',
    'call.busy',
    'call.failed',
    'call.ended',
    'call.state.sync',
    'call.notification.dismiss',
  ];

  const topic = `call_user:${userId}`;
  const unsubs = events.map((evName) =>
    subscribeRealtimeChannel(topic, evName, async (payload) => {
      if (stopped) return;
      if (evName === 'call.state.sync') {
        const next = payload?.active_call || payload?.outgoing_call || payload?.incoming_call || null;
        if (next) {
          applyCallState(next, 'ws_sync');
        } else {
          stopAllCallSounds();
          onStateChange?.(null, 'ws_sync_clear');
        }
        return;
      }

      if (evName === 'call.notification.dismiss') {
        stopAllCallSounds();
        if (payload?.reason !== 'accepted' && payload?.call_id && callNativeBridge.isSupported()) {
          callNativeBridge.endCall(payload.call_id).catch(() => {});
        }
        syncFromServer();
        return;
      }

      if (payload?.call) {
        // Fetch viewer-scoped call session if media_token is needed on acceptance
        if ((evName === 'call.accepted' || evName === 'call.connected') && !payload.call.media_token) {
          const fresh = await fetchVoiceCallById(payload.call.id || payload.call.call_id);
          if (fresh) {
            applyCallState(fresh, evName);
            return;
          }
        }
        applyCallState(payload.call, evName);
      } else {
        syncFromServer();
      }
    })
  );

  // Native bridge event listeners
  const nativeHandles = [];
  if (callNativeBridge.isSupported()) {
    callNativeBridge.onPushToken((ev) => {
      if (ev?.token) {
        registerDevicePushToken({
          platform: ev.platform || callNativeBridge.getPlatform(),
          pushToken: ev.token,
          pushTokenType: ev.tokenType || (callNativeBridge.getPlatform() === 'ios' ? 'apns_voip' : 'fcm'),
        }).catch(() => {});
      }
    }).then((h) => nativeHandles.push(h));

    callNativeBridge.onCallAccepted((ev) => {
      if (ev?.callId) {
        acceptVoiceCall(ev.callId).then((res) => {
          if (res?.call) applyCallState(res.call, 'native_accept');
        });
      }
    }).then((h) => nativeHandles.push(h));

    callNativeBridge.onCallDeclined((ev) => {
      if (ev?.callId) {
        declineVoiceCall(ev.callId, 'declined_native').then((res) => {
          if (res?.call) applyCallState(res.call, 'native_decline');
        });
      }
    }).then((h) => nativeHandles.push(h));

    callNativeBridge.onCallEnded((ev) => {
      if (ev?.callId) {
        transitionVoiceCall(ev.callId, 'end', ev.reason || 'ended_native').then((res) => {
          if (res?.call) applyCallState(res.call, 'native_end');
        });
      }
    }).then((h) => nativeHandles.push(h));

    callNativeBridge.onIncomingCall((ev) => {
      if (ev?.callId) {
        fetchVoiceCallById(ev.callId).then((call) => {
          if (call) applyCallState(call, 'native_incoming');
        });
      }
    }).then((h) => nativeHandles.push(h));
  }

  const schedulePoll = () => {
    if (stopped) return;
    const delayMs = hasLiveCall ? 4000 : 15000;
    pollTimer = setTimeout(async () => {
      await syncFromServer();
      schedulePoll();
    }, delayMs);
  };

  const onForegroundOrOnline = () => {
    if (stopped) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    syncFromServer({ force: true });
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('online', onForegroundOrOnline);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onForegroundOrOnline);
  }

  syncFromServer({ force: true }).finally(() => {
    schedulePoll();
  });

  return () => {
    stopped = true;
    if (pollTimer) clearTimeout(pollTimer);
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onForegroundOrOnline);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onForegroundOrOnline);
    }
    unsubs.forEach((u) => u());
    nativeHandles.forEach((h) => h?.remove?.());
    stopAllCallSounds();
  };
}
