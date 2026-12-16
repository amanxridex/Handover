import crypto from 'node:crypto';

export const ADMIN_COOKIE_NAME = 'handover_admin_token';
const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const BOOT_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function sha256Buf(value) {
  return crypto.createHash('sha256').update(String(value ?? ''), 'utf8').digest();
}

function safeEqual(a, b) {
  return crypto.timingSafeEqual(sha256Buf(a), sha256Buf(b));
}

export function getAdminAuthConfig(env = process.env) {
  const username = String(env.ADMIN_USERNAME || 'yashsexy').trim();
  const password = String(env.ADMIN_PASSWORD || 'rajsexy');
  const baseSecret =
    env.ADMIN_SESSION_SECRET ||
    env.TURN_SHARED_SECRET ||
    env.DATABASE_URL ||
    BOOT_FALLBACK_SECRET;
  const signingSecret = crypto
    .createHmac('sha256', String(baseSecret))
    .update(`handover-admin-v1:${username}:${password}`)
    .digest('hex');

  return { username, password, signingSecret };
}

export function verifyAdminCredentials(inputUsername, inputPassword, config = getAdminAuthConfig()) {
  const cleanUser = String(inputUsername ?? '').trim();
  const cleanPass = String(inputPassword ?? '');
  if (!cleanUser || !cleanPass) return false;
  const userOk = safeEqual(cleanUser, config.username);
  const passOk = safeEqual(cleanPass, config.password);
  return userOk && passOk;
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

export function extractAdminToken(req) {
  const auth = String(req?.headers?.authorization || '');
  if (auth.toLowerCase().startsWith('bearer ')) {
    const tok = auth.slice(7).trim();
    if (tok) return tok;
  }
  const headerTok = String(req?.headers?.['x-admin-token'] || '').trim();
  if (headerTok) return headerTok;
  const cookies = parseCookies(req?.headers?.cookie || '');
  const cookieTok = String(cookies[ADMIN_COOKIE_NAME] || '').trim();
  return cookieTok || '';
}

export function serializeAdminCookie(token, { maxAgeSec = 86400, secure = false } = {}) {
  const safeVal = encodeURIComponent(String(token || ''));
  const parts = [
    `${ADMIN_COOKIE_NAME}=${safeVal}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(Number(maxAgeSec) || 0))}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function createAdminSessionManager({
  configProvider = () => getAdminAuthConfig(),
  ttlMs = DEFAULT_SESSION_TTL_MS,
  maxLoginAttempts = 10,
  windowMs = 60_000,
} = {}) {
  const revokedJtis = new Map();
  const failedAttempts = new Map();

  function pruneMaps(now = Date.now()) {
    if (revokedJtis.size > 0) {
      for (const [jti, exp] of revokedJtis.entries()) {
        if (exp <= now) revokedJtis.delete(jti);
      }
    }
    if (failedAttempts.size > 0) {
      for (const [ip, rec] of failedAttempts.entries()) {
        if (rec.resetAt <= now) failedAttempts.delete(ip);
      }
    }
  }

  function issueToken(username) {
    const cfg = configProvider();
    const now = Date.now();
    const expiresAtMs = now + ttlMs;
    const payload = {
      sub: username || cfg.username,
      jti: crypto.randomBytes(12).toString('hex'),
      iat: now,
      exp: expiresAtMs,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', cfg.signingSecret).update(encoded).digest('base64url');
    return {
      token: `${encoded}.${sig}`,
      username: payload.sub,
      expiresAt: new Date(expiresAtMs).toISOString(),
      maxAgeSec: Math.floor(ttlMs / 1000),
    };
  }

  function verifyToken(token) {
    if (!token || typeof token !== 'string') return null;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return null;
    const encoded = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    if (!encoded || !sig) return null;

    const cfg = configProvider();
    const expectedSig = crypto
      .createHmac('sha256', cfg.signingSecret)
      .update(encoded)
      .digest('base64url');
    if (!safeEqual(sig, expectedSig)) return null;

    let payload = null;
    try {
      payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    } catch {
      return null;
    }

    const now = Date.now();
    pruneMaps(now);
    if (!payload || typeof payload !== 'object') return null;
    if (payload.sub !== cfg.username) return null;
    if (!Number.isFinite(payload.exp) || payload.exp <= now) return null;
    if (payload.jti && revokedJtis.has(payload.jti)) return null;

    return {
      ok: true,
      username: payload.sub,
      jti: payload.jti,
      expiresAt: new Date(payload.exp).toISOString(),
    };
  }

  function revokeToken(token) {
    const verified = verifyToken(token);
    if (verified?.jti) {
      revokedJtis.set(verified.jti, Date.parse(verified.expiresAt) || Date.now() + ttlMs);
    }
  }

  function checkLoginRateLimit(ipKey = 'unknown') {
    const now = Date.now();
    pruneMaps(now);
    const rec = failedAttempts.get(ipKey);
    if (!rec || rec.resetAt <= now) return { allowed: true, retryAfterSec: 0 };
    if (rec.count >= maxLoginAttempts) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((rec.resetAt - now) / 1000)),
      };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  function recordFailedAttempt(ipKey = 'unknown') {
    const now = Date.now();
    const rec = failedAttempts.get(ipKey);
    if (!rec || rec.resetAt <= now) {
      failedAttempts.set(ipKey, { count: 1, resetAt: now + windowMs });
      return;
    }
    rec.count += 1;
  }

  function clearFailedAttempts(ipKey = 'unknown') {
    failedAttempts.delete(ipKey);
  }

  function authenticateRequest(req) {
    const token = extractAdminToken(req);
    return verifyToken(token);
  }

  return {
    issueToken,
    verifyToken,
    revokeToken,
    authenticateRequest,
    checkLoginRateLimit,
    recordFailedAttempt,
    clearFailedAttempts,
    verifyCredentials: (username, password) =>
      verifyAdminCredentials(username, password, configProvider()),
  };
}
