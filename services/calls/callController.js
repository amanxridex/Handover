import { URL } from 'node:url';

const MAX_BODY_BYTES = 16384;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('INVALID_JSON');
  }
}

function extractSessionToken(req) {
  const auth = String(req.headers.authorization || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return String(req.headers['x-session-token'] || '').trim();
}

export class HandoverCallController {
  constructor({ pgPool, signaling, pushService, verifySession }) {
    this.pgPool = pgPool;
    this.signaling = signaling;
    this.pushService = pushService;
    this.verifySession = verifySession;
    this.ringTimeoutSeconds = Number(process.env.CALL_RING_TIMEOUT_SECONDS || 30);
    this.maxConcurrentCalls = Number(process.env.MAX_CONCURRENT_PRIVATE_CALLS || 50);

    this.metrics = {
      initiatedTotal: 0,
      ringAcksTotal: 0,
      acceptedTotal: 0,
      connectedTotal: 0,
      failedTotal: 0,
      declinedTotal: 0,
      cancelledTotal: 0,
      missedTotal: 0,
      busyTotal: 0,
      setupLatencySumMs: 0,
      setupLatencyCount: 0,
      ringLatencySumMs: 0,
      ringLatencyCount: 0,
    };
  }

  setSignaling(signaling) {
    this.signaling = signaling;
  }

  _publish(topic, event, payload) {
    this.signaling?.publishEvent?.(topic, event, payload);
  }

  async _countActiveCalls() {
    if (!this.pgPool) return 0;
    const { rows } = await this.pgPool.query(
      "select count(*)::integer as cnt from public.call_sessions where state in ('INITIATED','RINGING','ACCEPTED','CONNECTING','ACTIVE','RECONNECTING')"
    );
    return rows[0]?.cnt || 0;
  }

  async handleRequest(req, res, url) {
    const pathname = url.pathname;
    if (!pathname.startsWith('/api/calls') && !pathname.startsWith('/api/devices')) {
      return false;
    }

    if (!this.pgPool) {
      sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE' });
      return true;
    }

    const token = extractSessionToken(req);
    const userId = await this.verifySession(token);
    if (!userId) {
      sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
      return true;
    }

    let body = {};
    if (req.method === 'POST') {
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
        return true;
      }
    }

    // Device registration routes
    if (pathname === '/api/devices/register' && req.method === 'POST') {
      const { rows } = await this.pgPool.query(
        'select public.register_user_device($1, $2, $3, $4, $5, $6, $7) as res',
        [
          token,
          String(body.installationId || ''),
          String(body.platform || ''),
          String(body.pushToken || ''),
          String(body.pushTokenType || ''),
          String(body.appVersion || ''),
          body.notificationsEnabled !== false,
        ]
      );
      const out = rows[0]?.res || { ok: false, error: 'REGISTER_FAILED' };
      sendJson(res, out.ok ? 200 : 400, out);
      return true;
    }

    if (pathname === '/api/devices/unregister' && req.method === 'POST') {
      const { rows } = await this.pgPool.query(
        'select public.unregister_user_device($1, $2, $3) as res',
        [
          token,
          body.installationId ? String(body.installationId) : null,
          body.pushToken ? String(body.pushToken) : null,
        ]
      );
      sendJson(res, 200, rows[0]?.res || { ok: true });
      return true;
    }

    if (pathname === '/api/devices/notify' && req.method === 'POST') {
      const recipientId = String(body.recipientId || '').trim();
      if (!UUID_RE.test(recipientId) || recipientId === userId) {
        sendJson(res, 400, { ok: false, error: 'INVALID_RECIPIENT' });
        return true;
      }
      const result = await this.pushService.dispatchGenericNotificationPush({
        recipientId,
        kind: body.kind ? String(body.kind) : 'activity',
        title: body.title ? String(body.title) : 'Handover',
        body: body.body ? String(body.body) : '',
        url: body.url ? String(body.url) : '/notifications',
        tag: body.tag ? String(body.tag) : '',
      });
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    // Call routes
    if (pathname === '/api/calls/active' && req.method === 'GET') {
      const { rows } = await this.pgPool.query(
        'select public.get_my_voice_call_state($1) as res',
        [token]
      );
      sendJson(res, 200, rows[0]?.res || { ok: true, incoming_call: null, outgoing_call: null, active_call: null });
      return true;
    }

    if (pathname === '/api/calls/history' && req.method === 'GET') {
      const filter = url.searchParams.get('filter') || 'all';
      const limit = Number(url.searchParams.get('limit') || 30);
      const offset = Number(url.searchParams.get('offset') || 0);
      const { rows } = await this.pgPool.query(
        'select public.get_voice_call_history($1, $2, $3, $4) as res',
        [token, filter, limit, offset]
      );
      sendJson(res, 200, rows[0]?.res || { ok: true, items: [] });
      return true;
    }

    if (pathname === '/api/calls/initiate' && req.method === 'POST') {
      const activeCount = await this._countActiveCalls();
      if (activeCount >= this.maxConcurrentCalls) {
        sendJson(res, 503, { ok: false, error: 'CALL_CAPACITY_REACHED' });
        return true;
      }

      const receiverId = String(body.receiverId || '').trim();
      if (!UUID_RE.test(receiverId)) {
        sendJson(res, 400, { ok: false, error: 'INVALID_RECEIVER' });
        return true;
      }

      const originType = String(body.originType || 'CHAT').toUpperCase();
      const originRoomId = body.originRoomId && UUID_RE.test(String(body.originRoomId)) ? String(body.originRoomId) : null;
      const idempotencyKey = body.idempotencyKey ? String(body.idempotencyKey) : null;

      const startedAt = Date.now();
      const { rows } = await this.pgPool.query(
        'select public.initiate_voice_call($1, $2, $3, $4, $5, $6) as res',
        [token, receiverId, originType, originRoomId, this.ringTimeoutSeconds, idempotencyKey]
      );
      const out = rows[0]?.res || { ok: false, error: 'INITIATE_FAILED' };
      console.info(
        `[calls] initiate caller=${userId} receiver=${receiverId} ok=${Boolean(out.ok)} err=${out.error || 'none'} callId=${out.call?.id || 'none'} ms=${Date.now() - startedAt}`
      );

      if (!out.ok) {
        if (out.error === 'USER_BUSY') {
          this.metrics.busyTotal += 1;
          this._publish(`call_user:${userId}`, 'call.busy', {
            call: out.call || null,
            state_version: out.call?.state_version || 1,
          });
        }
        const status = out.error === 'RATE_LIMITED' ? 429 : out.error === 'USER_BUSY' ? 409 : 400;
        sendJson(res, status, out);
        return true;
      }

      if (out.idempotent) {
        sendJson(res, 200, out);
        return true;
      }
      this.metrics.initiatedTotal += 1;
      const call = out.call;
      this._publish(`call_user:${call.caller_id}`, 'call.initiated', {
        call,
        state_version: call.state_version,
      });

      // Notify receiver over WebSocket (without waiting on outbox poll) + native FCM/APNs push
      this._publish(`call_user:${call.receiver_id}`, 'call.incoming', {
        call: { ...call, media_token: null },
        state_version: call.state_version,
      });
      // Return the call ID immediately so a pending hangup can cancel it.
      sendJson(res, 200, out);
      await this.pushService.dispatchIncomingCallPush(call).catch(() => {});
      return true;
    }

    const match = pathname.match(/^\/api\/calls\/([0-9a-f-]{36})(?:\/([a-z-]+))?$/i);
    if (!match) {
      sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
      return true;
    }

    const callId = match[1];
    const action = match[2] || '';

    if (!action && req.method === 'GET') {
      const { rows } = await this.pgPool.query(
        'select public.get_voice_call_by_id($1, $2) as res',
        [token, callId]
      );
      const out = rows[0]?.res || { ok: false, error: 'CALL_NOT_FOUND' };
      sendJson(res, out.ok ? 200 : 404, out);
      return true;
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
      return true;
    }

    if (action === 'ringing') {
      const { rows } = await this.pgPool.query(
        'select public.mark_call_ringing($1, $2, $3) as res',
        [token, callId, body.deviceId ? String(body.deviceId) : null]
      );
      const out = rows[0]?.res || { ok: false, error: 'RING_ACK_FAILED' };
      if (out.ok && out.call) {
        this.metrics.ringAcksTotal += 1;
        if (out.call.created_at && out.call.ringing_at) {
          const lat = new Date(out.call.ringing_at).getTime() - new Date(out.call.created_at).getTime();
          if (lat >= 0) {
            this.metrics.ringLatencySumMs += lat;
            this.metrics.ringLatencyCount += 1;
          }
        }
        this._publish(`call_user:${out.call.caller_id}`, 'call.ringing', {
          call: { ...out.call, media_token: null },
          state_version: out.call.state_version,
        });
      }
      sendJson(res, out.ok ? 200 : 400, out);
      return true;
    }

    if (action === 'accept') {
      const { rows } = await this.pgPool.query(
        'select public.accept_voice_call($1, $2, $3) as res',
        [token, callId, body.deviceId ? String(body.deviceId) : null]
      );
      // The RPC distinguishes a same-device retry from a different installation.
      // A successful account-level lookup cannot override that decision.
      const out = rows[0]?.res || { ok: false, error: 'ACCEPT_FAILED' };
      if (out.ok && out.call && !out.idempotent) {
        this.metrics.acceptedTotal += 1;
        this._publish(`call_user:${out.call.caller_id}`, 'call.accepted', {
          call: { ...out.call, media_token: null },
          state_version: out.call.state_version,
        });
        this._publish(`call_user:${out.call.receiver_id}`, 'call.notification.dismiss', {
          call_id: out.call.id,
          reason: 'accepted',
          accepted_device_id: body.deviceId || null,
          state_version: out.call.state_version,
        });
        await this.pushService.dispatchDismissCallPush({
          receiverId: out.call.receiver_id,
          callId: out.call.id,
          reason: 'accepted',
          acceptedDeviceId: body.deviceId || '',
          stateVersion: out.call.state_version,
        }).catch(() => {});
      }
      sendJson(res, out.ok ? 200 : out.already_accepted ? 409 : 400, out);
      return true;
    }

    if (action === 'decline') {
      const { rows } = await this.pgPool.query(
        'select public.decline_voice_call($1, $2, $3) as res',
        [token, callId, body.reason ? String(body.reason) : 'declined']
      );
      const out = rows[0]?.res || { ok: false, error: 'DECLINE_FAILED' };
      if (out.ok && out.call) {
        this.metrics.declinedTotal += 1;
        this._publish(`call_user:${out.call.caller_id}`, 'call.declined', {
          call: { ...out.call, media_token: null },
          state_version: out.call.state_version,
        });
        this._publish(`call_user:${out.call.receiver_id}`, 'call.notification.dismiss', {
          call_id: out.call.id,
          reason: 'declined',
          state_version: out.call.state_version,
        });
        await this.pushService.dispatchDismissCallPush({
          receiverId: out.call.receiver_id,
          callId: out.call.id,
          reason: 'declined',
          stateVersion: out.call.state_version,
        }).catch(() => {});
      }
      sendJson(res, out.ok ? 200 : 400, out);
      return true;
    }

    if (action === 'cancel') {
      const { rows } = await this.pgPool.query(
        'select public.cancel_voice_call($1, $2) as res',
        [token, callId]
      );
      const out = rows[0]?.res || { ok: false, error: 'CANCEL_FAILED' };
      if (out.ok && out.call) {
        this.metrics.cancelledTotal += 1;
        this._publish(`call_user:${out.call.receiver_id}`, 'call.cancelled', {
          call: { ...out.call, media_token: null },
          state_version: out.call.state_version,
        });
        this._publish(`call_user:${out.call.receiver_id}`, 'call.notification.dismiss', {
          call_id: out.call.id,
          reason: 'cancelled',
          state_version: out.call.state_version,
        });
        await this.pushService.dispatchDismissCallPush({
          receiverId: out.call.receiver_id,
          callId: out.call.id,
          reason: 'cancelled',
          stateVersion: out.call.state_version,
        }).catch(() => {});
      }
      sendJson(res, out.ok ? 200 : 400, out);
      return true;
    }

    if (action === 'media-state') {
      const wantMuted = body.isMuted !== undefined ? Boolean(body.isMuted) : Boolean(body.muted);
      const { rows } = await this.pgPool.query(
        'select public.update_voice_call_media_state($1, $2, $3, $4) as res',
        [token, callId, wantMuted, Boolean(body.isSpeaking)]
      );
      sendJson(res, 200, rows[0]?.res || { ok: true });
      return true;
    }

    const stateMap = {
      connecting: { next: 'CONNECTING', event: 'call.connecting' },
      connected: { next: 'ACTIVE', event: 'call.connected' },
      reconnecting: { next: 'RECONNECTING', event: 'call.reconnecting' },
      end: { next: body.failed ? 'FAILED' : 'ENDED', event: body.failed ? 'call.failed' : 'call.ended' },
    };

    const mapped = stateMap[action];
    if (!mapped) {
      sendJson(res, 404, { ok: false, error: 'UNKNOWN_ACTION' });
      return true;
    }

    const { rows } = await this.pgPool.query(
      'select public.transition_voice_call_state($1, $2, $3, $4) as res',
      [token, callId, mapped.next, body.reason ? String(body.reason) : null]
    );
    const out = rows[0]?.res || { ok: false, error: 'TRANSITION_FAILED' };

    if (out.ok && out.call) {
      const call = out.call;
      if (mapped.next === 'ACTIVE') {
        this.metrics.connectedTotal += 1;
        if (call.created_at && call.connected_at) {
          const setupMs = new Date(call.connected_at).getTime() - new Date(call.created_at).getTime();
          if (setupMs >= 0) {
            this.metrics.setupLatencySumMs += setupMs;
            this.metrics.setupLatencyCount += 1;
          }
        }
      } else if (mapped.next === 'FAILED') {
        this.metrics.failedTotal += 1;
      }

      const otherId = call.caller_id === userId ? call.receiver_id : call.caller_id;
      this._publish(`call_session:${call.id}`, mapped.event, {
        call: { ...call, media_token: null },
        state_version: call.state_version,
      });
      this._publish(`call_user:${otherId}`, mapped.event, {
        call: { ...call, media_token: null },
        state_version: call.state_version,
      });
      if (mapped.next === 'ENDED' || mapped.next === 'FAILED') {
        this._publish(`call_user:${call.receiver_id}`, 'call.notification.dismiss', {
          call_id: call.id,
          reason: mapped.next.toLowerCase(),
          state_version: call.state_version,
        });
      }
    }

    sendJson(res, out.ok ? 200 : 400, out);
    return true;
  }

  async syncUserCallState(userId) {
    if (!this.pgPool || !userId) return;
    try {
      const { rows } = await this.pgPool.query(
        `select
          (select public.format_call_session_json(cs, $1) from public.call_sessions cs
           where cs.receiver_id = $1 and cs.state in ('INITIATED','RINGING') and cs.expires_at > now()
           order by cs.created_at desc limit 1) as incoming_call,
          (select public.format_call_session_json(cs, $1) from public.call_sessions cs
           where cs.caller_id = $1 and cs.state in ('INITIATED','RINGING') and cs.expires_at > now()
           order by cs.created_at desc limit 1) as outgoing_call,
          (select public.format_call_session_json(cs, $1) from public.call_sessions cs
           where (cs.caller_id = $1 or cs.receiver_id = $1)
             and cs.state in ('ACCEPTED','CONNECTING','ACTIVE','RECONNECTING')
           order by cs.created_at desc limit 1) as active_call`,
        [userId]
      );
      const snap = rows[0] || {};
      this._publish(`call_user:${userId}`, 'call.state.sync', {
        incoming_call: snap.incoming_call || null,
        outgoing_call: snap.outgoing_call || null,
        active_call: snap.active_call || null,
        ts: Date.now(),
      });
    } catch {
      // Ignore transient sync error
    }
  }

  async getConcurrentCallCount() {
    return this._countActiveCalls().catch(() => 0);
  }

  getMetrics() {
    const avgSetupMs =
      this.metrics.setupLatencyCount > 0
        ? Math.round(this.metrics.setupLatencySumMs / this.metrics.setupLatencyCount)
        : 0;
    const avgRingMs =
      this.metrics.ringLatencyCount > 0
        ? Math.round(this.metrics.ringLatencySumMs / this.metrics.ringLatencyCount)
        : 0;
    return {
      ...this.metrics,
      avgSetupLatencyMs: avgSetupMs,
      avgRingAckLatencyMs: avgRingMs,
    };
  }
}
