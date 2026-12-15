export const MAX_WS_PAYLOAD_BYTES = 65536;
export const HEARTBEAT_INTERVAL_MS = 25000;
export const ALLOWED_CLIENT_EVENTS = new Set([
  'subscribe',
  'unsubscribe',
  'broadcast',
  'ping',
  'ack',
  'typing',
]);

export function validateWsFrame(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'INVALID_FRAME' };
  }
  const type = String(raw.type || '');
  if (!ALLOWED_CLIENT_EVENTS.has(type)) {
    return { ok: false, error: 'UNSUPPORTED_EVENT_TYPE' };
  }
  if ((type === 'subscribe' || type === 'unsubscribe' || type === 'broadcast') && !raw.topic) {
    return { ok: false, error: 'MISSING_TOPIC' };
  }
  return { ok: true, type };
}

export function isAuthorizedTopicForUser(topic, userId) {
  const t = String(topic || '');
  if (t.startsWith('audio_room_user:') || t.startsWith('private_call_user:')) {
    const targetId = t.split(':')[1];
    return targetId === userId;
  }
  return (
    t.startsWith('audio_room:') ||
    t.startsWith('audio_room_rtc:') ||
    t.startsWith('private_call_session:') ||
    t.startsWith('private_call_rtc:') ||
    t.startsWith('chat:')
  );
}
