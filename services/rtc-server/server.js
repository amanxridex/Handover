import crypto from 'node:crypto';
import http from 'node:http';
import { buildTimeLimitedIceServers } from '../../api/rtc/ice-servers.js';
import { HandoverMediasoupEngine } from '../media/mediasoupEngine.js';
import { attachHandoverSignalingServer } from '../signaling/wsServer.js';
import { startOutboxWorker } from '../event-worker/outboxWorker.js';
import { HandoverPushDeliveryService } from '../push/pushDeliveryService.js';
import { HandoverCallController } from '../calls/callController.js';
import { startCallExpiryWorker } from '../calls/callExpiryWorker.js';

const PORT = Number(process.env.PORT || 4000);
const ALLOWED_ORIGINS = (process.env.ALLOWED_WS_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

let pgPool = null;
if (process.env.DATABASE_URL) {
  const { Pool } = await import('pg');
  const isRemoteDb = !process.env.DATABASE_URL.includes('localhost') && !process.env.DATABASE_URL.includes('@postgres:');
  pgPool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 10,
    ...(isRemoteDb ? { ssl: { rejectUnauthorized: false } } : {}),
  });
}

let redisPub = null;
let redisSub = null;
if (process.env.REDIS_URL) {
  const { default: Redis } = await import('ioredis');
  redisPub = new Redis(process.env.REDIS_URL);
  redisSub = new Redis(process.env.REDIS_URL);
}

async function verifySession(token) {
  if (!token || typeof token !== 'string') return null;
  if (pgPool) {
    try {
      const { rows } = await pgPool.query(
        'select public.verify_session_token($1) as uid',
        [token]
      );
      return rows[0]?.uid || null;
    } catch {
      return null;
    }
  }
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);
}

const mediaEngine = new HandoverMediasoupEngine({
  announcedIp: process.env.MEDIASOUP_ANNOUNCED_IP || '127.0.0.1',
  rtcMinPort: Number(process.env.RTC_MIN_PORT || 40000),
  rtcMaxPort: Number(process.env.RTC_MAX_PORT || 40100),
});

const pushService = new HandoverPushDeliveryService({ pgPool });
let signaling = null;

const callController = new HandoverCallController({
  pgPool,
  signaling: null,
  pushService,
  verifySession,
});

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, x-session-token');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/health') {
    const mem = process.memoryUsage();
    const activeCalls = await callController.getConcurrentCallCount();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        status: 'healthy',
        rssMb: Math.round(mem.rss / 1048576),
        wsConnections: signaling ? signaling.getMetrics().activeConnections : 0,
        concurrentCalls: activeCalls,
        fcmConfigured: pushService.isFcmConfigured(),
        apnsConfigured: pushService.isApnsConfigured(),
      })
    );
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
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'UNAUTHORIZED' }));
      return;
    }
    try {
      const ice = buildTimeLimitedIceServers({ userId });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, ...ice }));
    } catch (err) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'ICE_UNAVAILABLE' }));
    }
    return;
  }

  try {
    const handled = await callController.handleRequest(req, res, url);
    if (handled) return;
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: err?.message || 'INTERNAL_ERROR' }));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: 'NOT_FOUND' }));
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

server.listen(PORT, () => {
  console.log(`Handover Self-Hosted RTC & Signaling Server listening on :${PORT}`);
});

function shutdown() {
  outbox.stop();
  callExpiryWorker.stop();
  server.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
