/**
 * Empty Audio Room Presence Sync & 5-Minute Continuous Empty Auto-End Worker
 * - Refreshes last_seen_at for connected room participants subscribed on WebSocket.
 * - Cleans up stale ghost participants whose WS + HTTP heartbeat died (>75s after startup grace).
 * - Automatically ends non-permanent rooms continuously empty for 5 straight minutes.
 * - Never auto-ends Official Support Room (is_permanent = true).
 */

const ROOMS_PUBLIC_CACHE_KEY = 'handover:rooms:public:v1';

export function startRoomAutoEndWorker({
  pgPool,
  signaling = null,
  mediaEngine = null,
  redisPub = null,
  intervalMs = 10000,
  emptyMinutes = 5,
  staleSeconds = 75,
  startupGraceMs = 35000,
} = {}) {
  if (!pgPool) return { stop: () => {}, runSweepOnce: async () => ({ ok: false }) };

  let stopped = false;
  let running = false;
  const startedAtMs = Date.now();

  const runSweepOnce = async ({ forcePrune = null } = {}) => {
    if (stopped || running) return null;
    running = true;
    const client = await pgPool.connect().catch(() => null);
    if (!client) {
      running = false;
      return null;
    }

    let syncRes = null;
    let endedRooms = [];

    try {
      const pairs = signaling?.getActiveRoomUserPairs?.() || [];
      const pruneStale =
        typeof forcePrune === 'boolean'
          ? forcePrune
          : Date.now() - startedAtMs >= startupGraceMs;

      await client.query('BEGIN');
      await client.query("select set_config('handover.room_worker', '1', true)");

      const { rows: syncRows } = await client.query(
        'select public.sync_room_ws_presence_internal($1::jsonb, $2::boolean, $3::integer) as res',
        [JSON.stringify(pairs), pruneStale, staleSeconds]
      );
      syncRes = syncRows[0]?.res || null;

      const { rows: endRows } = await client.query(
        'select public.auto_end_empty_audio_rooms_internal($1::integer) as ended',
        [emptyMinutes]
      );
      endedRooms = Array.isArray(endRows[0]?.ended) ? endRows[0].ended : [];

      await client.query('COMMIT');
    } catch {
      await client.query('ROLLBACK').catch(() => {});
    } finally {
      client.release();
      running = false;
    }

    const prunedRooms = Array.isArray(syncRes?.pruned_room_ids)
      ? syncRes.pruned_room_ids
      : [];

    if ((prunedRooms.length > 0 || endedRooms.length > 0) && redisPub) {
      await redisPub.del(ROOMS_PUBLIC_CACHE_KEY).catch(() => {});
    }

    for (const rid of prunedRooms) {
      signaling?.publishEvent?.(`audio_room:${rid}`, 'room_sync', {
        type: 'participant_left',
        roomId: rid,
      });
      signaling?.publishEvent?.('rooms_lobby', 'lobby_sync', {
        type: 'participant_left',
        roomId: rid,
        ts: Date.now(),
      });
    }

    for (const room of endedRooms) {
      if (!room?.id) continue;
      await mediaEngine?.closeSession?.(`room:${room.id}`).catch(() => {});
      signaling?.publishEvent?.(`audio_room:${room.id}`, 'room_sync', {
        type: 'room_ended',
        roomId: room.id,
        reason: 'EMPTY_5M_TIMEOUT',
      });
      signaling?.publishEvent?.('rooms_lobby', 'lobby_sync', {
        type: 'room_ended',
        roomId: room.id,
        reason: 'EMPTY_5M_TIMEOUT',
        ts: Date.now(),
      });
    }

    return {
      ok: true,
      prunedCount: prunedRooms.length,
      endedCount: endedRooms.length,
      endedRooms,
    };
  };

  const timer = setInterval(() => {
    runSweepOnce().catch(() => {});
  }, intervalMs);

  return {
    runSweepOnce,
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
