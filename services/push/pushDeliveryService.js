import crypto from 'node:crypto';
import fs from 'node:fs';
import http2 from 'node:http2';

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const MAX_PUSH_QUEUE = Number(process.env.MAX_PUSH_QUEUE || 500);

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

export class HandoverPushDeliveryService {
  constructor({ pgPool = null, logger = console } = {}) {
    this.pgPool = pgPool;
    this.logger = logger;

    this.fcmServiceAccount = null;
    this.fcmTokenCache = { accessToken: '', expiresAtMs: 0 };

    this.apnsPrivateKey = '';
    this.apnsJwtCache = { token: '', issuedAtSec: 0 };

    this.queue = [];
    this.processing = false;

    this.metrics = {
      fcmSent: 0,
      fcmErrors: 0,
      apnsSent: 0,
      apnsErrors: 0,
      tokensRevoked: 0,
      queueDropped: 0,
    };

    this._loadCredentials();
  }

  _loadCredentials() {
    const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || '';
    if (credPath) {
      try {
        const raw = fs.readFileSync(credPath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed?.client_email && parsed?.private_key) {
          this.fcmServiceAccount = parsed;
        }
      } catch (err) {
        this.logger.warn('[push] Unable to load GOOGLE_APPLICATION_CREDENTIALS:', err?.message);
      }
    }

    const apnsKeyPath = process.env.APNS_PRIVATE_KEY_PATH || '';
    if (apnsKeyPath) {
      try {
        this.apnsPrivateKey = fs.readFileSync(apnsKeyPath, 'utf8');
      } catch (err) {
        this.logger.warn('[push] Unable to load APNS_PRIVATE_KEY_PATH:', err?.message);
      }
    }
  }

  isFcmConfigured() {
    return Boolean(
      this.fcmServiceAccount &&
        (process.env.FCM_PROJECT_ID || this.fcmServiceAccount.project_id)
    );
  }

  isApnsConfigured() {
    return Boolean(
      this.apnsPrivateKey &&
        process.env.APNS_TEAM_ID &&
        process.env.APNS_KEY_ID &&
        process.env.APNS_BUNDLE_ID
    );
  }

