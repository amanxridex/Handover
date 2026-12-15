/**
 * Server-Authoritative 30-Second Call Ringing Expiry Worker
 * Ensures calls expire cleanly on the backend even if all clients disconnect,
 * dismisses native Android notifications, and emits call.missed events.
 */

export function startCallExpiryWorker({
  pgPool,
  publishEvent,
  pushService,
  onMissed,
  intervalMs = 1000,
}) {
  if (!pgPool) return { stop: () => {} };

  let stopped = false;
  let running = false;

  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const { rows } = await pgPool.query(
        'select public.expire_overdue_voice_calls_internal() as expired'
      );
      const expired = Array.isArray(rows[0]?.expired) ? rows[0].expired : [];
      for (const item of expired) {
        onMissed?.();
        publishEvent?.(`call_user:${item.caller_id}`, 'call.missed', {
          call_id: item.call_id,
          state_version: item.state_version,
        });
        publishEvent?.(`call_user:${item.receiver_id}`, 'call.missed', {
          call_id: item.call_id,
          state_version: item.state_version,
        });
        publishEvent?.(`call_user:${item.receiver_id}`, 'call.notification.dismiss', {
          call_id: item.call_id,
          reason: 'missed',
          state_version: item.state_version,
        });
        await pushService?.dispatchDismissCallPush?.({
          receiverId: item.receiver_id,
          callId: item.call_id,
          reason: 'missed',
          stateVersion: item.state_version,
        }).catch(() => {});
      }
    } catch {
      // Ignore transient poll errors; next tick retries
    } finally {
      running = false;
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
