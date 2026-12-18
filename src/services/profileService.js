import {
  isSupabaseConfigured,
  resolveAwsEndpointUrl,
  supabase,
} from '../lib/supabase';
import {
  fetchRedisEndpoint,
  invalidateCachePrefix,
  invalidateServerRedisTags,
  withSwrCache,
} from './clientCache';
import { sendPriorityPushToRecipient } from './nativeNotifySender';
import {
  broadcastRealtimeEvent,
  sanitizeRealtimeAvatar,
} from './realtimeService';

const STORAGE_KEY = 'handover_profile_v1';
const SESSION_TOKEN_KEY = 'handover_session_token_v1';

const RESERVED_USERNAMES = new Set([
  'admin',
  'handover',
  'support',
  'oliviia_be',
  'root',
  'test',
  'taken',
]);

function isProfileComplete(record) {
  if (!record || !record.onboardingCompleted) return false;
  const setup = record.setupData;
  if (!setup?.username?.trim()) return false;
  return Boolean(record.id || setup?.name?.trim());
}

function sanitizeStoredMediaRef(raw, profileId, kind = 'avatar') {
  const val = String(raw || '');
  if (
    import.meta.env.PROD &&
    profileId &&
    val.startsWith('data:') &&
    val.length > 16000
  ) {
    return `/api/avatar?id=${profileId}&kind=${kind}`;
  }
  return val;
}

function mapDbRowToRecord(data, fallbackAvatar = '', fallbackLogo = '') {
  const avatar = sanitizeStoredMediaRef(
    data.avatar_url || fallbackAvatar || '',
    data.id,
    'avatar'
  );
  const logo = sanitizeStoredMediaRef(
    data.company_logo_url || fallbackLogo || '',
    data.id,
    'logo'
  );
  const parsedDiamonds = Number.isFinite(Number(data.diamonds))
    ? Number(data.diamonds)
    : 10000;
  return {
    id: data.id,
    onboardingCompleted: Boolean(data.onboarding_completed),
    diamonds: parsedDiamonds,
    setupData: {
      name: data.full_name,
      username: data.username,
      avatar,
      bio: data.bio || '',
      diamonds: parsedDiamonds,
    },
    roleDetails:
      data.role === 'founder'
        ? {
            role: 'founder',
            companyName: data.company_name || '',
            companyLogoUrl: logo,
            hasWebsite: Boolean(data.has_website),
            websiteUrl: data.website_url || '',
            instagram: data.instagram_handle || '',
            companyPitch: data.company_pitch || '',
            sector: data.sector || '',
          }
        : {
            role: 'creator',
            instagram: data.instagram_handle || '',
            contentTypes: data.content_types || [],
          },
  };
}

