import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

import {
  CALL_STATES,
  CALL_WS_EVENTS,
  isAuthorizedTopicForUser,
  validateWsFrame,
} from '../packages/rtc-protocol/index.js';
import { HandoverCallController } from '../services/calls/callController.js';
import { HandoverPushDeliveryService } from '../services/push/pushDeliveryService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('Migration 014_chat_voice_calling.sql defines authoritative call tables, states, RLS, and RPCs', () => {
  const sql = fs.readFileSync(
    path.join(rootDir, 'supabase/migrations/014_chat_voice_calling.sql'),
    'utf8'
  );
  for (const symbol of [
    'public.user_blocks',
    'public.user_devices',
    'public.call_sessions',
    'public.call_events',
    'public.call_history',
    'uq_call_sessions_active_caller',
    'uq_call_sessions_active_receiver',
    'uq_call_sessions_idempotency',
    'allow_voice_calls',
    'who_can_call',
    'call_lockscreen_preview',
    'initiate_voice_call',
    'mark_call_ringing',
    'accept_voice_call',
    'decline_voice_call',
    'cancel_voice_call',
    'transition_voice_call_state',
    'expire_overdue_voice_calls_internal',
    'get_my_voice_call_state',
    'get_voice_call_history',
    'register_user_device',
    'unregister_user_device',
    'get_direct_messages',
    'get_my_direct_threads',
  ]) {
    assert.ok(sql.includes(symbol), `Missing SQL symbol: ${symbol}`);
  }

  for (const st of Object.values(CALL_STATES)) {
    assert.ok(sql.includes(`'${st}'`), `Missing call state ${st} in SQL constraint`);
  }
});

test('RTC protocol authorizes user-scoped call_user topics and blocks cross-user subscriptions', () => {
  assert.equal(isAuthorizedTopicForUser('call_user:user-a', 'user-a'), true);
  assert.equal(isAuthorizedTopicForUser('call_user:user-b', 'user-a'), false);
  assert.equal(isAuthorizedTopicForUser('call_session:sess-1', 'user-a'), true);
  assert.equal(validateWsFrame({ type: 'subscribe', topic: 'call_user:user-a' }).ok, true);
  assert.equal(validateWsFrame({ type: 'invalid_op' }).ok, false);
  assert.ok(CALL_WS_EVENTS.includes('call.ringing'));
  assert.ok(CALL_WS_EVENTS.includes('call.notification.dismiss'));
});

