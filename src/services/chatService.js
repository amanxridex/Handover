import {
  isSupabaseConfigured,
  resolveAwsEndpointUrl,
  supabase,
} from '../lib/supabase';
import {
  getCachedValue,
  invalidateCachePrefix,
  invalidateServerRedisTags,
  setCachedValue,
  withSwrCache,
} from './clientCache';
import { sendPriorityPushToRecipient } from './nativeNotifySender';
import { getStoredOnboardingState, getStoredSessionToken } from './profileService';
import {
  broadcastRealtimeEvent,
  sanitizeRealtimeAvatar,
} from './realtimeService';
import { formatDmPreviewText } from '../utils/overShare';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value) {
  return UUID_RE.test(String(value || ''));
}

export function canonicalChatTopic(userA, userB) {
  if (!isUuid(userA) || !isUuid(userB)) return '';
  return `chat:${[String(userA), String(userB)].sort().join(':')}`;
}

export function formatMessageTime(iso) {
  if (!iso) return 'Just Now';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Just Now';
  return date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatThreadTime(iso) {
  if (!iso) return 'Just Now';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 'Just Now';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Just Now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return formatMessageTime(iso);
  return 'Yesterday';
}

function compactChatAvatar(rawAvatar, id) {
  const val = String(rawAvatar || '');
  if (import.meta.env.PROD && id && isUuid(id) && (!val || val.length > 16000)) {
    return `/api/avatar?id=${id}&kind=avatar`;
  }
  return val;
}

function mapThreadRow(row) {
  return {
    id: row.id,
    shortName: row.shortName || row.name?.split(' ')[0] || 'Member',
    name: row.name || 'Handover Member',
    username: row.username || '',
    avatar: compactChatAvatar(row.avatar, row.id),
    equippedFrameId: row.equippedFrameId || row.equipped_frame_id || '',
    equippedTickId: row.equippedTickId || row.equipped_tick_id || '',
    preview: formatDmPreviewText(row.preview || ''),
    lastAt: row.lastAt || null,
    lastMessageId: row.lastMessageId || '',
    lastSenderId: row.lastSenderId || '',
    time: formatThreadTime(row.lastAt),
    isDbThread: true,
    messages: [],
  };
}

function mapDirectMessagesPayload(data) {
  const peer = data.peer
    ? {
        id: data.peer.id,
        shortName:
          data.peer.shortName ||
          data.peer.name?.split(' ')[0] ||
          'Member',
        name: data.peer.name || 'Handover Member',
        username: data.peer.username || '',
        avatar: compactChatAvatar(data.peer.avatar, data.peer.id),
        equippedFrameId:
          data.peer.equippedFrameId || data.peer.equipped_frame_id || '',
        equippedTickId:
          data.peer.equippedTickId || data.peer.equipped_tick_id || '',
      }
    : null;

  const messages = Array.isArray(data.messages)
    ? data.messages.map((m) => ({
        id: m.id,
        kind: m.kind || 'message',
        from: m.from === 'me' ? 'me' : 'them',
        text: m.text,
        createdAt: m.createdAt || null,
        time: formatMessageTime(m.createdAt),
        callId: m.callId || null,
        direction: m.direction || null,
        outcome: m.outcome || null,
        durationSeconds: typeof m.durationSeconds === 'number' ? m.durationSeconds : null,
      }))
    : [];

  return { peer, messages };
}

async function fetchChatApi(path, token, { force = false, timeoutMs = 6000 } = {}) {
  if (!import.meta.env.PROD || typeof window === 'undefined' || !token) {
    return null;
  }
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;
  try {
    const sep = path.includes('?') ? '&' : '?';
    const rawPath = force ? `${path}${sep}refresh=1` : path;
    const url = resolveAwsEndpointUrl(rawPath);
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    const json = await res.json();
    return json?.ok && json.data !== undefined ? json.data : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function sortThreadsByLatest(threads = []) {
  if (!Array.isArray(threads)) return [];
  return [...threads].sort((a, b) => {
    const ta = a?.lastAt ? Date.parse(a.lastAt) : 0;
    const tb = b?.lastAt ? Date.parse(b.lastAt) : 0;
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
}

export function upsertDmThreadInCache({
  peerId,
  peerName = '',
  peerAvatar = '',
  text = '',
  createdAt = '',
  lastMessageId = '',
  senderId = '',
  currentUserId = '',
  incrementUnread = false,
} = {}) {
  if (!isUuid(peerId)) return;
  const nowIso = createdAt || new Date().toISOString();
  const existingThreads = getCachedDirectThreads();
  if (Array.isArray(existingThreads)) {
    const prev = existingThreads.find((t) => t.id === peerId);
    const updatedRow = {
      ...(prev || {
        id: peerId,
        shortName: (peerName || 'Member').split(' ')[0],
        name: peerName || 'Handover Member',
        username: '',
        avatar: compactChatAvatar(peerAvatar, peerId),
        isDbThread: true,
        messages: [],
      }),
      name: prev?.name || peerName || 'Handover Member',
      shortName: prev?.shortName || (peerName || 'Member').split(' ')[0],
      avatar: prev?.avatar || compactChatAvatar(peerAvatar, peerId),
      preview: formatDmPreviewText(text) || prev?.preview || '',
      lastAt: nowIso,
      lastMessageId: lastMessageId || prev?.lastMessageId || '',
      lastSenderId: senderId || prev?.lastSenderId || '',
      time: 'Just Now',
      unreadCount: incrementUnread ? (prev?.unreadCount || 0) + 1 : 0,
      messages: [],
    };
    const nextList = sortThreadsByLatest([
      updatedRow,
      ...existingThreads.filter((t) => t.id !== peerId),
    ]);
    setCachedValue('chat:threads', nextList);
  }

  if (text) {
    const existingMsgs = getCachedDirectMessages(peerId);
    if (existingMsgs && Array.isArray(existingMsgs.messages)) {
      const msgId = lastMessageId || `rt-${Date.now()}`;
      const from = currentUserId && senderId === currentUserId ? 'me' : 'them';
      if (!existingMsgs.messages.some((m) => m.id === msgId)) {
        const nextMsg = {
          id: msgId,
          kind: 'message',
          from,
          text,
          createdAt: nowIso,
          time: formatMessageTime(nowIso),
        };
        setCachedValue(`chat:thread:${peerId}`, {
          ...existingMsgs,
          messages: [...existingMsgs.messages, nextMsg],
        });
      }
    }
  }
}

export function getCachedDirectThreads() {
  const cached = getCachedValue('chat:threads');
  return Array.isArray(cached) ? sortThreadsByLatest(cached) : null;
}

export function getCachedDirectMessages(peerId) {
  if (!isUuid(peerId)) return null;
  return getCachedValue(`chat:thread:${peerId}`);
}

export function preloadDirectThreadsMessages(threads, maxCount = 12) {
  if (!Array.isArray(threads) || threads.length === 0) return;
  const targets = threads
    .filter((t) => t?.id && isUuid(t.id) && !getCachedDirectMessages(t.id))
    .slice(0, maxCount);
  if (targets.length === 0) return;
  Promise.allSettled(
    targets.map((t) => fetchDirectMessages(t.id, { force: false }))
  ).catch(() => {});
}

export async function fetchMyDirectThreads({ force = false } = {}) {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) {
    return null;
  }

  try {
    return await withSwrCache(
      'chat:threads',
      async () => {
        const apiRows = await fetchChatApi('/api/chat?mode=threads', token, {
          force,
        });
        if (Array.isArray(apiRows)) {
          return apiRows.map(mapThreadRow);
        }

        const { data, error } = await supabase.rpc('get_my_direct_threads', {
          p_session_token: token,
        });
        if (error || !Array.isArray(data)) {
          throw new Error(error?.message || 'THREADS_FETCH_FAILED');
        }
        return data.map(mapThreadRow);
      },
      { ttlMs: 10000, force }
    );
  } catch {
    return null;
  }
}

export async function fetchDirectMessages(peerId, { force = false } = {}) {
  const token = getStoredSessionToken();
  if (!token || !isUuid(peerId) || !isSupabaseConfigured || !supabase) {
    return null;
  }

  return withSwrCache(
    `chat:thread:${peerId}`,
    async () => {
      const apiData = await fetchChatApi(
        `/api/chat?mode=messages&peerId=${encodeURIComponent(peerId)}`,
        token,
        { force }
      );
      if (apiData?.ok) {
        return mapDirectMessagesPayload(apiData);
      }

      try {
        const { data, error } = await supabase.rpc('get_direct_messages', {
          p_session_token: token,
          p_peer_id: peerId,
        });
        if (error || !data?.ok) {
          return null;
        }
        return mapDirectMessagesPayload(data);
      } catch {
        return null;
      }
    },
    { ttlMs: 10000, force }
  );
}

async function attemptSendMessage(token, recipientId, cleanText) {
  // Direct PostgreSQL RPC over active Supabase connection (fastest path)
  try {
    const { data, error } = await supabase.rpc('send_direct_message', {
      p_session_token: token,
      p_recipient_id: recipientId,
      p_body: cleanText,
    });

    if (!error && data?.ok && data?.message) {
      return { ok: true, message: data.message };
    }

    if (data?.error === 'UNAUTHORIZED' || data?.error === 'INVALID_MESSAGE') {
      return {
        ok: false,
        fatal: true,
        error: data.error,
      };
    }
  } catch {
    // Fall back to serverless API route if direct RPC encounters network transport fault
  }

  // Fallback to serverless API endpoint
  if (import.meta.env.PROD && typeof window !== 'undefined') {
    try {
      const res = await fetch(resolveAwsEndpointUrl('/api/chat'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ recipientId, body: cleanText }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.ok && json?.message) {
          return { ok: true, message: json.message };
        }
      }
      if (res.status === 401 || res.status === 400) {
        const errJson = await res.json().catch(() => ({}));
        return {
          ok: false,
          fatal: res.status === 401,
          error: errJson?.error || 'Failed to send message.',
        };
      }
    } catch {
      // Both routes failed
    }
  }

  return {
    ok: false,
    fatal: false,
    error: 'Could not send message. Tap to retry.',
  };
}

export async function sendDirectMessage(recipientId, text) {
  const token = getStoredSessionToken();
  const cleanText = String(text || '').trim();
  if (
    !token ||
    !isUuid(recipientId) ||
    !cleanText ||
    !isSupabaseConfigured ||
    !supabase
  ) {
    return { ok: false, error: 'Unable to send message right now.' };
  }

  const actor = getStoredOnboardingState();
  const senderId = actor?.id || actor?.profileId || '';
  const senderName =
    actor?.setupData?.name || actor?.setupData?.username || 'New Message';
  const safeRealtimeAvatar = sanitizeRealtimeAvatar(
    actor?.setupData?.avatar || '',
    senderId
  );
  const optimisticId = `dm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();

  const chatTopic = canonicalChatTopic(senderId, recipientId);
  const rtPayload = {
    id: optimisticId,
    senderId,
    senderName,
    senderAvatar: safeRealtimeAvatar,
    text: cleanText,
    createdAt: nowIso,
  };

  // 1. INSTANT PARALLEL REALTIME BROADCAST:
  // Dispatches to recipient within ~10ms without waiting for DB roundtrip
  broadcastRealtimeEvent(`dm:${recipientId}`, 'new_dm', rtPayload);
  if (chatTopic) {
    broadcastRealtimeEvent(chatTopic, 'new_dm', rtPayload);
  }

  try {
    let result = await attemptSendMessage(token, recipientId, cleanText);
    if (!result.ok && !result.fatal) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      result = await attemptSendMessage(token, recipientId, cleanText);
    }

    if (!result.ok || !result.message) {
      return {
        ok: false,
        error: result.error || 'Could not send message. Tap to retry.',
      };
    }

    const savedMsg = {
      id: result.message.id,
      from: 'me',
      text: result.message.text,
      createdAt: result.message.createdAt || nowIso,
      time: formatMessageTime(result.message.createdAt || nowIso),
    };

    // If confirmed ID is different from optimistic broadcast, send confirmed ID sync
    if (savedMsg.id !== optimisticId) {
      const confirmedPayload = {
        id: savedMsg.id,
        clientTempId: optimisticId,
        senderId,
        senderName,
        senderAvatar: safeRealtimeAvatar,
        text: savedMsg.text,
        createdAt: savedMsg.createdAt,
      };
      broadcastRealtimeEvent(`dm:${recipientId}`, 'new_dm', confirmedPayload);
      if (chatTopic) {
        broadcastRealtimeEvent(chatTopic, 'new_dm', confirmedPayload);
      }
    }

    // Keep local thread + inbox caches hot and invalidate server cache cleanly
    const confirmedIso = savedMsg.createdAt || nowIso;
    const existingCached = getCachedDirectMessages(recipientId);
    if (existingCached) {
      const nextMsgs = Array.isArray(existingCached.messages)
        ? [...existingCached.messages.filter((m) => m.id !== savedMsg.id), savedMsg]
        : [savedMsg];
      setCachedValue(`chat:thread:${recipientId}`, {
        ...existingCached,
        messages: nextMsgs,
      });
    }
    upsertDmThreadInCache({
      peerId: recipientId,
      text: savedMsg.text,
      createdAt: confirmedIso,
      lastMessageId: savedMsg.id,
      senderId,
      currentUserId: senderId,
      incrementUnread: false,
    });
    if (senderId) {
      invalidateServerRedisTags([`chat:${senderId}:${recipientId}`]);
    }

    // Trigger push notification to recipient's phone / background service worker
    sendPriorityPushToRecipient({
      recipientId,
      kind: 'dm',
      title: senderName,
      body: savedMsg.text,
      url: senderId ? `/chat/${senderId}` : '/chat',
      tag: senderId ? `dm-${senderId}` : `dm-${recipientId}`,
      icon: safeRealtimeAvatar,
    });

    return { ok: true, message: savedMsg };
  } catch (err) {
    return { ok: false, error: err?.message || 'Network error. Tap to retry.' };
  }
}

export async function deleteDirectMessage(peerId, messageId) {
  const token = getStoredSessionToken();
  const cleanMsgId = String(messageId || '').trim();
  if (!token || !isUuid(cleanMsgId)) {
    return { ok: false, error: 'Invalid message.' };
  }

  const actor = getStoredOnboardingState();
  const senderId = actor?.id || actor?.profileId || '';

  try {
    const res = await fetch(resolveAwsEndpointUrl('/api/chat'), {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'x-session-token': token,
      },
      body: JSON.stringify({ messageId: cleanMsgId, peerId }),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.ok) {
      return {
        ok: false,
        error: payload?.error || 'Could not delete message.',
      };
    }

    const existingCached = getCachedValue(`chat:thread:${peerId}`);
    if (existingCached && Array.isArray(existingCached.messages)) {
      setCachedValue(`chat:thread:${peerId}`, {
        ...existingCached,
        messages: existingCached.messages.filter((m) => m.id !== cleanMsgId),
      });
    }
    if (senderId && isUuid(peerId)) {
      invalidateServerRedisTags([`chat:${senderId}:${peerId}`]);
      const chatTopic = canonicalChatTopic(senderId, peerId);
      const delPayload = { messageId: cleanMsgId, senderId, peerId };
      broadcastRealtimeEvent(`dm:${peerId}`, 'delete_dm', delPayload);
      if (chatTopic) {
        broadcastRealtimeEvent(chatTopic, 'delete_dm', delPayload);
      }
    }

    return { ok: true, deletedId: cleanMsgId };
  } catch (err) {
    return { ok: false, error: err?.message || 'Could not delete message.' };
  }
}