export function getStoredSessionToken() {
  try {
    return window.localStorage.getItem(SESSION_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredSessionToken(token) {
  try {
    if (token) {
      window.localStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getCachedDiamondBalance() {
  try {
    const stored = getStoredOnboardingState();
    const raw = stored?.diamonds ?? stored?.setupData?.diamonds;
    if (Number.isFinite(Number(raw))) {
      return Math.max(0, Math.floor(Number(raw)));
    }
  } catch {
    // Ignore storage error
  }
  return 10000;
}

export function updateCachedDiamondBalance(nextDiamonds) {
  const clean = Math.max(0, Math.floor(Number(nextDiamonds) || 0));
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        parsed.diamonds = clean;
        if (parsed.setupData) {
          parsed.setupData.diamonds = clean;
        }
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      }
    }
    window.dispatchEvent(
      new CustomEvent('handover-diamonds-updated', { detail: { diamonds: clean } })
    );
  } catch {
    // Ignore storage error
  }
  return clean;
}

export async function fetchMyDiamondBalance() {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) {
    return getCachedDiamondBalance();
  }
  try {
    const { data, error } = await supabase.rpc('get_my_diamond_balance', {
      p_session_token: token,
    });
    if (!error && data && Number.isFinite(Number(data.diamonds))) {
      return updateCachedDiamondBalance(Number(data.diamonds));
    }
  } catch {
    // Fall back to cached balance
  }
  return getCachedDiamondBalance();
}

const DAILY_REWARD_STATUS_KEY = 'handover_daily_diamonds_status_v1';

export function getCachedDailyDiamondStatus() {
  try {
    const raw = window.localStorage.getItem(DAILY_REWARD_STATUS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object' && parsed.ok) {
      return parsed;
    }
  } catch {
    // Ignore storage error
  }
  return null;
}

function cacheDailyDiamondStatus(statusObj) {
  if (!statusObj || typeof statusObj !== 'object') return;
  try {
    window.localStorage.setItem(DAILY_REWARD_STATUS_KEY, JSON.stringify(statusObj));
    window.dispatchEvent(
      new CustomEvent('handover-daily-status-updated', { detail: statusObj })
    );
  } catch {
    // Ignore storage error
  }
}

export async function fetchDailyDiamondStatus() {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) {
    return getCachedDailyDiamondStatus();
  }
  try {
    const { data, error } = await supabase.rpc('get_daily_diamond_status', {
      p_session_token: token,
    });
    if (!error && data?.ok) {
      if (Number.isFinite(Number(data.diamonds))) {
        updateCachedDiamondBalance(Number(data.diamonds));
      }
      cacheDailyDiamondStatus(data);
      return data;
    }
  } catch {
    // Return cached status when offline
  }
  return getCachedDailyDiamondStatus();
}

export async function claimDailyDiamondsReward() {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) {
    throw new Error('Sign in required to claim daily rewards.');
  }
  const { data, error } = await supabase.rpc('claim_daily_diamonds', {
    p_session_token: token,
  });
  if (error) {
    throw new Error(error.message || 'Could not claim daily reward.');
  }
  if (data && Number.isFinite(Number(data.diamonds))) {
    updateCachedDiamondBalance(Number(data.diamonds));
  }
  if (data) {
    cacheDailyDiamondStatus({
      ...data,
      ok: true,
    });
  }
  return data;
}

export async function fetchDiamondStoreConfig() {
  try {
    const res = await fetch(resolveAwsEndpointUrl('/api/stripe/config'), {
      cache: 'no-store',
    });
    const json = await res.json().catch(() => null);
    if (res.ok && json?.ok) {
      return json;
    }
  } catch {
    // Offline or pre-deploy fallback
  }
  return {
    ok: true,
    configured: false,
    webhookConfigured: false,
    mode: 'unconfigured',
    currency: 'inr',
  };
}

export async function fetchMyTopupOrders(limit = 12) {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) {
    return { ok: false, diamonds: getCachedDiamondBalance(), orders: [] };
  }
  try {
    const { data, error } = await supabase.rpc('get_my_diamond_topup_orders', {
      p_session_token: token,
      p_limit: limit,
    });
    if (!error && data?.ok) {
      if (Number.isFinite(Number(data.diamonds))) {
        updateCachedDiamondBalance(Number(data.diamonds));
      }
      return data;
    }
  } catch {
    // Ignore read error
  }
  return { ok: false, diamonds: getCachedDiamondBalance(), orders: [] };
}

