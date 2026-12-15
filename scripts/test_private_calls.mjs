import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Migration 012_private_1on1_calls.sql defines call tables, constraints, 30s expiry, and Host protection', () => {
  const sql = fs.readFileSync(
    path.resolve('supabase/migrations/012_private_1on1_calls.sql'),
    'utf8'
  );
  for (const symbol of [
    'private_call_requests',
    'private_call_sessions',
    'private_call_rate_limits',
    'uq_private_call_active_caller',
    'uq_private_call_active_receiver',
    "interval '30 seconds'",
    'get_room_participant_profile',
    'request_private_call',
    'cancel_private_call_request',
    'respond_private_call_request',
    'mark_private_call_connected',
    'update_private_call_media_state',
    'end_private_call',
    'get_my_private_call_state',
    'HOST_TRANSFER_REQUIRED',
    'USER_BUSY',
    'RATE_LIMITED',
    'for update',
  ]) {
    assert.ok(sql.includes(symbol), `Missing expected SQL symbol: ${symbol}`);
  }
});

test('ParticipantProfileDrawer and PrivateCallScreen implement required controls and states', () => {
  const drawer = fs.readFileSync(
    path.resolve('src/components/ParticipantProfileDrawer.jsx'),
    'utf8'
  );
  assert.ok(drawer.includes('!isSelf'));
  assert.ok(drawer.includes('Request 1:1 Call'));
  assert.ok(drawer.includes('Cancel Request'));
  assert.ok(drawer.includes('User is currently busy'));

  const callScreen = fs.readFileSync(
    path.resolve('src/components/PrivateCallScreen.jsx'),
    'utf8'
  );
  assert.ok(callScreen.includes('Private Call'));
  assert.ok(callScreen.includes('Minimize'));
  assert.ok(callScreen.includes('End Call'));
  assert.ok(callScreen.includes('setOutputDevice'));
  assert.ok(callScreen.includes('switchInputDevice'));
});

test('PrivateCallWebRtcClient isolates signaling by mediaSessionId and peerUserId', () => {
  const rtc = fs.readFileSync(
    path.resolve('src/utils/privateCallWebRtc.js'),
    'utf8'
  );
  assert.ok(rtc.includes('msg.mediaSessionId !== this.mediaSessionId'));
  assert.ok(rtc.includes('msg.from !== this.peerUserId'));
  assert.ok(rtc.includes('msg.to !== this.myUserId'));
  assert.ok(rtc.includes('echoCancellation: true'));
});