test('HandoverCallController enforces auth, busy checks, ringing ack, and WebSocket broadcasts', async () => {
  const published = [];
  const callsById = new Map();
  const mockUsers = new Map([
    ['tok-a', '11111111-1111-4111-8111-111111111111'],
    ['tok-b', '22222222-2222-4222-8222-222222222222'],
  ]);

  const mockPgPool = {
    async query(sql, params = []) {
      if (sql.includes('count(*)::integer as cnt')) {
        return { rows: [{ cnt: 0 }] };
      }
      if (sql.includes('initiate_voice_call')) {
        const [, receiverId] = params;
        if (callsById.size > 0) {
          return { rows: [{ res: { ok: false, error: 'USER_BUSY' } }] };
        }
        const call = {
          id: '33333333-3333-4333-8333-333333333333',
          call_id: '33333333-3333-4333-8333-333333333333',
          caller_id: '11111111-1111-4111-8111-111111111111',
          receiver_id: receiverId,
          state: 'INITIATED',
          state_version: 1,
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 30000).toISOString(),
          caller_name: 'Alice',
          receiver_name: 'Bob',
        };
        callsById.set(call.id, call);
        return { rows: [{ res: { ok: true, call } }] };
      }
      if (sql.includes('mark_call_ringing')) {
        const [, callId] = params;
        const c = callsById.get(callId);
        c.state = 'RINGING';
        c.state_version = 2;
        c.ringing_at = new Date().toISOString();
        return { rows: [{ res: { ok: true, call: { ...c } } }] };
      }
      if (sql.includes('get_voice_call_by_id')) {
        return { rows: [{ res: { ok: true, call: callsById.get(params[1]) } }] };
      }
      if (sql.includes('accept_voice_call')) {
        const [, callId, deviceId] = params;
        const c = callsById.get(callId);
        if (c.state === 'ACCEPTED') {
          if (deviceId === c.accepted_device_id) {
            return { rows: [{ res: { ok: true, idempotent: true, call: { ...c } } }] };
          }
          return { rows: [{ res: { ok: false, already_accepted: true, error: 'ALREADY_ACCEPTED_ON_DEVICE' } }] };
        }
        c.accepted_device_id = deviceId;
        c.state = 'ACCEPTED';
        c.state_version = 3;
        return { rows: [{ res: { ok: true, call: { ...c } } }] };
      }
      if (sql.includes('register_user_device')) {
        return { rows: [{ res: { ok: true, device_id: 'dev-1', platform: params[2], push_token_type: params[4] } }] };
      }
      return { rows: [{ res: { ok: true } }] };
    },
  };

  const signaling = {
    publishEvent(topic, event, payload) {
      published.push({ topic, event, payload });
    },
  };
  const pushService = new HandoverPushDeliveryService({ pgPool: null });
  const controller = new HandoverCallController({
    pgPool: mockPgPool,
    signaling,
    pushService,
    verifySession: async (t) => mockUsers.get(t) || null,
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const handled = await controller.handleRequest(req, res, url);
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Unauthorized check
    const unauth = await fetch(`${base}/api/calls/active`);
    assert.equal(unauth.status, 401);

    // 2. Device registration
    const reg = await fetch(`${base}/api/devices/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-b' },
      body: JSON.stringify({
        installationId: 'inst-b',
        platform: 'android',
        pushToken: 'fcm-token-123',
        pushTokenType: 'fcm',
      }),
    });
    assert.equal(reg.status, 200);
    const regJson = await reg.json();
    assert.equal(regJson.ok, true);

    // 3. Initiate call
    const initRes = await fetch(`${base}/api/calls/initiate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-a' },
      body: JSON.stringify({
        receiverId: '22222222-2222-4222-8222-222222222222',
        originType: 'CHAT',
      }),
    });
    assert.equal(initRes.status, 200);
    const initJson = await initRes.json();
    assert.equal(initJson.call.state, 'INITIATED');
    assert.ok(published.some((e) => e.topic === 'call_user:22222222-2222-4222-8222-222222222222' && e.event === 'call.incoming'));

    // 4. Busy rejection on duplicate call
    const busyRes = await fetch(`${base}/api/calls/initiate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-a' },
      body: JSON.stringify({
        receiverId: '22222222-2222-4222-8222-222222222222',
        originType: 'CHAT',
      }),
    });
    assert.equal(busyRes.status, 409);

    // 5. Device ringing ack -> notifies caller
    const ringRes = await fetch(`${base}/api/calls/${initJson.call.id}/ringing`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-b' },
      body: JSON.stringify({ deviceId: 'inst-b' }),
    });
    assert.equal(ringRes.status, 200);
    assert.ok(published.some((e) => e.topic === 'call_user:11111111-1111-4111-8111-111111111111' && e.event === 'call.ringing'));

    // 6. Atomic accept + duplicate device accept guard
    const acc1 = await fetch(`${base}/api/calls/${initJson.call.id}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-b' },
      body: JSON.stringify({ deviceId: 'inst-b-1' }),
    });
    assert.equal(acc1.status, 200);

    const retry = await fetch(`${base}/api/calls/${initJson.call.id}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-b' },
      body: JSON.stringify({ deviceId: 'inst-b-1' }),
    });
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).idempotent, true);

    const acc2 = await fetch(`${base}/api/calls/${initJson.call.id}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-b' },
      body: JSON.stringify({ deviceId: 'inst-b-2' }),
    });
    assert.equal(acc2.status, 409);
    assert.equal(published.filter(e => e.event === 'call.accepted').length, 1);
  } finally {
    server.close();
  }
});

test('Frontend, Android, and iOS native calling files exist with required surfaces', () => {
  const chat = fs.readFileSync(path.join(rootDir, 'src/components/ChatScreen.jsx'), 'utf8');
  assert.ok(chat.includes('chat-thread-call-btn'));
  assert.ok(chat.includes('chat-call-event'));
  assert.ok(chat.includes('Call Back'));

  const overlay = fs.readFileSync(path.join(rootDir, 'src/components/VoiceCallOverlay.jsx'), 'utf8');
  assert.ok(overlay.includes('Voice call with'));
  assert.ok(overlay.includes('End Call'));

  const manifest = fs.readFileSync(path.join(rootDir, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  for (const perm of [
    'RECORD_AUDIO',
    'POST_NOTIFICATIONS',
    'MANAGE_OWN_CALLS',
    'FOREGROUND_SERVICE_PHONE_CALL',
    'FOREGROUND_SERVICE_MICROPHONE',
    'BLUETOOTH_CONNECT',
    'USE_FULL_SCREEN_INTENT',
  ]) {
    assert.ok(manifest.includes(perm), `Missing Android permission: ${perm}`);
  }

  for (const rel of [
    'android/app/src/main/java/com/handover/app/calling/HandoverCallPlugin.java',
    'android/app/src/main/java/com/handover/app/calling/HandoverFirebaseMessagingService.java',
    'android/app/src/main/java/com/handover/app/calling/HandoverConnectionService.java',
    'android/app/src/main/java/com/handover/app/calling/HandoverCallService.java',
    'android/app/src/main/java/com/handover/app/calling/IncomingCallActivity.java',
    'android/app/src/main/java/com/handover/app/calling/CallActionReceiver.java',
    'android/app/src/main/java/com/handover/app/calling/CallNotificationManager.java',
    'android/app/src/main/java/com/handover/app/calling/NativeAudioManager.java',
    'android/app/src/main/java/com/handover/app/calling/NativeCallStateStore.java',
    'ios/App/App/Calling/HandoverCallPlugin.swift',
    'ios/App/App/Calling/HandoverCallKitManager.swift',
    'ios/App/App/Calling/HandoverVoipPushHandler.swift',
    'ios/App/App/Calling/HandoverKeychainStore.swift',
  ]) {
    assert.ok(fs.existsSync(path.join(rootDir, rel)), `Missing native file: ${rel}`);
  }
});