export async function startStripeDiamondCheckout(packId) {
  const token = getStoredSessionToken();
  if (!token) {
    throw new Error('Sign in required to purchase diamonds.');
  }
  const winOrigin =
    typeof window !== 'undefined' &&
    window.location?.origin &&
    !(
      window.location.protocol === 'http:' &&
      window.location.hostname === 'localhost' &&
      window.location.port !== '5173'
    )
      ? window.location.origin
      : 'https://handover.playstax.xyz';

  const res = await fetch(resolveAwsEndpointUrl('/api/stripe/checkout'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-session-token': token,
    },
    body: JSON.stringify({
      packId,
      sessionToken: token,
      returnOrigin: winOrigin,
    }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) {
    const err = new Error(
      json?.message || json?.error || 'Could not start Stripe checkout.'
    );
    err.code = json?.error || 'CHECKOUT_FAILED';
    throw err;
  }
  return json;
}

export async function verifyStripeDiamondSession(sessionId) {
  const token = getStoredSessionToken();
  if (!token || !sessionId) {
    throw new Error('Missing session or Stripe checkout reference.');
  }
  const res = await fetch(resolveAwsEndpointUrl('/api/stripe/verify-session'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-session-token': token,
    },
    body: JSON.stringify({
      sessionId,
      sessionToken: token,
    }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(json?.error || 'Could not verify Stripe payment.');
  }
  if (Number.isFinite(Number(json?.diamonds))) {
    updateCachedDiamondBalance(Number(json.diamonds));
  }
  return json;
}

const AVATAR_FRAMES_STORAGE_KEY = 'handover_avatar_frames_v1';

export function getCachedAvatarFrames() {
  try {
    const raw = window.localStorage.getItem(AVATAR_FRAMES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') {
      return {
        equipped_frame_id: String(parsed.equipped_frame_id || ''),
        owned_frame_ids: Array.isArray(parsed.owned_frame_ids)
          ? parsed.owned_frame_ids
          : [],
      };
    }
  } catch {
    // Ignore storage error
  }
  return { equipped_frame_id: '', owned_frame_ids: [] };
}

function cacheAvatarFrames(frameData) {
  if (!frameData || typeof frameData !== 'object') return;
  const normalized = {
    equipped_frame_id: String(frameData.equipped_frame_id || ''),
    owned_frame_ids: Array.isArray(frameData.owned_frame_ids)
      ? frameData.owned_frame_ids
      : [],
  };
  try {
    window.localStorage.setItem(
      AVATAR_FRAMES_STORAGE_KEY,
      JSON.stringify(normalized)
    );
    window.dispatchEvent(
      new CustomEvent('handover-avatar-frames-updated', { detail: normalized })
    );
  } catch {
    // Ignore storage error
  }
}

export async function fetchMyAvatarFrames() {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) {
    return getCachedAvatarFrames();
  }
  try {
    const { data, error } = await supabase.rpc('get_my_avatar_frames', {
      p_session_token: token,
    });
    if (!error && data?.ok) {
      if (Number.isFinite(Number(data.diamonds))) {
        updateCachedDiamondBalance(Number(data.diamonds));
      }
      cacheAvatarFrames(data);
      return data;
    }
  } catch {
    // Fallback to cached frame state
  }
  return getCachedAvatarFrames();
}

export async function buyAndEquipAvatarFrame(frameId, autoEquip = true) {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) {
    throw new Error('Sign in required to buy avatar frames.');
  }
  const { data, error } = await supabase.rpc('buy_and_equip_avatar_frame', {
    p_session_token: token,
    p_frame_id: frameId,
    p_auto_equip: Boolean(autoEquip),
  });
  if (error) {
    throw new Error(error.message || 'Could not purchase frame.');
  }
  if (!data?.ok) {
    const err = new Error(data?.error || 'Could not purchase frame.');
    err.code = data?.error;
    err.required = data?.required;
    err.diamonds = data?.diamonds;
    throw err;
  }
  if (Number.isFinite(Number(data.diamonds))) {
    updateCachedDiamondBalance(Number(data.diamonds));
  }
  cacheAvatarFrames(data);
  invalidateCachePrefix('rooms:');
  invalidateServerRedisTags(['rooms']);
  return data;
}

export async function equipAvatarFrame(frameId = null) {
  const token = getStoredSessionToken();
  if (!token || !isSupabaseConfigured || !supabase) {
    throw new Error('Sign in required to update your avatar frame.');
  }
  const { data, error } = await supabase.rpc('equip_avatar_frame', {
    p_session_token: token,
    p_frame_id: frameId || null,
  });
  if (error) {
    throw new Error(error.message || 'Could not equip avatar frame.');
  }
  if (!data?.ok) {
    throw new Error(data?.error || 'Could not equip avatar frame.');
  }
  if (Number.isFinite(Number(data.diamonds))) {
    updateCachedDiamondBalance(Number(data.diamonds));
  }
  cacheAvatarFrames(data);
  invalidateCachePrefix('rooms:');
  invalidateServerRedisTags(['rooms']);
  return data;
}

