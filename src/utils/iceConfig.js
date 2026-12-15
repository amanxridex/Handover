import { getRtcApiBase } from '../services/callEngine';
import { getStoredSessionToken } from '../services/profileService';

const PUBLIC_STUN_FALLBACK = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

let cachedIce = null;
let cachedExpiresAt = 0;

export async function getHandoverIceServers({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedIce && now < cachedExpiresAt - 60000) {
    return cachedIce;
  }

  const token = getStoredSessionToken();
  const base = getRtcApiBase();
  const candidates = base ? [`${base}/api/rtc/ice-servers`, '/api/rtc/ice-servers'] : ['/api/rtc/ice-servers'];

  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}`, 'x-session-token': token } : {}),
        },
      });
      if (!res.ok) continue;
      const data = await res.json();
      if (data?.ok && Array.isArray(data.iceServers) && data.iceServers.length > 0) {
        cachedIce = data.iceServers;
        const ttlMs = Number(data.ttl || 3600) * 1000;
        cachedExpiresAt = now + ttlMs;
        return cachedIce;
      }
    } catch {
      // Try next candidate
    }
  }

  return PUBLIC_STUN_FALLBACK;
}
