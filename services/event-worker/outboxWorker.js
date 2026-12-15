/**
 * Transactional PostgreSQL Outbox Worker
 * Polls pending rows in public.event_outbox and dispatches them to
 * the self-hosted WebSocket signaling bus idempotently.
 */

export function startOutboxWorker({ pgPool, publishEvent, intervalMs = 1000 }) {
  if (!pgPool) return { stop: () => {} };

  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    const client = await pgPool.connect().catch(() => null);
    if (!client) return;
    try {
      await client.query('begin');
      const { rows } = await client.query(
        `select id, topic, event_type, payload
         from public.event_outbox
         where status = 'pending'
         order by created_at asc
         limit 50
         for update skip locked`
      );
      for (const row of rows) {
        publishEvent(row.topic, row.event_type, row.payload);
        await client.query(
          `update public.event_outbox
           set status = 'published', published_at = now(), attempts = attempts + 1
           where id = $1`,
          [row.id]
        );
      }
      await client.query('commit');
    } catch {
      await client.query('rollback').catch(() => {});
    } finally {
      client.release();
    }
  };

  const timer = setInterval(tick, intervalMs);
  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
