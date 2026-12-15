import { getStoredSessionToken } from '../services/profileService';

let cachedIce = null;
let cachedExpiresAt = 0;

export async function getHandoverIceServers({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedIce && now < cachedExpiresAt - 60000) {
    return cachedIce;
  }

  const token = getStoredSessionToken();
  const base = (
    import.meta.env.VITE_RTC_API_URL ||
    import.meta.env.VITE_RTC_API_BASE ||
    ''
  ).replace(/\/+$/, '');
  const res = await fetch(`${base}/api/rtc/ice-servers`, {
    method: 'GET',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}`, 'x-session-token': token } : {}),
    },
  });

  if (!res.ok) {
    throw new Error('ICE_SERVERS_UNAVAILABLE');
  }

  const data = await res.json();
  if (!data?.ok || !Array.isArray(data.iceServers)) {
    throw new Error('INVALID_ICE_SERVERS_RESPONSE');
  }

  cachedIce = data.iceServers;
  const ttlMs = Number(data.ttl || 3600) * 1000;
  cachedExpiresAt = now + ttlMs;
  return cachedIce;
}
