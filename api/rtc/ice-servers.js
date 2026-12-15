import crypto from 'node:crypto';

export function buildTimeLimitedIceServers({
  userId,
  turnSecret = process.env.TURN_SHARED_SECRET || '',
  stunDomain = process.env.STUN_DOMAIN || 'stun.handover.example',
  turnDomain = process.env.TURN_DOMAIN || 'turn.handover.example',
  ttlSeconds = Number(process.env.TURN_CREDENTIAL_TTL_SECONDS || 3600),
}) {
  if (!turnSecret) {
    throw new Error('TURN_SHARED_SECRET_NOT_CONFIGURED');
  }

  const expiry = Math.floor(Date.now() / 1000) + ttlSeconds;
  const username = `${expiry}:${userId}`;
  const credential = crypto
    .createHmac('sha1', turnSecret)
    .update(username)
    .digest('base64');

  return {
    ttl: ttlSeconds,
    expiresAt: new Date(expiry * 1000).toISOString(),
    iceServers: [
      {
        urls: [`stun:${stunDomain}:3478`],
      },
      {
        urls: [
          `turn:${turnDomain}:3478?transport=udp`,
          `turn:${turnDomain}:3478?transport=tcp`,
          `turns:${turnDomain}:5349?transport=tcp`,
        ],
        username,
        credential,
      },
    ],
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  const authHeader = req.headers.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const sessionToken = bearer || String(req.headers['x-session-token'] || '').trim();

  if (!sessionToken) {
    return res.status(401).json({ ok: false, error: 'UNAUTHORIZED' });
  }

  const userId = crypto
    .createHash('sha256')
    .update(sessionToken)
    .digest('hex')
    .slice(0, 16);

  try {
    const payload = buildTimeLimitedIceServers({ userId });
    return res.status(200).json({ ok: true, ...payload });
  } catch (err) {
    return res.status(503).json({
      ok: false,
      error: err?.message || 'ICE_SERVER_UNAVAILABLE',
    });
  }
}
