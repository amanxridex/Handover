import { getStoredSessionToken } from './profileService';

const topicListeners = new Map(); // topic -> Map<event, Set<cb>>
const seenEventIds = new Set();
const pendingQueue = [];

let socket = null;
let socketReady = false;
let reconnectAttempt = 0;
let reconnectTimer = null;
let heartbeatTimer = null;

export function isRealtimeConnected() {
  return Boolean(socket && socketReady && socket.readyState === WebSocket.OPEN);
}

export function sanitizeRealtimeAvatar(avatar, profileId = '') {
  const val = String(avatar || '');
  if (val.startsWith('/api/avatar') || /^https?:\/\//i.test(val)) {
    return val;
  }
  if (val && val.length <= 2048) {
    return val;
  }
  if (profileId && import.meta.env.PROD) {
    return `/api/avatar?id=${profileId}&kind=avatar`;
  }
  return '';
}

function resolveSignalingUrl(token) {
  const explicit =
    import.meta.env.VITE_RTC_WS_URL || import.meta.env.VITE_SIGNALING_WS_URL;
  let base = explicit;
  if (!base && typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.hostname;
    if (window.location.port === '5173') {
      base = `${proto}//${host}:4000/ws`;
    } else if (host.endsWith('playstax.xyz')) {
      base = 'wss://rtc.playstax.xyz/ws';
    } else {
      base = `${proto}//${window.location.host}/ws`;
    }
  }
  if (!base) return '';
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}token=${encodeURIComponent(token)}`;
}

function sendFrame(frame) {
  const wire = JSON.stringify({
    id: frame.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ...frame,
  });
  if (socket && socket.readyState === WebSocket.OPEN && socketReady) {
    socket.send(wire);
  } else {
    pendingQueue.push(wire);
    if (pendingQueue.length > 200) pendingQueue.shift();
  }
}

function scheduleReconnect() {
  if (reconnectTimer || topicListeners.size === 0) return;
  const delayMs = Math.min(30000, 1000 * 2 ** reconnectAttempt);
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    ensureSocket();
  }, delayMs);
}

function ensureSocket() {
  if (typeof WebSocket === 'undefined') return;
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const token = getStoredSessionToken();
  if (!token) return;
  const url = resolveSignalingUrl(token);
  if (!url) return;

  try {
    socket = new WebSocket(url);
  } catch {
    scheduleReconnect();
    return;
  }

  socket.onopen = () => {
    reconnectAttempt = 0;
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
      }
    }, 20000);
  };

  socket.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }

    if (msg.type === 'ready') {
      socketReady = true;
      for (const topic of topicListeners.keys()) {
        socket.send(JSON.stringify({ type: 'subscribe', topic }));
      }
      while (pendingQueue.length > 0 && socket.readyState === WebSocket.OPEN) {
        socket.send(pendingQueue.shift());
      }
      return;
    }

    if (msg.type === 'event' && msg.topic && msg.event) {
      if (msg.id) {
        if (seenEventIds.has(msg.id)) return;
        seenEventIds.add(msg.id);
        if (seenEventIds.size > 4000) {
          seenEventIds.clear();
        }
      }
      const evMap = topicListeners.get(msg.topic);
      const set = evMap?.get(msg.event);
      if (!set || set.size === 0) return;
      for (const cb of Array.from(set)) {
        try {
          cb(msg.payload || {});
        } catch {
          // Isolate callback failures
        }
      }
    }
  };

  socket.onclose = () => {
    socketReady = false;
    socket = null;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    scheduleReconnect();
  };

  socket.onerror = () => {
    // onclose will trigger exponential backoff reconnect
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    reconnectAttempt = 0;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    ensureSocket();
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    reconnectAttempt = 0;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (!socket || socket.readyState === WebSocket.CLOSED || socket.readyState === WebSocket.CLOSING) {
      ensureSocket();
      return;
    }
    if (socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
      } catch {
        socketReady = false;
        socket = null;
        ensureSocket();
      }
    }
  });
}

export function subscribeRealtimeChannel(channelName, event, onMessage) {
  if (!channelName || !event || typeof onMessage !== 'function') {
    return () => {};
  }

  let evMap = topicListeners.get(channelName);
  const isNewTopic = !evMap;
  if (!evMap) {
    evMap = new Map();
    topicListeners.set(channelName, evMap);
  }
  let set = evMap.get(event);
  if (!set) {
    set = new Set();
    evMap.set(event, set);
  }
  set.add(onMessage);

  ensureSocket();
  if (isNewTopic && socketReady) {
    sendFrame({ type: 'subscribe', topic: channelName });
  }

  return () => {
    const currentMap = topicListeners.get(channelName);
    if (!currentMap) return;
    const listeners = currentMap.get(event);
    if (listeners) {
      listeners.delete(onMessage);
      if (listeners.size === 0) currentMap.delete(event);
    }
    if (currentMap.size === 0) {
      topicListeners.delete(channelName);
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'unsubscribe', topic: channelName }));
      }
    }
  };
}

export async function broadcastRealtimeEvent(channelName, event, payload) {
  if (!channelName || !event) return false;
  ensureSocket();
  sendFrame({
    type: 'broadcast',
    topic: channelName,
    event,
    payload: payload || {},
  });
  return true;
}