const VERIFIED_TICKS_CACHE_KEY = 'handover_verified_ticks_v1';

export function getCachedVerifiedTicks() {
  try {
    const raw = window.localStorage.getItem(VERIFIED_TICKS_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ok: true,
        equipped_tick_id: String(parsed?.equipped_tick_id || ''),
        owned_tick_ids: Array.isArray(parsed?.owned_tick_ids) ? parsed.owned_tick_ids : [],
      };
    }
  } catch {
    // Ignore storage error
  }
  return { ok: true, equipped_tick_id: '', owned_tick_ids: [] };
}

export function cacheVerifiedTicks(data) {
  if (!data) return;
  const payload = {
    equipped_tick_id: String(data.equipped_tick_id || ''),
    owned_tick_ids: Array.isArray(data.owned_tick_ids) ? data.owned_tick_ids : [],
  };
  try {
    window.localStorage.setItem(VERIFIED_TICKS_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore
  }
  try {
    window.dispatchEvent(new CustomEvent('handover-verified-ticks-updated', { detail: payload }));
  } catch {
    // Ignore
  }
}

export async function fetchMyVerifiedTicks() {
  const token = getStoredSessionToken();
  if (!token) return getCachedVerifiedTicks();
  try {
    const resp = await fetch('/api/verified-ticks/me', {
      headers: { 'x-session-token': token },
    });
    const data = await resp.json().catch(() => null);
    if (resp.ok && data?.ok) {
      if (Number.isFinite(Number(data.diamonds))) {
        updateCachedDiamondBalance(Number(data.diamonds));
      }
      cacheVerifiedTicks(data);
      return data;
    }
  } catch {
    // Fallback to cached
  }
  return getCachedVerifiedTicks();
}

export async function buyVerifiedTick(tickId) {
  const token = getStoredSessionToken();
  if (!token) throw new Error('Sign in required to buy verified ticks.');
  const resp = await fetch('/api/verified-ticks/buy', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-session-token': token,
    },
    body: JSON.stringify({ tickId }),
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data?.ok) {
    const err = new Error(
      data?.error === 'INSUFFICIENT_DIAMONDS'
        ? `Need ${Number(data.required || 0).toLocaleString('en-IN')} 💎 (you have ${Number(data.diamonds || 0).toLocaleString('en-IN')} 💎)`
        : data?.error || 'Could not purchase verified tick.'
    );
    err.code = data?.error;
    err.required = data?.required;
    err.diamonds = data?.diamonds;
    throw err;
  }
  if (Number.isFinite(Number(data.diamonds))) {
    updateCachedDiamondBalance(Number(data.diamonds));
  }
  cacheVerifiedTicks(data);
  invalidateCachePrefix('feed:');
  invalidateCachePrefix('profile:');
  return data;
}

export async function equipVerifiedTick(tickId = null) {
  const token = getStoredSessionToken();
  if (!token) throw new Error('Sign in required to equip verified tick.');
  const resp = await fetch('/api/verified-ticks/equip', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-session-token': token,
    },
    body: JSON.stringify({ tickId: tickId || '' }),
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data?.ok) {
    throw new Error(data?.error || 'Could not update verified tick.');
  }
  cacheVerifiedTicks(data);
  invalidateCachePrefix('feed:');
  invalidateCachePrefix('profile:');
  return data;
}

