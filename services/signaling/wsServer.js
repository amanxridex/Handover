import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import {
  HEARTBEAT_INTERVAL_MS,
  MAX_WS_PAYLOAD_BYTES,
  canBroadcastToTopic,
  isAuthorizedTopicForUser,
  validateWsFrame,
} from '../../packages/rtc-protocol/index.js';

export function attachHandoverSignalingServer({
  httpServer,
  verifySession,
  redisPub = null,
  redisSub = null,
  allowedOrigins = [],
  maxConnections = Number(process.env.MAX_WS_CONNECTIONS || 250),
  onTopicSubscribed = null,
}) {
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  const topics = new Map(); // topic -> Set<WebSocket>
  const seenEventIds = new Map(); // eventId -> timestamp (dedup window)
  const metrics = {
    activeConnections: 0,
    eventsBroadcasted: 0,
    rateLimitedDrops: 0,
  };

  if (redisSub) {
    redisSub.on('message', (channel, message) => {
      if (channel !== 'handover:rtc:bus') return;
      try {
        const packet = JSON.parse(message);
        deliverToLocalTopic(packet.topic, packet, packet.senderConnId);
      } catch {
        // Ignore malformed bus payload
      }
    });
    redisSub.subscribe('handover:rtc:bus').catch(() => {});
  }

  function deliverToLocalTopic(topic, packet, excludeConnId = null) {
    const subs = topics.get(topic);
    if (!subs || subs.size === 0) return;
    const wire = JSON.stringify(packet);
    for (const client of subs) {
      if (excludeConnId && client.connId === excludeConnId) continue;
      if (client.readyState === 1) {
        client.send(wire);
      }
    }
  }

  function publishEvent(topic, event, payload, senderConnId = null) {
    const packet = {
      type: 'event',
      id: crypto.randomUUID(),
      seq: ++metrics.eventsBroadcasted,
      topic,
      event,
      payload: payload || {},
      ts: Date.now(),
      senderConnId,
    };

    deliverToLocalTopic(topic, packet, senderConnId);
    if (redisPub) {
      redisPub.publish('handover:rtc:bus', JSON.stringify(packet)).catch(() => {});
    }
  }

  // Heartbeat ping/pong to prune dead sockets
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);

  wss.on('close', () => clearInterval(heartbeat));

  wss.on('connection', async (ws, req) => {
    if (metrics.activeConnections >= maxConnections) {
      ws.close(1013, 'SERVER_CAPACITY_REACHED');
      return;
    }

    const origin = req.headers.origin || '';
    if (
      allowedOrigins.length > 0 &&
      origin &&
      !allowedOrigins.includes('*') &&
      !allowedOrigins.includes(origin)
    ) {
      ws.close(1008, 'ORIGIN_NOT_ALLOWED');
      return;
    }

    const url = new URL(req.url || '/ws', 'http://localhost');
    const token = url.searchParams.get('token') || '';
    const userId = await verifySession(token);
    if (!userId) {
      ws.close(1008, 'UNAUTHORIZED');
      return;
    }

    ws.connId = crypto.randomUUID();
    ws.userId = userId;
    ws.isAlive = true;
    ws.subscribedTopics = new Set();
    ws.rlWindowStart = Date.now();
    ws.rlCount = 0;
    metrics.activeConnections += 1;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.send(JSON.stringify({ type: 'ready', connId: ws.connId, userId }));

    ws.on('message', (data) => {
      // Rate limit: max 240 frames per 10 seconds per socket (accommodates trickle ICE + chat)
      const now = Date.now();
      if (now - ws.rlWindowStart > 10000) {
        ws.rlWindowStart = now;
        ws.rlCount = 0;
      }
      ws.rlCount += 1;
      if (ws.rlCount > 240) {
        metrics.rateLimitedDrops += 1;
        ws.send(JSON.stringify({ type: 'error', error: 'RATE_LIMITED' }));
        return;
      }

      let raw;
      try {
        raw = JSON.parse(data.toString('utf8'));
      } catch {
        return;
      }

      const check = validateWsFrame(raw);
      if (!check.ok) {
        ws.send(JSON.stringify({ type: 'error', error: check.error }));
        return;
      }

      if (raw.id) {
        if (seenEventIds.has(raw.id)) return;
        seenEventIds.set(raw.id, now);
        if (seenEventIds.size > 5000) {
          const cutoff = now - 60000;
          for (const [k, ts] of seenEventIds.entries()) {
            if (ts < cutoff) seenEventIds.delete(k);
          }
        }
        ws.send(JSON.stringify({ type: 'ack', id: raw.id }));
      }

      if (check.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', ts: now }));
        return;
      }

      if (check.type === 'subscribe') {
        if (!isAuthorizedTopicForUser(raw.topic, ws.userId)) {
          ws.send(JSON.stringify({ type: 'error', error: 'FORBIDDEN_TOPIC' }));
          return;
        }
        let set = topics.get(raw.topic);
        if (!set) {
          set = new Set();
          topics.set(raw.topic, set);
        }
        set.add(ws);
        ws.subscribedTopics.add(raw.topic);
        onTopicSubscribed?.(raw.topic, ws.userId);
        return;
      }

      if (check.type === 'unsubscribe') {
        const set = topics.get(raw.topic);
        if (set) {
          set.delete(ws);
          if (set.size === 0) topics.delete(raw.topic);
        }
        ws.subscribedTopics.delete(raw.topic);
        return;
      }

      if (check.type === 'broadcast' || check.type === 'typing') {
        if (!canBroadcastToTopic(raw.topic, ws.userId)) return;
        publishEvent(
          raw.topic,
          raw.event || check.type,
          { ...(raw.payload || {}), authenticatedSenderId: ws.userId },
          ws.connId
        );
      }
    });

    ws.on('close', () => {
      metrics.activeConnections = Math.max(0, metrics.activeConnections - 1);
      for (const t of ws.subscribedTopics) {
        const set = topics.get(t);
        if (set) {
          set.delete(ws);
          if (set.size === 0) topics.delete(t);
        }
      }
    });
  });

  function getActiveRoomUserPairs() {
    const pairs = [];
    const seen = new Set();
    for (const [topic, clients] of topics.entries()) {
      if (!topic.startsWith('audio_room:')) continue;
      const roomId = topic.slice('audio_room:'.length).trim();
      if (!roomId || !clients || clients.size === 0) continue;
      for (const client of clients) {
        if (client.readyState !== 1 || !client.userId) continue;
        const key = `${roomId}:${client.userId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push({ room_id: roomId, user_id: client.userId });
      }
    }
    return pairs;
  }

  return {
    wss,
    publishEvent,
    getActiveRoomUserPairs,
    getMetrics: () => ({ ...metrics, activeTopics: topics.size }),
  };
}
