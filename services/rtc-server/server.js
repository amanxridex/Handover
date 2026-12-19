import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTimeLimitedIceServers } from '../../api/rtc/ice-servers.js';
import { setLocalInfra } from '../../api/_lib/redisCache.js';
import feedHandler from '../../api/feed.js';
import chatHandler from '../../api/chat.js';
import oversHandler from '../../api/overs.js';
import dealsHandler from '../../api/deals.js';
import foundersHandler from '../../api/founders.js';
import profileHandler from '../../api/profile.js';
import commentsHandler from '../../api/comments.js';
import avatarHandler from '../../api/avatar.js';
import catalogHandler from '../../api/catalog.js';
import invalidateHandler from '../../api/invalidate.js';
import oversUploadHandler, { uploadBufferToR2IfConfigured } from '../../api/overs-upload.js';
import { createPgSupabaseCompat } from '../aws/pgSupabaseCompat.js';
import {
  createAdminSessionManager,
  extractAdminToken,
  serializeAdminCookie,
} from '../aws/adminAuth.js';
import {
  executeAdminAction,
  fetchAdminDashboardData,
} from '../aws/adminDashboardService.js';
import {
  createStripeCheckoutOrder,
  getPublicStripeConfig,
  handleStripeWebhookEvent,
  verifyAndFulfillStripeSession,
} from '../aws/stripeService.js';
import { readJsonRequestBody, runApiHandler } from '../aws/httpCompat.js';
import { HandoverMediasoupEngine } from '../media/mediasoupEngine.js';
import { attachHandoverSignalingServer } from '../signaling/wsServer.js';
import { startOutboxWorker } from '../event-worker/outboxWorker.js';
import { HandoverPushDeliveryService } from '../push/pushDeliveryService.js';
import { HandoverCallController } from '../calls/callController.js';
import { startCallExpiryWorker } from '../calls/callExpiryWorker.js';
import { startRoomAutoEndWorker } from '../rooms/roomAutoEndWorker.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..', '..');
const DIST_DIR = path.join(APP_ROOT, 'dist');
const UPLOADS_DIR = process.env.UPLOADS_DIR || '/app/uploads';

const PORT = Number(process.env.PORT || 4000);
const ALLOWED_ORIGINS = (process.env.ALLOWED_WS_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ico': 'image/x-icon',
  '.apk': 'application/vnd.android.package-archive',
};

const API_ROUTE_MAP = {
  '/api/feed': feedHandler,
  '/api/chat': chatHandler,
  '/api/overs': oversHandler,
  '/api/deals': dealsHandler,
  '/api/founders': foundersHandler,
  '/api/profile': profileHandler,
  '/api/comments': commentsHandler,
  '/api/avatar': avatarHandler,
  '/api/catalog': catalogHandler,
  '/api/invalidate': invalidateHandler,
  '/api/overs-upload': oversUploadHandler,
};