export function persistLocalProfile(profileRecord) {
  let preservedDiamonds = profileRecord?.diamonds ?? profileRecord?.setupData?.diamonds;
  if (!Number.isFinite(Number(preservedDiamonds))) {
    try {
      const prevRaw = window.localStorage.getItem(STORAGE_KEY);
      const prevParsed = prevRaw ? JSON.parse(prevRaw) : null;
      if (Number.isFinite(Number(prevParsed?.diamonds))) {
        preservedDiamonds = Number(prevParsed.diamonds);
      }
    } catch {
      // Ignore storage error
    }
  }
  const safeRecord = profileRecord?.id
    ? {
        ...profileRecord,
        ...(Number.isFinite(Number(preservedDiamonds)) ? { diamonds: Number(preservedDiamonds) } : {}),
        setupData: {
          ...profileRecord.setupData,
          ...(Number.isFinite(Number(preservedDiamonds)) ? { diamonds: Number(preservedDiamonds) } : {}),
          avatar: sanitizeStoredMediaRef(
            profileRecord.setupData?.avatar || '',
            profileRecord.id,
            'avatar'
          ),
        },
        roleDetails:
          profileRecord.roleDetails?.role === 'founder'
            ? {
                ...profileRecord.roleDetails,
                companyLogoUrl: sanitizeStoredMediaRef(
                  profileRecord.roleDetails?.companyLogoUrl || '',
                  profileRecord.id,
                  'logo'
                ),
              }
            : profileRecord.roleDetails,
      }
    : profileRecord;

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(safeRecord));
  } catch {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          ...safeRecord,
          setupData: { ...safeRecord.setupData, avatar: '' },
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }
}