  async _getFcmAccessToken() {
    const nowMs = Date.now();
    if (this.fcmTokenCache.accessToken && nowMs < this.fcmTokenCache.expiresAtMs - 60000) {
      return this.fcmTokenCache.accessToken;
    }

    const sa = this.fcmServiceAccount;
    const nowSec = Math.floor(nowMs / 1000);
    const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64Url(
      JSON.stringify({
        iss: sa.client_email,
        scope: FCM_SCOPE,
        aud: 'https://oauth2.googleapis.com/token',
        iat: nowSec,
        exp: nowSec + 3600,
      })
    );
    const unsigned = `${header}.${claims}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    const sig = base64Url(signer.sign(sa.private_key));
    const assertion = `${unsigned}.${sig}`;

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });

    const json = await res.json();
    if (!res.ok || !json?.access_token) {
      throw new Error(`FCM_OAUTH_FAILED_${res.status}`);
    }

    this.fcmTokenCache = {
      accessToken: json.access_token,
      expiresAtMs: nowMs + Number(json.expires_in || 3600) * 1000,
    };
    return json.access_token;
  }

  _getApnsJwt() {
    const nowSec = Math.floor(Date.now() / 1000);
    if (this.apnsJwtCache.token && nowSec - this.apnsJwtCache.issuedAtSec < 2700) {
      return this.apnsJwtCache.token;
    }

    const header = base64Url(
      JSON.stringify({
        alg: 'ES256',
        kid: process.env.APNS_KEY_ID,
      })
    );
    const claims = base64Url(
      JSON.stringify({
        iss: process.env.APNS_TEAM_ID,
        iat: nowSec,
      })
    );
    const unsigned = `${header}.${claims}`;
    const signer = crypto.createSign('SHA256');
    signer.update(unsigned);
    const derSig = signer.sign({ key: this.apnsPrivateKey, dsaEncoding: 'ieee-p1363' });
    const jwt = `${unsigned}.${base64Url(derSig)}`;
    this.apnsJwtCache = { token: jwt, issuedAtSec: nowSec };
    return jwt;
  }

  async _revokeDeviceToken(token) {
    if (!this.pgPool || !token) return;
    try {
      await this.pgPool.query(
        'update public.user_devices set revoked_at = now(), updated_at = now() where push_token = $1 and revoked_at is null',
        [token]
      );
      this.metrics.tokensRevoked += 1;
    } catch {
      // Ignore cleanup failure
    }
  }

  async _sendFcmDataMessage({ device, dataPayload, ttlSeconds }) {
    if (!this.isFcmConfigured()) {
      return { ok: false, skipped: true, reason: 'FCM_NOT_CONFIGURED' };
    }

    const projectId = process.env.FCM_PROJECT_ID || this.fcmServiceAccount.project_id;
    const accessToken = await this._getFcmAccessToken();
    const safeTtl = Math.max(0, Math.min(120, Math.floor(ttlSeconds)));

    // Minimal, privacy-preserving high-priority data payload (no permanent secrets or chat history)
    const stringData = {};
    for (const [k, v] of Object.entries(dataPayload || {})) {
      if (v !== undefined && v !== null) {
        stringData[k] = String(v);
      }
    }

    const body = {
      message: {
        token: device.push_token,
        data: stringData,
        android: {
          priority: 'HIGH',
          ttl: `${safeTtl}s`,
          direct_boot_ok: true,
        },
      },
    };

    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (res.ok) {
      this.metrics.fcmSent += 1;
      this.logger.info?.(`[push] fcm_sent event=${stringData.eventType || 'unknown'} tokenSuffix=${String(device.push_token).slice(-8)}`);
      return { ok: true };
    }

    const errBody = await res.json().catch(() => ({}));
    const fcmErrCode = errBody?.error?.details?.[0]?.errorCode || errBody?.error?.status || '';
    const shouldRevoke = res.status === 404 || fcmErrCode === 'UNREGISTERED' || fcmErrCode === 'INVALID_ARGUMENT';
    this.logger.warn?.(
      `[push] fcm_error status=${res.status} code=${fcmErrCode || 'UNKNOWN'} event=${stringData.eventType || 'unknown'} tokenSuffix=${String(device.push_token).slice(-8)} revoke=${shouldRevoke}`
    );
    if (shouldRevoke) {
      await this._revokeDeviceToken(device.push_token);
    }

    this.metrics.fcmErrors += 1;
    return {
      ok: false,
      retryable: res.status >= 500 || res.status === 429,
      reason: fcmErrCode || `FCM_HTTP_${res.status}`,
    };
  }

  async _sendApnsVoipPush({ device, payload, expiresAtMs }) {
    if (!this.isApnsConfigured()) {
      return { ok: false, skipped: true, reason: 'APNS_NOT_CONFIGURED' };
    }

    const isSandbox = String(process.env.APNS_ENVIRONMENT || 'production').toLowerCase() === 'sandbox';
    const host = isSandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
    const jwt = this._getApnsJwt();
    const topic = `${process.env.APNS_BUNDLE_ID}.voip`;
    const expiration = Math.max(0, Math.floor((expiresAtMs || Date.now() + 30000) / 1000));

    return new Promise((resolve) => {
      const client = http2.connect(host);
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        try {
          client.close();
        } catch {
          // Ignore close errors
        }
        resolve(result);
      };

      client.on('error', (err) => {
        this.metrics.apnsErrors += 1;
        done({ ok: false, retryable: true, reason: err?.message || 'APNS_CONN_ERROR' });
      });

      const req = client.request({
        ':method': 'POST',
        ':path': `/3/device/${device.push_token}`,
        authorization: `bearer ${jwt}`,
        'apns-topic': topic,
        'apns-push-type': 'voip',
        'apns-priority': '10',
        'apns-expiration': String(expiration),
        'apns-id': payload.eventId || crypto.randomUUID(),
        'content-type': 'application/json',
      });

      let statusCode = 0;
      let rawResp = '';
      req.on('response', (headers) => {
        statusCode = Number(headers[':status'] || 0);
      });
      req.on('data', (chunk) => {
        rawResp += chunk.toString('utf8');
      });
      req.on('end', async () => {
        if (statusCode >= 200 && statusCode < 300) {
          this.metrics.apnsSent += 1;
          done({ ok: true });
          return;
        }
        let reason = `APNS_HTTP_${statusCode}`;
        try {
          const parsed = JSON.parse(rawResp);
          if (parsed?.reason) reason = parsed.reason;
        } catch {
          // Ignore non-JSON error
        }
        if (statusCode === 410 || reason === 'BadDeviceToken' || reason === 'Unregistered') {
          await this._revokeDeviceToken(device.push_token);
        }
        this.metrics.apnsErrors += 1;
        done({ ok: false, retryable: statusCode >= 500 || statusCode === 429, reason });
      });
      req.on('error', (err) => {
        this.metrics.apnsErrors += 1;
        done({ ok: false, retryable: true, reason: err?.message || 'APNS_REQ_ERROR' });
      });

      req.end(JSON.stringify(payload));
    });
  }

  async _fetchTargetDevices(userId) {
    if (!this.pgPool || !userId) return [];
    const { rows } = await this.pgPool.query(
      `select d.id, d.installation_id, d.platform, d.push_token, d.push_token_type
       from public.user_devices d
       left join public.user_settings us on us.profile_id = d.user_id
       where d.user_id = $1
         and d.revoked_at is null
         and d.notifications_enabled = true
         and coalesce(us.notifications_enabled, true) = true
         and coalesce(us.call_notifications_enabled, true) = true
       order by d.last_seen_at desc
       limit 8`,
      [userId]
    );
    const seenTokens = new Set();
    return rows.filter((r) => {
      if (!r?.push_token || seenTokens.has(r.push_token)) return false;
      seenTokens.add(r.push_token);
      return true;
    });
  }

  async _fetchCallPrivacyPrefs(userId) {
    if (!this.pgPool || !userId) return { lockscreenPreview: true };
    const { rows } = await this.pgPool.query(
      'select coalesce(call_lockscreen_preview, true) as lockscreen_preview from public.user_settings where profile_id = $1',
      [userId]
    );
    return { lockscreenPreview: rows[0]?.lockscreen_preview !== false };
  }

  enqueue(job) {
    if (this.queue.length >= MAX_PUSH_QUEUE) {
      this.metrics.queueDropped += 1;
      this.queue.shift();
    }
    this.queue.push({ ...job, attempt: job.attempt || 0 });
    this._drain().catch(() => {});
  }

  async _drain() {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.queue.length > 0) {
        const batch = this.queue.splice(0, 8);
        await Promise.allSettled(
          batch.map(async (job) => {
            try {
              const res = await this._executeJob(job);
              if (!res.ok && res.retryable && job.attempt < 2) {
                setTimeout(() => {
                  this.enqueue({ ...job, attempt: job.attempt + 1 });
                }, 600 * (job.attempt + 1));
              }
            } catch {
              this.metrics.fcmErrors += 1;
            }
          })
        );
      }
    } finally {
      this.processing = false;
    }
  }

  async _executeJob(job) {
    if (job.kind === 'fcm') {
      return this._sendFcmDataMessage(job);
    }
    if (job.kind === 'apns_voip') {
      return this._sendApnsVoipPush(job);
    }
    return { ok: false, skipped: true };
  }

  async dispatchIncomingCallPush(call) {
    if (!call?.receiver_id || !call?.call_id) return { dispatched: 0 };
    const expiresAtMs = call.expires_at ? new Date(call.expires_at).getTime() : Date.now() + 30000;
    const remainingSeconds = Math.max(1, Math.floor((expiresAtMs - Date.now()) / 1000));
    if (remainingSeconds <= 0) return { dispatched: 0 };

    const [devices, prefs] = await Promise.all([
      this._fetchTargetDevices(call.receiver_id),
      this._fetchCallPrivacyPrefs(call.receiver_id),
    ]);

    const eventId = crypto.randomUUID();
    const safeCallerName = prefs.lockscreenPreview ? call.caller_name || 'Handover Member' : 'Handover User';
    const safeCallerAvatar = prefs.lockscreenPreview ? call.caller_avatar || '' : '';

    let dispatched = 0;
    for (const device of devices) {
      if (device.platform === 'android' && device.push_token_type === 'fcm') {
        this.enqueue({
          kind: 'fcm',
          device,
          ttlSeconds: remainingSeconds,
          dataPayload: {
            eventType: 'call.incoming',
            eventId,
            callId: call.call_id,
            callerId: call.caller_id,
            callerName: safeCallerName,
            callerUsername: prefs.lockscreenPreview ? call.caller_username || '' : '',
            callerAvatar: safeCallerAvatar,
            createdAt: call.created_at || new Date().toISOString(),
            expiresAt: call.expires_at || new Date(expiresAtMs).toISOString(),
            stateVersion: call.state_version || 1,
            originType: call.origin_type || 'CHAT',
          },
        });
        dispatched += 1;
      } else if (device.platform === 'ios' && device.push_token_type === 'apns_voip') {
        // Apple PushKit VoIP push is sent ONLY for the initial call.incoming invitation
        this.enqueue({
          kind: 'apns_voip',
          device,
          expiresAtMs,
          payload: {
            eventType: 'call.incoming',
            eventId,
            callId: call.call_id,
            callerId: call.caller_id,
            callerName: safeCallerName,
            callerAvatar: safeCallerAvatar,
            createdAt: call.created_at || new Date().toISOString(),
            expiresAt: call.expires_at || new Date(expiresAtMs).toISOString(),
            stateVersion: call.state_version || 1,
          },
        });
        dispatched += 1;
      }
    }

    return { dispatched };
  }

  async dispatchDismissCallPush({
    receiverId,
    callId,
    reason = 'cancelled',
    acceptedDeviceId = '',
    stateVersion = 2,
  }) {
    if (!receiverId || !callId) return { dispatched: 0 };
    const devices = await this._fetchTargetDevices(receiverId);
    const eventId = crypto.randomUUID();
    let dispatched = 0;

    // Note: Do NOT send VoIP pushes for dismissal/cancellation on iOS per Apple PushKit policy;
    // iOS cancellation/dismissal goes through the established WebSocket/CallKit session.
    for (const device of devices) {
      if (acceptedDeviceId && device.installation_id === acceptedDeviceId && reason === 'accepted') {
        continue;
      }
      if (device.platform === 'android' && device.push_token_type === 'fcm') {
        this.enqueue({
          kind: 'fcm',
          device,
          ttlSeconds: 30,
          dataPayload: {
            eventType: 'call.notification.dismiss',
            eventId,
            callId,
            reason,
            acceptedDeviceId,
            stateVersion,
          },
        });
        dispatched += 1;
      }
    }

    return { dispatched };
  }

  async dispatchGenericNotificationPush({
    recipientId,
    kind = 'activity',
    title = 'Handover',
    body = '',
    url = '/notifications',
    tag = '',
  }) {
    if (!recipientId || !this.pgPool) return { dispatched: 0 };
    const { rows: devices } = await this.pgPool.query(
      `select d.id, d.installation_id, d.platform, d.push_token, d.push_token_type
       from public.user_devices d
       left join public.user_settings us on us.profile_id = d.user_id
       where d.user_id = $1
         and d.revoked_at is null
         and d.notifications_enabled = true
         and coalesce(us.notifications_enabled, true) = true
         and d.platform = 'android'
         and d.push_token_type = 'fcm'
       order by d.last_seen_at desc
       limit 8`,
      [recipientId]
    );
    const eventId = crypto.randomUUID();
    const eventType = kind === 'dm' ? 'dm.incoming' : 'notification.activity';
    let dispatched = 0;

    for (const device of devices) {
      this.enqueue({
        kind: 'fcm',
        device,
        ttlSeconds: 120,
        dataPayload: {
          eventType,
          eventId,
          title: String(title || 'Handover').slice(0, 80),
          body: String(body || '').slice(0, 180),
          url: String(url || '/notifications'),
          tag: String(tag || `handover-${eventType}-${eventId}`),
        },
      });
      dispatched += 1;
    }

    return { dispatched };
  }

  getMetrics() {
    return {
      ...this.metrics,
      queueDepth: this.queue.length,
      fcmConfigured: this.isFcmConfigured(),
      apnsConfigured: this.isApnsConfigured(),
    };
  }
}