let pgPool = null;
let pgCompat = null;
const dbUrl = process.env.DATABASE_URL || '';
const isLocalPostgres = Boolean(
  dbUrl &&
    (dbUrl.includes('localhost') ||
      dbUrl.includes('127.0.0.1') ||
      dbUrl.includes('@postgres:'))
);
if (dbUrl) {
  const { Pool } = await import('pg');
  pgPool = new Pool({
    connectionString: dbUrl,
    max: 16,
    ...(!isLocalPostgres ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  pgCompat = createPgSupabaseCompat(pgPool);
}

let redisPub = null;
let redisSub = null;
if (process.env.REDIS_URL) {
  const { default: Redis } = await import('ioredis');
  redisPub = new Redis(process.env.REDIS_URL);
  redisSub = new Redis(process.env.REDIS_URL);
}

setLocalInfra({ pgPool, redis: redisPub });

const VERIFIED_TICK_PRICES = {
  '01-blue': 1000000,
  '02-gold': 2000000,
  '03-platinum-double': 3500000,
  '04-emerald': 5000000,
  '05-ruby': 7500000,
  '06-amethyst': 10000000,
  '07-rose-gold': 15000000,
  '08-diamond-double': 25000000,
  '09-obsidian-double': 50000000,
  '10-royal-prism-double': 100000000,
};

let verifiedTicksSchemaReady = false;
async function ensureVerifiedTicksSchema() {
  if (verifiedTicksSchemaReady || !pgPool) return;
  await pgPool.query(`
    ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS equipped_tick_id text DEFAULT '';
    CREATE TABLE IF NOT EXISTS public.user_verified_ticks (
      profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
      tick_id text NOT NULL,
      purchased_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (profile_id, tick_id)
    );
  `);
  verifiedTicksSchemaReady = true;
}
if (pgPool) {
  ensureVerifiedTicksSchema().catch(() => {});
}

try {
  fs.mkdirSync(path.join(UPLOADS_DIR, 'overs'), { recursive: true });
  fs.mkdirSync(path.join(UPLOADS_DIR, 'catalog'), { recursive: true });
} catch {
  // Ignore if read-only in unit checks
}

async function verifySession(token) {
  if (!token || typeof token !== 'string') return null;
  const cacheKey = `handover:rtc:sess:${crypto
    .createHash('sha256')
    .update(token)
    .digest('hex')
    .slice(0, 24)}`;

  if (redisPub) {
    try {
      const cachedUid = await redisPub.get(cacheKey);
      if (cachedUid) return cachedUid;
    } catch {
      // Continue to Postgres verification
    }
  }

  if (pgPool) {
    try {
      const { rows } = await pgPool.query(
        'select public.verify_session_token($1) as uid',
        [token]
      );
      const uid = rows[0]?.uid || null;
      if (uid && redisPub) {
        redisPub.set(cacheKey, uid, 'EX', 90).catch(() => {});
      }
      return uid;
    } catch {
      return null;
    }
  }
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

async function readRawRequestBody(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function serveStaticFile(res, filePath, cacheControl = 'public, max-age=31536000, immutable') {
  const ext = path.extname(filePath).toLowerCase();
  const ct = MIME_MAP[ext] || 'application/octet-stream';
  res.setHeader('Content-Type', ct);
  res.setHeader('Cache-Control', cacheControl);
  fs.createReadStream(filePath).pipe(res);
}

const mediaEngine = new HandoverMediasoupEngine({
  announcedIp: process.env.MEDIASOUP_ANNOUNCED_IP || '127.0.0.1',
  rtcMinPort: Number(process.env.RTC_MIN_PORT || 40000),
  rtcMaxPort: Number(process.env.RTC_MAX_PORT || 40100),
});

const pushService = new HandoverPushDeliveryService({ pgPool });
const adminAuth = createAdminSessionManager();
let signaling = null;

const callController = new HandoverCallController({
  pgPool,
  signaling: null,
  pushService,
  verifySession,
});

const SAFE_QUERY_TABLES = new Set([
  'posts',
  'post_counters',
  'post_likes',
  'post_comments',
  'comment_likes',
  'overs',
  'over_likes',
  'over_comments',
  'profiles',
  'follows',
  'notifications',
  'brand_deals',
  'brand_deal_applications',
  'user_feedback',
  'user_settings',
]);

const FORBIDDEN_SELECT_RE = /\b(password_hash|passcode_hash|token_hash)\b/i;

function invalidateTableCachesInBg(table) {
  if (!redisPub) return;
  const keys = [];
  if (table === 'posts' || table === 'post_likes' || table === 'post_counters' || table === 'post_comments') {
    keys.push('handover:feed:posts:v2', 'handover:feed:posts:v1');
  } else if (table === 'overs' || table === 'over_likes' || table === 'over_comments') {
    keys.push('handover:overs:feed:v1', 'handover:overs:feed:v1:15', 'handover:overs:feed:v1:20');
  } else if (table === 'brand_deals') {
    keys.push('handover:deals:active:v1');
  } else if (table === 'profiles') {
    keys.push('handover:founders:directory:v2', 'handover:creators:directory:v1');
  }
  if (keys.length > 0) {
    redisPub.del(...keys).catch(() => {});
  }
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, x-session-token, x-admin-token, x-file-ext, x-actor-id');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/health') {
    const mem = process.memoryUsage();
    const activeCalls = await callController.getConcurrentCallCount();
    sendJson(res, 200, {
      ok: true,
      status: 'healthy',
      fullApi: true,
      localPostgres: isLocalPostgres,
      rssMb: Math.round(mem.rss / 1048576),
      wsConnections: signaling ? signaling.getMetrics().activeConnections : 0,
      concurrentCalls: activeCalls,
      fcmConfigured: pushService.isFcmConfigured(),
      apnsConfigured: pushService.isApnsConfigured(),
    });
    return;
  }

  if (url.pathname === '/metrics') {
    const mem = process.memoryUsage();
    const sigMetrics = signaling ? signaling.getMetrics() : { activeConnections: 0, activeTopics: 0, eventsBroadcasted: 0, rateLimitedDrops: 0 };
    const medMetrics = mediaEngine.getMetrics();
    const callMetrics = callController.getMetrics();
    const pushMetrics = pushService.getMetrics();
    const activeCalls = await callController.getConcurrentCallCount();
    const lines = [
      `handover_ws_connections ${sigMetrics.activeConnections}`,
      `handover_ws_topics ${sigMetrics.activeTopics}`,
      `handover_ws_events_total ${sigMetrics.eventsBroadcasted}`,
      `handover_ws_rate_limited_total ${sigMetrics.rateLimitedDrops}`,
      `handover_mediasoup_worker_active ${medMetrics.workerActive ? 1 : 0}`,
      `handover_mediasoup_routers ${medMetrics.activeRouters}`,
      `handover_calls_concurrent ${activeCalls}`,
      `handover_calls_initiated_total ${callMetrics.initiatedTotal}`,
      `handover_calls_ring_acks_total ${callMetrics.ringAcksTotal}`,
      `handover_calls_accepted_total ${callMetrics.acceptedTotal}`,
      `handover_calls_connected_total ${callMetrics.connectedTotal}`,
      `handover_calls_failed_total ${callMetrics.failedTotal}`,
      `handover_calls_declined_total ${callMetrics.declinedTotal}`,
      `handover_calls_cancelled_total ${callMetrics.cancelledTotal}`,
      `handover_calls_missed_total ${callMetrics.missedTotal}`,
      `handover_calls_busy_total ${callMetrics.busyTotal}`,
      `handover_calls_avg_setup_latency_ms ${callMetrics.avgSetupLatencyMs}`,
      `handover_calls_avg_ring_ack_latency_ms ${callMetrics.avgRingAckLatencyMs}`,
      `handover_push_fcm_sent_total ${pushMetrics.fcmSent}`,
      `handover_push_fcm_errors_total ${pushMetrics.fcmErrors}`,
      `handover_push_apns_sent_total ${pushMetrics.apnsSent}`,
      `handover_push_apns_errors_total ${pushMetrics.apnsErrors}`,
      `handover_push_tokens_revoked_total ${pushMetrics.tokensRevoked}`,
      `handover_push_queue_depth ${pushMetrics.queueDepth}`,
      `handover_process_rss_bytes ${mem.rss}`,
      `handover_process_heap_used_bytes ${mem.heapUsed}`,
    ];
    res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
    res.end(lines.join('\n') + '\n');
    return;
  }

  if (url.pathname === '/api/rtc/ice-servers' && req.method === 'GET') {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ')
      ? auth.slice(7).trim()
      : String(req.headers['x-session-token'] || '').trim();
    const userId = await verifySession(token);
    if (!userId) {
      sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
      return;
    }
    try {
      const ice = buildTimeLimitedIceServers({ userId });
      sendJson(res, 200, { ok: true, ...ice });
    } catch (err) {
      sendJson(res, 503, { ok: false, error: err?.message || 'ICE_UNAVAILABLE' });
    }
    return;
  }

  // Generic self-hosted PostgreSQL RPC bridge (replaces remote Supabase REST RPC)
  if (url.pathname.startsWith('/api/rpc/') && req.method === 'POST') {
    if (!pgCompat) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    const fnName = url.pathname.slice('/api/rpc/'.length).replace(/\/+$/, '');
    try {
      const params = await readJsonRequestBody(req, 16 * 1024 * 1024);
      const result = await pgCompat.rpc(fnName, params);
      if (result.error) {
        sendJson(res, 400, result);
        return;
      }
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { data: null, error: { message: err?.message || 'RPC_BAD_REQUEST' } });
    }
    return;
  }

  // Safe self-hosted PostgreSQL Table Query bridge for .from(...) calls
  if (url.pathname === '/api/query' && req.method === 'POST') {
    if (!pgCompat) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    try {
      const body = await readJsonRequestBody(req, 16 * 1024 * 1024);
      const table = String(body?.table || '').trim();
      if (!SAFE_QUERY_TABLES.has(table)) {
        sendJson(res, 403, { data: null, error: { message: `FORBIDDEN_TABLE:${table}` } });
        return;
      }

      const mode = String(body?.mode || 'select').trim();
      const selectCols = String(body?.selectCols || '*').trim();
      if (FORBIDDEN_SELECT_RE.test(selectCols) || (body?.returnSelect && FORBIDDEN_SELECT_RE.test(String(body.returnSelect)))) {
        sendJson(res, 403, { data: null, error: { message: 'FORBIDDEN_COLUMN' } });
        return;
      }

      let q = pgCompat.from(table);
      if (mode === 'insert') {
        q = q.insert(body.rows);
        if (body.returnSelect) q = q.select(body.returnSelect);
      } else if (mode === 'upsert') {
        q = q.upsert(body.rows, { onConflict: body.onConflict || '' });
        if (body.returnSelect) q = q.select(body.returnSelect);
      } else if (mode === 'update') {
        q = q.update(body.patch);
      } else if (mode === 'delete') {
        q = q.delete();
      } else {
        q = q.select(selectCols, {
          count: body?.countExact ? 'exact' : undefined,
          head: Boolean(body?.headOnly),
        });
      }

      if (Array.isArray(body?.filters)) {
        for (const f of body.filters) {
          if (!f || !f.col && f.op !== 'or') continue;
          if (f.op === '=') q = q.eq(f.col, f.val);
          else if (f.op === '<>') q = q.neq(f.col, f.val);
          else if (f.op === '<') q = q.lt(f.col, f.val);
          else if (f.op === '>') q = q.gt(f.col, f.val);
          else if (f.op === '>=') q = q.gte(f.col, f.val);
          else if (f.op === '<=') q = q.lte(f.col, f.val);
          else if (f.op === 'is') q = q.is(f.col, f.val);
          else if (f.op === 'ilike') q = q.ilike(f.col, f.val);
          else if (f.op === 'in') q = q.in(f.col, f.val);
          else if (f.op === 'or') q = q.or(f.expr);
        }
      }

      if ((mode === 'update' || mode === 'delete') && body?.returnSelect) {
        q = q.select(body.returnSelect);
      }

      if (Array.isArray(body?.orders)) {
        for (const o of body.orders) {
          if (o?.col) q = q.order(o.col, { ascending: o.ascending !== false });
        }
      }

      if (Number.isFinite(body?.rangeFrom) && Number.isFinite(body?.rangeTo)) {
        q = q.range(body.rangeFrom, body.rangeTo);
      } else if (Number.isFinite(body?.limitVal) && body.limitVal > 0) {
        q = q.limit(body.limitVal);
      }

      if (body?.singleMode === 'single') q = q.single();
      else if (body?.singleMode === 'maybeSingle') q = q.maybeSingle();

      const result = await q;
      if (!result.error && mode !== 'select') {
        invalidateTableCachesInBg(table);
      }
      sendJson(res, result.error ? 400 : 200, result);
    } catch (err) {
      sendJson(res, 400, { data: null, error: { message: err?.message || 'QUERY_BAD_REQUEST' } });
    }
    return;
  }

  // Direct feedback endpoint
  if (url.pathname === '/api/feedback' && req.method === 'POST') {
    if (!pgCompat) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    try {
      const body = await readJsonRequestBody(req, 32768);
      const { error } = await pgCompat.from('user_feedback').insert({
        profile_id: body.profile_id || null,
        kind: body.kind === 'support' ? 'support' : 'feedback',
        rating: body.rating || null,
        message: String(body.message || '').trim(),
      });
      sendJson(res, error ? 400 : 200, { ok: !error, error: error?.message });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'FEEDBACK_FAILED' });
    }
    return;
  }

  // Stripe INR Diamond Top-Up endpoints (Checkout, Session Verification, Config & Webhook)
  if (url.pathname === '/api/stripe/config' && req.method === 'GET') {
    sendJson(res, 200, getPublicStripeConfig());
    return;
  }

  if (url.pathname === '/api/stripe/checkout' && req.method === 'POST') {
    try {
      const body = await readJsonRequestBody(req, 32768);
      const token = String(
        req.headers['x-session-token'] || body?.sessionToken || ''
      ).trim();
      const profileId = pgPool && token ? await verifySession(token) : null;
      if (!profileId) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const result = await createStripeCheckoutOrder({
        pgPool,
        profileId,
        packId: body?.packId,
        returnOrigin: body?.returnOrigin || req.headers.origin || '',
      });
      sendJson(res, result.status, result.body);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'STRIPE_CHECKOUT_FAILED' });
    }
    return;
  }

  if (url.pathname === '/api/stripe/verify-session' && req.method === 'POST') {
    try {
      const body = await readJsonRequestBody(req, 32768);
      const token = String(
        req.headers['x-session-token'] || body?.sessionToken || ''
      ).trim();
      const profileId = pgPool && token ? await verifySession(token) : null;
      if (!profileId) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const result = await verifyAndFulfillStripeSession({
        pgPool,
        profileId,
        sessionId: body?.sessionId,
      });
      sendJson(res, result.status, result.body);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'STRIPE_VERIFY_FAILED' });
    }
    return;
  }

  if (url.pathname === '/api/stripe/webhook' && req.method === 'POST') {
    try {
      const rawBody = await readRawRequestBody(req, 1024 * 1024);
      const sig = req.headers['stripe-signature'] || '';
      const result = await handleStripeWebhookEvent({
        pgPool,
        rawBodyBuffer: rawBody,
        signatureHeader: sig,
      });
      sendJson(res, result.status, result.body);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'STRIPE_WEBHOOK_FAILED' });
    }
    return;
  }

  // Direct AWS media upload fallback for Overs videos/thumbnails
  if (url.pathname === '/api/storage/overs' && (req.method === 'POST' || req.method === 'PUT')) {
    try {
      const ext = String(req.headers['x-file-ext'] || url.searchParams.get('ext') || 'mp4')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '') || 'mp4';
      const actor = String(req.headers['x-actor-id'] || url.searchParams.get('actorId') || 'creator')
        .replace(/[^a-zA-Z0-9_-]/g, '') || 'creator';
      const relKey = `${actor}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
      const absPath = path.join(UPLOADS_DIR, 'overs', relKey);
      const chunks = [];
      let total = 0;
      for await (const chunk of req) {
        total += chunk.length;
        if (total > 120 * 1024 * 1024) {
          sendJson(res, 413, { ok: false, error: 'FILE_TOO_LARGE' });
          return;
        }
        chunks.push(chunk);
      }
      const fileBuf = Buffer.concat(chunks);
      if (process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY) {
        try {
          const r2Res = await uploadBufferToR2IfConfigured({
            buffer: fileBuf,
            contentType: req.headers['content-type'] || 'application/octet-stream',
            actorId: actor,
            ext,
          });
          if (r2Res?.ok && r2Res.publicUrl) {
            sendJson(res, 200, {
              ok: true,
              publicUrl: r2Res.publicUrl,
              persisted: true,
              storage: 'r2',
            });
            return;
          }
        } catch (r2Err) {
          console.warn('R2 proxy upload failed, falling back to local disk:', r2Err?.message);
        }
      }
      fs.writeFileSync(absPath, fileBuf);
      const host = req.headers['x-forwarded-host'] || req.headers.host || 'rtc.playstax.xyz';
      const proto = req.headers['x-forwarded-proto'] || 'https';
      sendJson(res, 200, {
        ok: true,
        publicUrl: `${proto}://${host}/media/overs/${relKey}`,
        persisted: true,
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'UPLOAD_FAILED' });
    }
    return;
  }

  // Serve self-hosted uploaded catalog gift/frame images
  if (url.pathname.startsWith('/media/catalog/') && (req.method === 'GET' || req.method === 'HEAD')) {
    const fileName = path.basename(url.pathname.slice('/media/catalog/'.length));
    const absPath = path.join(UPLOADS_DIR, 'catalog', fileName);
    if (!fileName || !fs.existsSync(absPath)) {
      sendJson(res, 404, { ok: false, error: 'MEDIA_NOT_FOUND' });
      return;
    }
    const stat = fs.statSync(absPath);
    const ext = path.extname(fileName).toLowerCase();
    const ct = MIME_MAP[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': ct,
      'Cache-Control': 'public, max-age=604800',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(absPath).pipe(res);
    return;
  }

  // Admin catalog image upload (for Gifts, Stickers & Frames)
  if (url.pathname === '/api/adminyash/upload' && req.method === 'POST') {
    const adminSession = adminAuth.authenticateRequest(req);
    if (!adminSession) {
      sendJson(res, 401, { ok: false, error: 'ADMIN_AUTH_REQUIRED' });
      return;
    }
    try {
      const ext = String(req.headers['x-file-ext'] || 'webp')
        .replace(/[^a-z0-9]/gi, '')
        .toLowerCase() || 'webp';
      if (!['png', 'webp', 'jpg', 'jpeg', 'gif'].includes(ext)) {
        sendJson(res, 400, { ok: false, error: 'UNSUPPORTED_IMAGE_FORMAT' });
        return;
      }
      const chunks = [];
      let total = 0;
      for await (const chunk of req) {
        total += chunk.length;
        if (total > 8 * 1024 * 1024) {
          sendJson(res, 413, { ok: false, error: 'IMAGE_TOO_LARGE_MAX_8MB' });
          return;
        }
        chunks.push(chunk);
      }
      const fileBuf = Buffer.concat(chunks);
      if (fileBuf.length === 0) {
        sendJson(res, 400, { ok: false, error: 'EMPTY_IMAGE' });
        return;
      }
      if (process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY) {
        try {
          const r2Res = await uploadBufferToR2IfConfigured({
            buffer: fileBuf,
            contentType: req.headers['content-type'] || `image/${ext === 'jpg' ? 'jpeg' : ext}`,
            actorId: 'admin-catalog',
            ext,
          });
          if (r2Res?.ok && r2Res.publicUrl) {
            sendJson(res, 200, { ok: true, publicUrl: r2Res.publicUrl, storage: 'r2' });
            return;
          }
        } catch (r2Err) {
          console.warn('Admin catalog R2 upload failed, using local disk:', r2Err?.message);
        }
      }
      const relKey = `gift-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
      const absPath = path.join(UPLOADS_DIR, 'catalog', relKey);
      fs.writeFileSync(absPath, fileBuf);
      sendJson(res, 200, {
        ok: true,
        publicUrl: `/media/catalog/${relKey}`,
        storage: 'local',
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'ADMIN_UPLOAD_FAILED' });
    }
    return;
  }

  // Serve self-hosted uploaded media & VIP profile videos with HTTP byte-range + immutable cache
  if (
    (url.pathname.startsWith('/media/overs/') || url.pathname.startsWith('/media/vip-videos/')) &&
    (req.method === 'GET' || req.method === 'HEAD')
  ) {
    const isVipVideo = url.pathname.startsWith('/media/vip-videos/');
    const prefix = isVipVideo ? '/media/vip-videos/' : '/media/overs/';
    const folder = isVipVideo ? 'vip-videos' : 'overs';
    const fileName = path.basename(url.pathname.slice(prefix.length));
    const absPath = path.join(UPLOADS_DIR, folder, fileName);
    if (!fileName || !fs.existsSync(absPath)) {
      sendJson(res, 404, { ok: false, error: 'MEDIA_NOT_FOUND' });
      return;
    }
    const stat = fs.statSync(absPath);
    const ext = path.extname(fileName).toLowerCase();
    const ct = MIME_MAP[ext] || (ext === '.mp4' ? 'video/mp4' : 'application/octet-stream');
    const cacheHeader = isVipVideo
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=86400';
    const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
    const range = req.headers.range;
    if (range) {
      const m = range.match(/bytes=(\d+)-(\d*)/);
      const start = m ? Number(m[1]) : 0;
      const end = m && m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
      if (start >= stat.size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': ct,
        'Cache-Control': cacheHeader,
        ETag: etag,
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(absPath, { start, end }).pipe(res);
      return;
    }
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, {
        'Cache-Control': cacheHeader,
        ETag: etag,
      });
      res.end();
      return;
    }
    res.writeHead(200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': stat.size,
      'Content-Type': ct,
      'Cache-Control': cacheHeader,
      ETag: etag,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(absPath).pipe(res);
    return;
  }

  if (url.pathname === '/api/adminyash/login') {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
      return;
    }
    const clientIp = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown')
      .split(',')[0]
      .trim();
    const limit = adminAuth.checkLoginRateLimit(clientIp);
    if (!limit.allowed) {
      sendJson(res, 429, {
        ok: false,
        error: 'TOO_MANY_ATTEMPTS',
        retryAfterSec: limit.retryAfterSec,
      });
      return;
    }
    try {
      const body = await readJsonRequestBody(req, 8192);
      if (!adminAuth.verifyCredentials(body?.username, body?.password)) {
        adminAuth.recordFailedAttempt(clientIp);
        sendJson(res, 401, { ok: false, error: 'INVALID_CREDENTIALS' });
        return;
      }
      adminAuth.clearFailedAttempts(clientIp);
      const issued = adminAuth.issueToken(String(body?.username || '').trim());
      const isHttps =
        String(req.headers['x-forwarded-proto'] || '').includes('https') ||
        Boolean(req.socket?.encrypted);
      res.setHeader(
        'Set-Cookie',
        serializeAdminCookie(issued.token, { maxAgeSec: issued.maxAgeSec, secure: isHttps })
      );
      sendJson(res, 200, {
        ok: true,
        token: issued.token,
        username: issued.username,
        expiresAt: issued.expiresAt,
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'LOGIN_FAILED' });
    }
    return;
  }

  if (url.pathname === '/api/adminyash/logout') {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
      return;
    }
    const token = extractAdminToken(req);
    if (token) adminAuth.revokeToken(token);
    const isHttps =
      String(req.headers['x-forwarded-proto'] || '').includes('https') ||
      Boolean(req.socket?.encrypted);
    res.setHeader('Set-Cookie', serializeAdminCookie('', { maxAgeSec: 0, secure: isHttps }));
    sendJson(res, 200, { ok: true });
    return;
  }

  if (url.pathname === '/api/adminyash/session') {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
      return;
    }
    const session = adminAuth.authenticateRequest(req);
    if (!session) {
      sendJson(res, 401, { ok: false, authenticated: false, error: 'ADMIN_AUTH_REQUIRED' });
      return;
    }
    sendJson(res, 200, {
      ok: true,
      authenticated: true,
      username: session.username,
      expiresAt: session.expiresAt,
    });
    return;
  }

  if (url.pathname === '/api/rajpanel/users' && req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    const session = adminAuth.authenticateRequest(req);
    if (!session) {
      sendJson(res, 401, { ok: false, error: 'ADMIN_AUTH_REQUIRED' });
      return;
    }
    if (!pgPool) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    try {
      const q = String(url.searchParams.get('q') || '').trim().replace(/^@/, '');
      const like = `%${q}%`;
      const rowsRes = await pgPool.query(
        q
          ? `select id, full_name, username, role, diamonds, profile_level,
               coalesce(equipped_frame_id, '') as equipped_frame_id,
               coalesce((select array_agg(frame_id order by purchased_at desc) from public.user_avatar_frames where profile_id = profiles.id), array[]::text[]) as owned_frame_ids,
               public.compact_media_ref(avatar_url, id, 'avatar') as avatar_url,
               public.sync_and_get_user_tags(id) as tags
             from public.profiles
             where username ilike $1 or full_name ilike $1 or id::text = $2
             order by created_at desc limit 25`
          : `select id, full_name, username, role, diamonds, profile_level,
               coalesce(equipped_frame_id, '') as equipped_frame_id,
               coalesce((select array_agg(frame_id order by purchased_at desc) from public.user_avatar_frames where profile_id = profiles.id), array[]::text[]) as owned_frame_ids,
               public.compact_media_ref(avatar_url, id, 'avatar') as avatar_url,
               public.sync_and_get_user_tags(id) as tags
             from public.profiles
             order by created_at desc limit 25`,
        q ? [like, q] : []
      );
      sendJson(res, 200, { ok: true, users: rowsRes.rows || [] });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'USER_SEARCH_FAILED' });
    }
    return;
  }

  if (url.pathname === '/api/rajpanel/tags' && req.method === 'POST') {
    res.setHeader('Cache-Control', 'no-store');
    const session = adminAuth.authenticateRequest(req);
    if (!session) {
      sendJson(res, 401, { ok: false, error: 'ADMIN_AUTH_REQUIRED' });
      return;
    }
    if (!pgPool) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    try {
      const body = await readJsonRequestBody(req);
      const action = String(body?.action || 'grant').trim().toLowerCase();
      const userId = String(body?.userId || '').trim();
      const tagId = String(body?.tagId || '').trim();
      const days =
        body?.days === null || body?.days === undefined || body?.days === ''
          ? null
          : Number(body.days);
      if (!userId || !tagId) {
        sendJson(res, 400, { ok: false, error: 'USER_AND_TAG_REQUIRED' });
        return;
      }
      const rpcRes =
        action === 'revoke'
          ? await pgPool.query(
              'select public.admin_revoke_user_tag($1::uuid, $2::text) as tags',
              [userId, tagId]
            )
          : await pgPool.query(
              'select public.admin_grant_user_tag($1::uuid, $2::text, $3::integer) as tags',
              [userId, tagId, Number.isFinite(days) && days > 0 ? Math.floor(days) : null]
            );
      if (action !== 'revoke') {
        try {
          const tagRow = await pgPool.query(
            'select name from public.tag_catalog where id = $1 limit 1',
            [tagId]
          );
          const tagName = tagRow.rows?.[0]?.name || tagId;
          const dmBody = `🏷️ Handover X Rewards: You received the "${tagName}" tag from Handover Admin! Open your profile to view it.`;
          const dmRes = await pgPool.query(
            'select public.send_reward_assistant_dm($1::uuid, $2::text) as res',
            [userId, dmBody]
          );
          const savedDm = dmRes.rows?.[0]?.res?.message;
          if (savedDm) {
            signaling?.publishEvent?.(`dm:${userId}`, 'new_dm', {
              id: savedDm.id,
              senderId: savedDm.senderId,
              recipientId: userId,
              body: savedDm.body,
              createdAt: savedDm.createdAt,
            });
          }
        } catch {
          // Non-fatal
        }
      }
      sendJson(res, 200, { ok: true, tags: rpcRes.rows?.[0]?.tags || [] });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'TAG_UPDATE_FAILED' });
    }
    return;
  }

  if (url.pathname === '/api/rajpanel/frames' && req.method === 'POST') {
    res.setHeader('Cache-Control', 'no-store');
    const session = adminAuth.authenticateRequest(req);
    if (!session) {
      sendJson(res, 401, { ok: false, error: 'ADMIN_AUTH_REQUIRED' });
      return;
    }
    if (!pgPool) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    try {
      const body = await readJsonRequestBody(req);
      const action = String(body?.action || 'grant').trim().toLowerCase();
      const userId = String(body?.userId || '').trim();
      const frameId = String(body?.frameId || '').trim().toLowerCase();
      if (!userId || !frameId) {
        sendJson(res, 400, { ok: false, error: 'USER_AND_FRAME_REQUIRED' });
        return;
      }
      const rpcRes =
        action === 'revoke'
          ? await pgPool.query(
              'select public.admin_revoke_user_frame($1::uuid, $2::text) as res',
              [userId, frameId]
            )
          : await pgPool.query(
              'select public.admin_grant_user_frame($1::uuid, $2::text) as res',
              [userId, frameId]
            );
      const payload = rpcRes.rows?.[0]?.res || {};
      if (action !== 'revoke') {
        try {
          const frameRow = await pgPool.query(
            'select name from public.avatar_frame_catalog where id = $1 limit 1',
            [frameId]
          );
          const frameName = frameRow.rows?.[0]?.name || frameId;
          const dmBody = `🖼️ Handover X Rewards: You received the "${frameName}" Avatar Frame from Handover Admin! It has been equipped on your profile.`;
          const dmRes = await pgPool.query(
            'select public.send_reward_assistant_dm($1::uuid, $2::text) as res',
            [userId, dmBody]
          );
          const savedDm = dmRes.rows?.[0]?.res?.message;
          if (savedDm) {
            signaling?.publishEvent?.(`dm:${userId}`, 'new_dm', {
              id: savedDm.id,
              senderId: savedDm.senderId,
              recipientId: userId,
              body: savedDm.body,
              createdAt: savedDm.createdAt,
            });
          }
        } catch {
          // Non-fatal
        }
      }
      sendJson(res, 200, {
        ok: true,
        equipped_frame_id: payload.equipped_frame_id || '',
        owned_frame_ids: Array.isArray(payload.owned_frame_ids) ? payload.owned_frame_ids : [],
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'FRAME_UPDATE_FAILED' });
    }
    return;
  }

  if (url.pathname === '/api/youtube/search' && req.method === 'GET') {
    const q = String(url.searchParams.get('q') || '').trim() || 'trending music india';
    try {
      const ytUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
      const ytRes = await fetch(ytUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      const html = await ytRes.text();
      const match = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
      const items = [];
      if (match && match[1]) {
        const data = JSON.parse(match[1]);
        const sections =
          data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
            ?.contents || [];
        for (const sec of sections) {
          const list = sec?.itemSectionRenderer?.contents || [];
          for (const entry of list) {
            const vr = entry?.videoRenderer;
            if (!vr?.videoId) continue;
            const title =
              vr.title?.runs?.map((r) => r.text).join('') || vr.title?.simpleText || 'YouTube Video';
            const channel =
              vr.ownerText?.runs?.map((r) => r.text).join('') ||
              vr.longBylineText?.runs?.map((r) => r.text).join('') ||
              '';
            const duration = vr.lengthText?.simpleText || '';
            const thumbs = vr.thumbnail?.thumbnails || [];
            const thumbnail =
              thumbs[thumbs.length - 1]?.url ||
              `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`;
            items.push({
              id: vr.videoId,
              title,
              channel,
              duration,
              thumbnail,
            });
            if (items.length >= 16) break;
          }
          if (items.length >= 16) break;
        }
      }
      sendJson(res, 200, { ok: true, items });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'YT_SEARCH_FAILED', items: [] });
    }
    return;
  }

  // Smart Invite Link Landing & Deferred APK Attribution (/r/CODE)
  if (url.pathname.startsWith('/r/') && (req.method === 'GET' || req.method === 'HEAD')) {
    const rawCode = decodeURIComponent(url.pathname.slice(3).split('/')[0] || '').trim();
    const cleanCode = rawCode.replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase();
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const remoteIp = xff || req.socket?.remoteAddress || '0.0.0.0';
    const ipHash = crypto.createHash('sha256').update(remoteIp).digest('hex');
    const ua = String(req.headers['user-agent'] || '');
    const uaFamily = /android/i.test(ua)
      ? 'android'
      : /iphone|ipad|ipod/i.test(ua)
        ? 'ios'
        : 'desktop';

    let referrerName = 'a Handover creator';
    if (pgPool && cleanCode) {
      try {
        const refRow = await pgPool.query(
          `SELECT id, full_name, username, invite_code
           FROM public.profiles
           WHERE lower(invite_code) = lower($1) OR lower(username) = lower($1)
           ORDER BY CASE WHEN lower(invite_code) = lower($1) THEN 0 ELSE 1 END
           LIMIT 1`,
          [cleanCode]
        );
        const rUser = refRow.rows?.[0] || null;
        if (rUser) {
          referrerName = rUser.full_name || `@${rUser.username}`;
          await pgPool.query(
            `INSERT INTO public.referral_clicks (invite_code, referrer_id, ip_hash, ua_family)
             VALUES ($1, $2, $3, $4)`,
            [rUser.invite_code || cleanCode, rUser.id, ipHash, uaFamily]
          );
        }
      } catch {
        // Non-fatal click log
      }
    }

    const playstaxTarget = `https://playstax.xyz/?ref=${encodeURIComponent(cleanCode)}`;
    const webAppTarget = `https://handover.playstax.xyz/?ref=${encodeURIComponent(cleanCode)}`;
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>You're Invited to Handover!</title>
  <meta http-equiv="refresh" content="2;url=${playstaxTarget}" />
  <style>
    body{margin:0;min-height:100vh;background:#070b14;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;padding:20px;text-align:center}
    .card{max-width:380px;width:100%;background:#111827;border:1px solid #2b364a;border-radius:22px;padding:28px 22px;box-shadow:0 20px 50px rgba(0,0,0,.6)}
    .pill{display:inline-block;padding:5px 12px;border-radius:999px;background:#1e3a8a;color:#93c5fd;font-size:12px;font-weight:800;letter-spacing:.04em}
    h1{margin:14px 0 8px;font-size:22px}
    p{margin:0 0 18px;color:#94a3b8;font-size:14px;line-height:1.45}
    .btn{display:block;width:100%;box-sizing:border-box;padding:13px 16px;border-radius:12px;text-decoration:none;font-weight:800;font-size:14px;margin-bottom:10px}
    .primary{background:linear-gradient(180deg,#3b82f6,#1d4ed8);color:#fff;border:1px solid rgba(255,255,255,.25)}
    .secondary{background:#1e293b;color:#e2e8f0;border:1px solid #334155}
  </style>
</head>
<body>
  <div class="card">
    <span class="pill">INVITE CODE · ${cleanCode || 'HANDOVER'}</span>
    <h1>${referrerName.replace(/[<>&"]/g, '')} invited you to Handover</h1>
    <p>Taking you to download the Handover APK from <strong>playstax.xyz</strong>. Your invite is tracked automatically when you sign up!</p>
    <a class="btn primary" href="${playstaxTarget}">Download Handover APK</a>
    <a class="btn secondary" href="${webAppTarget}">Open Web App Instead</a>
  </div>
  <script>setTimeout(function(){window.location.href=${JSON.stringify(playstaxTarget)};},1400);</script>
</body>
</html>`);
    return;
  }

  if (url.pathname === '/api/referrals/track-click' && req.method === 'POST') {
    if (!pgPool) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    try {
      const body = await readJsonRequestBody(req, 8192);
      const cleanCode = String(body?.inviteCode || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase();
      if (!cleanCode) {
        sendJson(res, 400, { ok: false, error: 'MISSING_CODE' });
        return;
      }
      const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      const remoteIp = xff || req.socket?.remoteAddress || '0.0.0.0';
      const ipHash = crypto.createHash('sha256').update(remoteIp).digest('hex');
      const ua = String(req.headers['user-agent'] || '');
      const uaFamily = /android/i.test(ua) ? 'android' : /iphone|ipad|ipod/i.test(ua) ? 'ios' : 'desktop';

      const refRow = await pgPool.query(
        `SELECT id, invite_code FROM public.profiles
         WHERE lower(invite_code) = lower($1) OR lower(username) = lower($1)
         ORDER BY CASE WHEN lower(invite_code) = lower($1) THEN 0 ELSE 1 END
         LIMIT 1`,
        [cleanCode]
      );
      if (refRow.rows?.[0]) {
        await pgPool.query(
          `INSERT INTO public.referral_clicks (invite_code, referrer_id, ip_hash, ua_family)
           VALUES ($1, $2, $3, $4)`,
          [refRow.rows[0].invite_code || cleanCode, refRow.rows[0].id, ipHash, uaFamily]
        );
      }
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'TRACK_FAILED' });
    }
    return;
  }

  if (url.pathname === '/api/referrals/me' && req.method === 'GET') {
    if (!pgPool) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    try {
      const token = String(req.headers['x-session-token'] || '').trim();
      if (!token) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const authRes = await pgPool.query('SELECT public.verify_session_token($1) AS uid', [token]);
      const userId = authRes.rows?.[0]?.uid;
      if (!userId) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const profRes = await pgPool.query(
        `SELECT id, username, invite_code, coalesce(diamonds, 0)::int AS diamonds
         FROM public.profiles WHERE id = $1 LIMIT 1`,
        [userId]
      );
      const prof = profRes.rows?.[0];
      if (!prof) {
        sendJson(res, 404, { ok: false, error: 'PROFILE_NOT_FOUND' });
        return;
      }
      let inviteCode = String(prof.invite_code || '').trim();
      if (!inviteCode) {
        inviteCode = (String(prof.username || 'HO').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 10) || 'HO') +
          String(prof.id).replace(/-/g, '').slice(0, 4).toUpperCase();
        await pgPool.query(
          `SELECT set_config('handover.trusted_rpc', '1', true); UPDATE public.profiles SET invite_code = $2 WHERE id = $1`,
          [userId, inviteCode]
        ).catch(() => {});
      }

      const listRes = await pgPool.query(
        `SELECT r.id, r.invite_number, r.reward_diamonds, r.attribution_source, r.created_at,
                p.id AS referred_id, p.username AS referred_username, p.full_name AS referred_full_name, p.avatar_url AS referred_avatar_url
         FROM public.referrals r
         JOIN public.profiles p ON p.id = r.referred_user_id
         WHERE r.referrer_id = $1
         ORDER BY r.invite_number ASC
         LIMIT 100`,
        [userId]
      );
      const referrals = listRes.rows || [];
      const totalInvites = referrals.length;
      const totalDiamondsEarned = referrals.reduce((sum, r) => sum + (Number(r.reward_diamonds) || 0), 0);
      const nextRewardDiamonds = (totalInvites + 1) * 5000;

      sendJson(res, 200, {
        ok: true,
        inviteCode,
        inviteUrl: `https://handover.playstax.xyz/r/${inviteCode}`,
        webUrl: `https://handover.playstax.xyz/?ref=${inviteCode}`,
        totalInvites,
        totalDiamondsEarned,
        nextRewardDiamonds,
        diamonds: Number(prof.diamonds) || 0,
        referrals,
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'REFERRALS_LOAD_FAILED' });
    }
    return;
  }

  if (url.pathname === '/api/referrals/claim' && req.method === 'POST') {
    if (!pgPool) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    try {
      const token = String(req.headers['x-session-token'] || '').trim();
      if (!token) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const authRes = await pgPool.query('SELECT public.verify_session_token($1) AS uid', [token]);
      const userId = authRes.rows?.[0]?.uid;
      if (!userId) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const body = await readJsonRequestBody(req, 8192);
      const inviteCode = String(body?.inviteCode || '').trim() || null;
      const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      const remoteIp = xff || req.socket?.remoteAddress || '0.0.0.0';
      const ipHash = crypto.createHash('sha256').update(remoteIp).digest('hex');
      const ua = String(req.headers['user-agent'] || '');
      const uaFamily = /android/i.test(ua) ? 'android' : /iphone|ipad|ipod/i.test(ua) ? 'ios' : 'desktop';

      const claimRes = await pgPool.query(
        'SELECT public.claim_referral_reward($1::uuid, $2::text, $3::text, $4::text) AS res',
        [userId, inviteCode, ipHash, uaFamily]
      );
      const result = claimRes.rows?.[0]?.res || { ok: false, error: 'CLAIM_FAILED' };

      if (result.ok && !result.already_claimed && result.referrer_id) {
        const refUserRes = await pgPool.query(
          'SELECT username, full_name FROM public.profiles WHERE id = $1 LIMIT 1',
          [userId]
        );
        const referredUser = refUserRes.rows?.[0];
        const referredLabel = referredUser?.username ? `@${referredUser.username}` : (referredUser?.full_name || 'A friend');
        const dmBody = `🎉 Handover X Rewards: ${referredLabel} joined Handover from your invite (Invite #${result.invite_number})! You earned +${Number(result.reward_diamonds || 5000).toLocaleString('en-US')} Diamonds!`;
        try {
          const dmRes = await pgPool.query(
            'select public.send_reward_assistant_dm($1::uuid, $2::text) as res',
            [result.referrer_id, dmBody]
          );
          const savedDm = dmRes.rows?.[0]?.res?.message;
          if (savedDm) {
            signaling?.publishEvent?.(`dm:${result.referrer_id}`, 'new_dm', {
              id: savedDm.id,
              senderId: savedDm.senderId,
              recipientId: result.referrer_id,
              body: savedDm.body,
              createdAt: savedDm.createdAt,
            });
          }
        } catch {
          // Non-fatal
        }

        signaling?.publishEvent?.(`notif:${result.referrer_id}`, 'new_notification', {
          type: 'diamond_topup',
          userId: result.referrer_id,
          diamonds: Number(result.referrer_diamonds) || 0,
          added: Number(result.reward_diamonds) || 5000,
          actorName: 'Invite Rewards',
          ts: Date.now(),
        });
      }

      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'CLAIM_FAILED' });
    }
    return;
  }

  if (url.pathname === '/api/verified-ticks/me' && req.method === 'GET') {
    if (!pgPool) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    try {
      await ensureVerifiedTicksSchema();
      const token = String(req.headers['x-session-token'] || '').trim();
      const userId = token ? await verifySession(token) : null;
      if (!userId) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const [profRes, ownedRes] = await Promise.all([
        pgPool.query(
          `SELECT coalesce(equipped_tick_id, '') AS equipped_tick_id, coalesce(diamonds, 0)::int AS diamonds
           FROM public.profiles WHERE id = $1 LIMIT 1`,
          [userId]
        ),
        pgPool.query(
          `SELECT tick_id FROM public.user_verified_ticks WHERE profile_id = $1 ORDER BY purchased_at DESC`,
          [userId]
        ),
      ]);
      const prof = profRes.rows?.[0];
      sendJson(res, 200, {
        ok: true,
        equipped_tick_id: prof?.equipped_tick_id || '',
        owned_tick_ids: (ownedRes.rows || []).map((r) => r.tick_id),
        diamonds: Number(prof?.diamonds || 0),
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'VERIFIED_TICKS_LOAD_FAILED' });
    }
    return;
  }

  if (url.pathname === '/api/verified-ticks/buy' && req.method === 'POST') {
    if (!pgPool) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    try {
      await ensureVerifiedTicksSchema();
      const token = String(req.headers['x-session-token'] || '').trim();
      const userId = token ? await verifySession(token) : null;
      if (!userId) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const body = await readJsonRequestBody(req, 4096);
      const tickId = String(body?.tickId || '').trim();
      const price = VERIFIED_TICK_PRICES[tickId];
      if (!price) {
        sendJson(res, 400, { ok: false, error: 'INVALID_TICK_ID' });
        return;
      }
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('handover.trusted_rpc', '1', true)");
        const profRes = await client.query(
          `SELECT coalesce(diamonds, 0)::int AS diamonds, coalesce(equipped_tick_id, '') AS equipped_tick_id
           FROM public.profiles WHERE id = $1 FOR UPDATE`,
          [userId]
        );
        const prof = profRes.rows?.[0];
        if (!prof) {
          await client.query('ROLLBACK');
          sendJson(res, 404, { ok: false, error: 'PROFILE_NOT_FOUND' });
          return;
        }
        const alreadyRes = await client.query(
          `SELECT 1 FROM public.user_verified_ticks WHERE profile_id = $1 AND tick_id = $2`,
          [userId, tickId]
        );
        let nextDiamonds = Number(prof.diamonds || 0);
        if (alreadyRes.rows.length === 0) {
          if (nextDiamonds < price) {
            await client.query('ROLLBACK');
            sendJson(res, 400, {
              ok: false,
              error: 'INSUFFICIENT_DIAMONDS',
              required: price,
              diamonds: nextDiamonds,
            });
            return;
          }
          const upd = await client.query(
            `UPDATE public.profiles SET diamonds = coalesce(diamonds, 0) - $2, equipped_tick_id = $3
             WHERE id = $1 RETURNING coalesce(diamonds, 0)::int AS diamonds`,
            [userId, price, tickId]
          );
          nextDiamonds = Number(upd.rows?.[0]?.diamonds ?? nextDiamonds - price);
          await client.query(
            `INSERT INTO public.user_verified_ticks (profile_id, tick_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [userId, tickId]
          );
        } else {
          await client.query(`UPDATE public.profiles SET equipped_tick_id = $2 WHERE id = $1`, [userId, tickId]);
        }
        const ownedRes = await client.query(
          `SELECT tick_id FROM public.user_verified_ticks WHERE profile_id = $1 ORDER BY purchased_at DESC`,
          [userId]
        );
        await client.query('COMMIT');
        sendJson(res, 200, {
          ok: true,
          equipped_tick_id: tickId,
          owned_tick_ids: (ownedRes.rows || []).map((r) => r.tick_id),
          diamonds: nextDiamonds,
        });
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'VERIFIED_TICK_BUY_FAILED' });
    }
    return;
  }

  if (url.pathname === '/api/verified-ticks/equip' && req.method === 'POST') {
    if (!pgPool) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    try {
      await ensureVerifiedTicksSchema();
      const token = String(req.headers['x-session-token'] || '').trim();
      const userId = token ? await verifySession(token) : null;
      if (!userId) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const body = await readJsonRequestBody(req, 4096);
      const tickId = body?.tickId ? String(body.tickId).trim() : '';
      if (tickId) {
        const ownedCheck = await pgPool.query(
          `SELECT 1 FROM public.user_verified_ticks WHERE profile_id = $1 AND tick_id = $2`,
          [userId, tickId]
        );
        if (ownedCheck.rows.length === 0) {
          sendJson(res, 403, { ok: false, error: 'TICK_NOT_OWNED' });
          return;
        }
      }
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('handover.trusted_rpc', '1', true)");
        await client.query(`UPDATE public.profiles SET equipped_tick_id = $2 WHERE id = $1`, [userId, tickId]);
        const ownedRes = await client.query(
          `SELECT tick_id FROM public.user_verified_ticks WHERE profile_id = $1 ORDER BY purchased_at DESC`,
          [userId]
        );
        await client.query('COMMIT');
        sendJson(res, 200, {
          ok: true,
          equipped_tick_id: tickId,
          owned_tick_ids: (ownedRes.rows || []).map((r) => r.tick_id),
        });
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'VERIFIED_TICK_EQUIP_FAILED' });
    }
    return;
  }

  const ROOM_CHEST_TIERS = [
    { level: 1, threshold: 110000, rewardFrameId: 'meridian', bonusDiamonds: 15000, rewardTheme: '', label: 'Meridian Frame + 15,000 Bonus Diamonds' },
    { level: 2, threshold: 500000, rewardFrameId: 'regalia', bonusDiamonds: 75000, rewardTheme: 'imperial_gold', label: 'Regalia Frame + Imperial Theme + 75,000 Diamonds' },
    { level: 3, threshold: 1500000, rewardFrameId: 'seraph', bonusDiamonds: 250000, rewardTheme: 'mythic_diamond', label: 'Seraph Frame + Mythic Theme + 2,50,000 Diamonds' },
  ];

  if (url.pathname === '/api/rooms/chest' && req.method === 'GET') {
    if (!pgPool) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    const roomId = String(url.searchParams.get('roomId') || '').trim();
    if (!roomId) {
      sendJson(res, 400, { ok: false, error: 'MISSING_ROOM_ID' });
      return;
    }
    try {
      await pgPool.query(`
        CREATE TABLE IF NOT EXISTS public.room_chest_claims (
          room_id uuid NOT NULL,
          tier_level int NOT NULL,
          winner_id uuid NOT NULL,
          reward_frame_id text DEFAULT '',
          reward_theme text DEFAULT '',
          bonus_diamonds int NOT NULL DEFAULT 0,
          total_diamonds bigint NOT NULL DEFAULT 0,
          claimed_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (room_id, tier_level)
        );
      `);
      const [sumRes, leadersRes, claimsRes] = await Promise.all([
        pgPool.query(
          `SELECT coalesce(sum(diamonds_spent), 0)::bigint AS total_diamonds
           FROM public.diamond_gift_events WHERE room_id = $1`,
          [roomId]
        ),
        pgPool.query(
          `SELECT e.sender_id,
                  coalesce(sum(e.diamonds_spent), 0)::bigint AS total_spent,
                  p.username,
                  p.full_name,
                  public.compact_media_ref(p.avatar_url, p.id, 'avatar') AS avatar_url
           FROM public.diamond_gift_events e
           LEFT JOIN public.profiles p ON p.id = e.sender_id
           WHERE e.room_id = $1
           GROUP BY e.sender_id, p.username, p.full_name, p.avatar_url, p.id
           ORDER BY total_spent DESC
           LIMIT 10`,
          [roomId]
        ),
        pgPool.query(
          `SELECT c.room_id, c.tier_level, c.winner_id, c.reward_frame_id, c.reward_theme,
                  c.bonus_diamonds, c.total_diamonds, c.claimed_at, p.username AS winner_username
           FROM public.room_chest_claims c
           LEFT JOIN public.profiles p ON p.id = c.winner_id
           WHERE c.room_id = $1
           ORDER BY c.tier_level ASC`,
          [roomId]
        ),
      ]);
      sendJson(res, 200, {
        ok: true,
        roomId,
        totalDiamonds: Number(sumRes.rows?.[0]?.total_diamonds || 0),
        topGifters: leadersRes.rows || [],
        claims: claimsRes.rows || [],
        tiers: ROOM_CHEST_TIERS,
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'CHEST_FETCH_FAILED' });
    }
    return;
  }

  if (url.pathname === '/api/rooms/chest/claim' && req.method === 'POST') {
    if (!pgPool) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    try {
      const token = String(req.headers['x-session-token'] || '').trim();
      const userId = token ? await verifySession(token) : null;
      if (!userId) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const body = await readJsonRequestBody(req, 4096);
      const roomId = String(body?.roomId || '').trim();
      const tierLevel = Number(body?.tierLevel || 0);
      const tier = ROOM_CHEST_TIERS.find((t) => t.level === tierLevel);
      if (!roomId || !tier) {
        sendJson(res, 400, { ok: false, error: 'INVALID_REQUEST' });
        return;
      }
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('handover.trusted_rpc', '1', true)");
        await client.query(`
          CREATE TABLE IF NOT EXISTS public.room_chest_claims (
            room_id uuid NOT NULL,
            tier_level int NOT NULL,
            winner_id uuid NOT NULL,
            reward_frame_id text DEFAULT '',
            reward_theme text DEFAULT '',
            bonus_diamonds int NOT NULL DEFAULT 0,
            total_diamonds bigint NOT NULL DEFAULT 0,
            claimed_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (room_id, tier_level)
          );
        `);
        const existingClaim = await client.query(
          `SELECT 1 FROM public.room_chest_claims WHERE room_id = $1 AND tier_level = $2`,
          [roomId, tier.level]
        );
        if (existingClaim.rows.length > 0) {
          await client.query('ROLLBACK');
          sendJson(res, 400, { ok: false, error: 'ALREADY_CLAIMED' });
          return;
        }
        const sumRes = await client.query(
          `SELECT coalesce(sum(diamonds_spent), 0)::bigint AS total_diamonds
           FROM public.diamond_gift_events WHERE room_id = $1`,
          [roomId]
        );
        const totalDiamonds = Number(sumRes.rows?.[0]?.total_diamonds || 0);
        if (totalDiamonds < tier.threshold) {
          await client.query('ROLLBACK');
          sendJson(res, 400, { ok: false, error: 'CHEST_LOCKED', totalDiamonds, required: tier.threshold });
          return;
        }
        const topRes = await client.query(
          `SELECT sender_id, coalesce(sum(diamonds_spent), 0)::bigint AS total_spent
           FROM public.diamond_gift_events WHERE room_id = $1
           GROUP BY sender_id ORDER BY total_spent DESC LIMIT 1`,
          [roomId]
        );
        const leaderId = topRes.rows?.[0]?.sender_id;
        if (!leaderId || String(leaderId) !== String(userId)) {
          await client.query('ROLLBACK');
          sendJson(res, 403, { ok: false, error: 'NOT_TOP_GIFTER' });
          return;
        }
        await client.query(
          `INSERT INTO public.room_chest_claims
             (room_id, tier_level, winner_id, reward_frame_id, reward_theme, bonus_diamonds, total_diamonds)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [roomId, tier.level, userId, tier.rewardFrameId, tier.rewardTheme, tier.bonusDiamonds, totalDiamonds]
        );
        if (tier.rewardFrameId) {
          await client.query(
            `INSERT INTO public.user_avatar_frames (profile_id, frame_id, price_diamonds)
             VALUES ($1, $2, 0) ON CONFLICT DO NOTHING`,
            [userId, tier.rewardFrameId]
          );
        }
        const profUpd = await client.query(
          `UPDATE public.profiles
           SET diamonds = coalesce(diamonds, 0) + $2,
               equipped_frame_id = CASE WHEN $3 <> '' THEN $3 ELSE equipped_frame_id END
           WHERE id = $1
           RETURNING coalesce(diamonds, 0)::int AS diamonds`,
          [userId, tier.bonusDiamonds, tier.rewardFrameId]
        );
        await client.query('COMMIT');
        sendJson(res, 200, {
          ok: true,
          tierLevel: tier.level,
          rewardLabel: tier.label,
          rewardFrameId: tier.rewardFrameId,
          bonusDiamonds: tier.bonusDiamonds,
          diamonds: Number(profUpd.rows?.[0]?.diamonds || 0),
        });
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'CHEST_CLAIM_FAILED' });
    }
    return;
  }

  if (url.pathname === '/api/adminyash') {
    res.setHeader('Cache-Control', 'no-store');
    const adminSession = adminAuth.authenticateRequest(req);
    if (!adminSession) {
      sendJson(res, 401, { ok: false, error: 'ADMIN_AUTH_REQUIRED' });
      return;
    }
    if (!pgPool) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return;
    }
    try {
      if (req.method === 'POST') {
        const body = await readJsonRequestBody(req, 32768);
        const result = await executeAdminAction({ pgPool, signaling, body });
        sendJson(res, 200, result);
        return;
      }
      if (req.method === 'GET') {
        const mem = process.memoryUsage();
        const sigMetrics = signaling
          ? signaling.getMetrics()
          : { activeConnections: 0, activeTopics: 0, eventsBroadcasted: 0, rateLimitedDrops: 0 };
        const medMetrics = mediaEngine.getMetrics();
        const callMetrics = callController.getMetrics();
        const pushMetrics = pushService.getMetrics();
        const activeCalls = await callController.getConcurrentCallCount();
        const data = await fetchAdminDashboardData({
          pgPool,
          redis: redisPub,
          searchQuery: url.searchParams.get('q') || '',
          roleFilter: url.searchParams.get('role') || 'all',
          runtime: {
            serverUptimeSec: Math.round(process.uptime()),
            nodeVersion: process.version,
            rssMb: Math.round(mem.rss / 1048576),
            heapUsedMb: Math.round(mem.heapUsed / 1048576),
            heapTotalMb: Math.round(mem.heapTotal / 1048576),
            wsConnections: sigMetrics.activeConnections,
            wsTopics: sigMetrics.activeTopics,
            wsEventsTotal: sigMetrics.eventsBroadcasted,
            wsRateLimitedDrops: sigMetrics.rateLimitedDrops,
            mediasoupActive: Boolean(medMetrics.workerActive),
            mediasoupRouters: medMetrics.activeRouters,
            concurrentCalls: activeCalls,
            callMetrics,
            pushMetrics: {
              fcmConfigured: pushService.isFcmConfigured(),
              apnsConfigured: pushService.isApnsConfigured(),
              ...pushMetrics,
            },
          },
        });
        sendJson(res, 200, {
          ...data,
          adminSession: {
            username: adminSession.username,
            expiresAt: adminSession.expiresAt,
          },
        });
        return;
      }
      sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'ADMIN_API_FAILED' });
    }
    return;
  }

  const apiHandler = API_ROUTE_MAP[url.pathname];
  if (apiHandler) {
    try {
      await runApiHandler(apiHandler, req, res, url);
    } catch (err) {
      if (!res.writableEnded) {
        sendJson(res, 500, { ok: false, error: err?.message || 'API_ERROR' });
      }
    }
    return;
  }

  try {
    const handled = await callController.handleRequest(req, res, url);
    if (handled) return;
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err?.message || 'INTERNAL_ERROR' });
    return;
  }

  // Serve built SPA static bundle & /version.json directly from AWS when dist exists
  if ((req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/api/') && fs.existsSync(DIST_DIR)) {
    const cleanRel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const candidate = cleanRel ? path.resolve(DIST_DIR, cleanRel) : path.join(DIST_DIR, 'index.html');
    const isInsideDist = candidate.startsWith(DIST_DIR);
    if (isInsideDist && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const noCache = cleanRel === 'index.html' || cleanRel === 'version.json' || cleanRel === 'sw.js' || cleanRel === '';
      serveStaticFile(
        res,
        candidate,
        noCache ? 'no-cache, no-store, must-revalidate' : 'public, max-age=31536000, immutable'
      );
      return;
    }
    const indexPath = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(indexPath)) {
      serveStaticFile(res, indexPath, 'no-cache, no-store, must-revalidate');
      return;
    }
  }

  sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
});

signaling = attachHandoverSignalingServer({
  httpServer: server,
  verifySession,
  redisPub,
  redisSub,
  allowedOrigins: ALLOWED_ORIGINS,
  onTopicSubscribed: (topic, userId) => {
    if (topic === `call_user:${userId}`) {
      callController.syncUserCallState(userId);
    }
  },
});

callController.setSignaling(signaling);

const outbox = startOutboxWorker({
  pgPool,
  publishEvent: signaling.publishEvent,
});

const callExpiryWorker = startCallExpiryWorker({
  pgPool,
  publishEvent: signaling.publishEvent,
  pushService,
  onMissed: () => {
    callController.metrics.missedTotal += 1;
  },
});

const roomAutoEndWorker = startRoomAutoEndWorker({
  pgPool,
  signaling,
  mediaEngine,
  redisPub,
  intervalMs: 10000,
  emptyMinutes: 5,
  staleSeconds: 75,
  startupGraceMs: 35000,
});

server.listen(PORT, () => {
  console.log(`Handover Self-Hosted RTC, API & Web Server listening on :${PORT} (localPg=${isLocalPostgres})`);
});

function shutdown() {
  outbox.stop();
  callExpiryWorker.stop();
  roomAutoEndWorker.stop();
  server.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