export function getStoredOnboardingState() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!isProfileComplete(parsed)) return null;

    // Prevent unauthenticated localStorage spoofing when Supabase auth is active
    if (isSupabaseConfigured && !getStoredSessionToken()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearStoredOnboardingState() {
  const token = getStoredSessionToken();
  invalidateCachePrefix('');
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(SESSION_TOKEN_KEY);
    window.localStorage.removeItem(DAILY_REWARD_STATUS_KEY);
    window.localStorage.removeItem(AVATAR_FRAMES_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  if (token && isSupabaseConfigured && supabase) {
    try {
      Promise.resolve(
        supabase.rpc('logout_session', { p_session_token: token })
      ).catch(() => {});
    } catch {
      // Ignore network / RPC cleanup errors during logout
    }
  }
}

export async function checkUsernameAvailable(username) {
  const clean = (username || '').trim().toLowerCase().replace(/^@+/, '');
  if (!clean || !/^[a-z0-9_]{3,20}$/.test(clean)) return false;
  if (RESERVED_USERNAMES.has(clean)) return false;

  if (!isSupabaseConfigured || !supabase) {
    return true;
  }

  try {
    const { data, error } = await supabase.rpc('is_username_available', {
      p_username: clean,
    });
    if (!error && typeof data === 'boolean') {
      return data;
    }
    const { data: rows, error: qErr } = await supabase
      .from('profiles')
      .select('id')
      .ilike('username', clean)
      .limit(1);
    if (!qErr && Array.isArray(rows)) {
      return rows.length === 0;
    }
  } catch {
    // Fall back gracefully when offline
  }

  return true;
}

export async function saveOnboardedProfile({ setupData, roleDetails }) {
  const cleanUsername = setupData.username.trim().toLowerCase().replace(/^@+/, '');
  const localProfile = {
    id: null,
    onboardingCompleted: true,
    setupData: {
      name: setupData.name.trim(),
      username: cleanUsername,
      avatar: setupData.avatar || '',
      phone: setupData.phone || '',
    },
    roleDetails,
    updatedAt: new Date().toISOString(),
  };

  if (!isSupabaseConfigured || !supabase) {
    persistLocalProfile(localProfile);
    return { profile: localProfile };
  }

  try {
    const { data, error } = await supabase.rpc('register_user_session', {
      p_full_name: localProfile.setupData.name,
      p_username: cleanUsername,
      p_password: setupData.password || '',
      p_avatar_url: localProfile.setupData.avatar || null,
      p_role: roleDetails.role,
      p_company_name:
        roleDetails.role === 'founder' ? roleDetails.companyName : null,
      p_company_logo_url:
        roleDetails.role === 'founder'
          ? roleDetails.companyLogoUrl || null
          : null,
      p_has_website:
        roleDetails.role === 'founder' ? Boolean(roleDetails.hasWebsite) : null,
      p_website_url:
        roleDetails.role === 'founder' ? roleDetails.websiteUrl || null : null,
      p_company_pitch:
        roleDetails.role === 'founder' ? roleDetails.companyPitch : null,
      p_sector: roleDetails.role === 'founder' ? roleDetails.sector : null,
      p_content_types:
        roleDetails.role === 'creator' ? roleDetails.contentTypes || [] : [],
      p_instagram_handle: roleDetails.instagram || null,
    });

    if (error) {
      const msg = `${error.code || ''} ${error.message || ''}`;
      if (msg.includes('23505') || msg.includes('USERNAME_TAKEN')) {
        return { error: 'USERNAME_TAKEN' };
      }
      if (msg.includes('WEAK_PASSWORD')) {
        return { error: 'WEAK_PASSWORD' };
      }
      return { error: error.message || 'REGISTRATION_FAILED' };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (row?.id && row?.session_token) {
      setStoredSessionToken(row.session_token);
      if (setupData.phone) {
        await supabase
          .from('profiles')
          .update({ phone: setupData.phone })
          .eq('id', row.id);
      }
      const synced = mapDbRowToRecord(
        row,
        localProfile.setupData.avatar,
        roleDetails.companyLogoUrl
      );
      synced.setupData.phone = setupData.phone || row.phone || '';
      persistLocalProfile(synced);
      invalidateCachePrefix('creators:');
      invalidateCachePrefix('founders:');
      invalidateCachePrefix('profile:');
      invalidateServerRedisTags([
        'creators',
        'founders',
        `profile:${cleanUsername}`,
        `profile:${row.id}`,
      ]);
      return { profile: synced };
    }
    return { error: 'REGISTRATION_FAILED' };
  } catch {
    return { error: 'Network error during registration. Please try again.' };
  }
}

export async function loginWithCredentials({ username, password }) {
  const cleanUsername = (username || '').trim().toLowerCase().replace(/^@+/, '');
  if (!cleanUsername || !password) {
    return { error: 'Please enter both username and password' };
  }

  if (!isSupabaseConfigured || !supabase) {
    return { error: 'Authentication service is unavailable' };
  }

  try {
    const { data, error } = await supabase.rpc('login_user_session', {
      p_username: cleanUsername,
      p_password: password,
    });

    if (error) {
      return { error: 'Unable to sign in right now. Please try again.' };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.id || !row?.session_token) {
      return { error: 'Invalid @username or password' };
    }

    setStoredSessionToken(row.session_token);
    const profile = mapDbRowToRecord(row);
    persistLocalProfile(profile);
    return { profile };
  } catch {
    return { error: 'Network error while signing in. Please try again.' };
  }
}

export async function syncProfileFromSupabase(stored) {
  if (!stored) return { valid: false };
  if (!isSupabaseConfigured || !supabase) {
    return { valid: true, profile: stored };
  }

  const token = getStoredSessionToken();
  if (!token) {
    return { valid: false };
  }

  try {
    const { data, error } = await supabase.rpc('validate_session', {
      p_session_token: token,
    });

    if (error) {
      // Transient network / server error: keep local UI alive until next check
      return { valid: true, profile: stored };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.id || !row?.onboarding_completed) {
      // Invalid, forged, or revoked session token -> force clean logout
      return { valid: false };
    }

    const hydrated = mapDbRowToRecord(
      row,
      stored.setupData?.avatar,
      stored.roleDetails?.companyLogoUrl
    );
    persistLocalProfile(hydrated);
    return { valid: true, profile: hydrated };
  } catch {
    return { valid: true, profile: stored };
  }
}

export async function searchProfilesByName({
  query,
  excludeProfileId,
  excludeUsername,
} = {}) {
  const sanitized = String(query || '')
    .trim()
    .replace(/[,()%_*]/g, '')
    .replace(/^@+/, '');

  if (!sanitized || !isSupabaseConfigured || !supabase) {
    return [];
  }

  const selfUsername = String(excludeUsername || '')
    .trim()
    .toLowerCase();

  return withSwrCache(
    `profile:search:${sanitized.toLowerCase()}:${excludeProfileId || 'none'}`,
    async () => {
      try {
        const isProd = Boolean(import.meta.env.PROD);
        const selectCols = isProd
          ? 'id, full_name, username, role, company_name, sector, company_pitch, bio, content_types'
          : 'id, full_name, username, avatar_url, role, company_name, sector, company_pitch, bio, content_types';

        let req = supabase
          .from('profiles')
          .select(selectCols)
          .eq('onboarding_completed', true)
          .or(
            `full_name.ilike.%${sanitized}%,username.ilike.%${sanitized}%,company_name.ilike.%${sanitized}%`
          )
          .order('created_at', { ascending: false })
          .limit(20);

        if (excludeProfileId) {
          req = req.neq('id', excludeProfileId);
        }

        const { data, error } = await req;
        if (error || !Array.isArray(data)) {
          return [];
        }

        return data
          .filter((row) => {
            if (excludeProfileId && row.id === excludeProfileId) return false;
            if (
              selfUsername &&
              String(row.username || '').trim().toLowerCase() === selfUsername
            ) {
              return false;
            }
            return true;
          })
          .map((row) => ({
            id: row.id,
            fullName: row.full_name || 'Handover Member',
            username: row.username || 'member',
            avatar: isProd
              ? `/api/avatar?id=${row.id}&kind=avatar`
              : row.avatar_url || '',
            role: row.role || 'creator',
            companyName: row.company_name || '',
            sector: row.sector || '',
            bio: row.bio || row.company_pitch || '',
            contentTypes: Array.isArray(row.content_types) ? row.content_types : [],
          }));
      } catch {
        return [];
      }
    },
    { ttlMs: 15000 }
  );
}

export async function fetchUserActiveTags(userId) {
  const cleanId = String(userId || '').trim();
  if (!isUuid(cleanId)) return [];
  try {
    const endpoint = resolveAwsEndpointUrl('/api/rpc/sync_and_get_user_tags');
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ p_user_id: cleanId }),
    });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      if (Array.isArray(json?.data)) return json.data;
    }
  } catch {
    // Fallback to supabase client below
  }
  if (!isSupabaseConfigured || !supabase) return [];
  try {
    const { data, error } = await supabase.rpc('sync_and_get_user_tags', {
      p_user_id: cleanId,
    });
    if (error || !Array.isArray(data)) return [];
    return data;
  } catch {
    return [];
  }
}

export async function fetchPublicProfileByUsername(username, { force = false } = {}) {
  const clean = String(username || '').trim().replace(/^@+/, '').toLowerCase();
  if (!clean || !isSupabaseConfigured || !supabase) {
    return null;
  }

  return withSwrCache(
    `profile:public:${clean}`,
    async () => {
      const redisProfile = await fetchRedisEndpoint(
        `/api/profile?mode=public&username=${encodeURIComponent(clean)}`,
        { force }
      );
      if (redisProfile?.id) {
        return redisProfile;
      }

      try {
        const isProd = Boolean(import.meta.env.PROD);
        const selectCols = isProd
          ? 'id, full_name, username, role, company_name, sector, company_pitch, bio, content_types, diamonds, gift_diamonds_sent, gift_diamonds_received, gifting_xp, profile_level, equipped_frame_id, equipped_tick_id'
          : 'id, full_name, username, avatar_url, role, company_name, company_logo_url, sector, company_pitch, bio, content_types, diamonds, gift_diamonds_sent, gift_diamonds_received, gifting_xp, profile_level, equipped_frame_id, equipped_tick_id';

        const { data, error } = await supabase
          .from('profiles')
          .select(selectCols)
          .ilike('username', clean)
          .limit(1)
          .maybeSingle();

        if (error || !data) {
          return null;
        }

        return {
          id: data.id,
          fullName: data.full_name || 'Handover Member',
          username: data.username || clean,
          avatar: isProd
            ? `/api/avatar?id=${data.id}&kind=avatar`
            : data.avatar_url || '',
          role: data.role || 'creator',
          companyName: data.company_name || '',
          companyLogoUrl: isProd
            ? data.role === 'founder'
              ? `/api/avatar?id=${data.id}&kind=logo`
              : ''
            : data.company_logo_url || '',
          sector: data.sector || '',
          companyPitch: data.company_pitch || '',
          bio: data.bio || data.company_pitch || '',
          contentTypes: Array.isArray(data.content_types) ? data.content_types : [],
          diamonds: Number.isFinite(Number(data.diamonds)) ? Number(data.diamonds) : 10000,
          giftDiamondsSent: Number(data.gift_diamonds_sent) || 0,
          giftDiamondsReceived: Number(data.gift_diamonds_received) || 0,
          giftingXp: Number(data.gifting_xp) || 0,
          profileLevel: Number(data.profile_level) || 1,
          equippedFrameId: data.equipped_frame_id || '',
          equippedTickId: data.equipped_tick_id || '',
        };
      } catch {
        return null;
      }
    },
    { ttlMs: 60000, force }
  );
}

export async function checkIsFollowingProfile(targetProfileId) {
  const token = getStoredSessionToken();
  if (!token || !targetProfileId || !isSupabaseConfigured || !supabase) {
    return false;
  }
  try {
    const { data, error } = await supabase.rpc('is_following_profile', {
      p_session_token: token,
      p_target_profile_id: targetProfileId,
    });
    if (error) return false;
    return Boolean(data);
  } catch {
    return false;
  }
}

export async function toggleFollowProfile(targetProfileId) {
  const token = getStoredSessionToken();
  if (!token || !targetProfileId || !isSupabaseConfigured || !supabase) {
    return { ok: false, error: 'Sign in required to follow users.' };
  }
  const me = getStoredOnboardingState();
  const selfId = me?.id || me?.profileId || '';
  if (selfId && selfId === targetProfileId) {
    return { ok: false, error: 'You cannot follow your own profile.' };
  }
  try {
    const { data, error } = await supabase.rpc('toggle_follow_profile', {
      p_session_token: token,
      p_target_profile_id: targetProfileId,
    });
    if (error || !data?.ok) {
      return {
        ok: false,
        error: data?.error || error?.message || 'Could not update follow status.',
      };
    }
    const actorId = selfId;
    invalidateCachePrefix('profile:overview:');
    invalidateServerRedisTags([
      `profile:${targetProfileId}`,
      actorId ? `profile:${actorId}` : null,
    ]);

    if (Boolean(data.following)) {
      const actorName =
        me?.setupData?.name || me?.setupData?.username || 'Someone';
      const safeAvatar = sanitizeRealtimeAvatar(
        me?.setupData?.avatar || '',
        actorId
      );

      broadcastRealtimeEvent(`notif:${targetProfileId}`, 'new_notification', {
        type: 'follow',
        actorId,
        actorName,
        actorAvatar: safeAvatar,
      });

      sendPriorityPushToRecipient({
        recipientId: targetProfileId,
        kind: 'follow',
        title: actorName,
        body: 'started following you',
        url: '/notifications',
        tag: `follow-${actorId || targetProfileId}`,
        icon: safeAvatar,
      });
    }
    return {
      ok: true,
      following: Boolean(data.following),
      followersCount: data.followersCount ?? 0,
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Network error.' };
  }
}

export async function fetchProfileGiftingStats(profileId = null, username = '') {
  const cleanUser = String(username || '').trim().replace(/^@+/, '');
  if (!isSupabaseConfigured || !supabase || (!profileId && !cleanUser)) {
    return null;
  }
  try {
    const { data, error } = await supabase.rpc('get_profile_gifting_stats', {
      p_profile_id: profileId || null,
      p_username: cleanUser || null,
    });
    if (!error && data?.ok) {
      return {
        giftDiamondsSent: Number(data.gift_diamonds_sent) || 0,
        giftDiamondsReceived: Number(data.gift_diamonds_received) || 0,
        giftingXp: Number(data.gifting_xp) || 0,
        profileLevel: Number(data.profile_level) || 1,
        diamonds: Number.isFinite(Number(data.diamonds)) ? Number(data.diamonds) : null,
      };
    }
  } catch {
    // Fallback to overview metrics
  }
  return null;
}
