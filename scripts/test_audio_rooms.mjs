import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Migration 011_audio_rooms.sql defines all tables, 8-digit code, rate limiting, and 10s server expiry', () => {
  const sql = fs.readFileSync(
    path.resolve('supabase/migrations/011_audio_rooms.sql'),
    'utf8'
  );
  for (const symbol of [
    'audio_rooms',
    'audio_room_participants',
    'audio_room_join_requests',
    'audio_room_speaker_requests',
    'audio_room_notifications',
    'audio_room_moderation_events',
    'audio_room_search_rate_limits',
    'generate_unique_audio_room_code',
    'create_audio_room',
    'list_public_audio_rooms',
    'search_audio_rooms',
    'join_audio_room',
    'request_private_room_join',
    'resolve_private_room_join',
    'request_to_speak',
    'resolve_speaker_request',
    'moderate_room_participant',
    'update_audio_room_mic_state',
    'leave_audio_room',
    'end_audio_room',
    'get_audio_room_state',
    "interval '10 seconds'",
    'LISTENER_CANNOT_PUBLISH_AUDIO',
    'PRIVATE_APPROVAL_REQUIRED',
    'RATE_LIMITED',
    'for update',
  ]) {
    assert.ok(sql.includes(symbol), `Missing expected SQL symbol: ${symbol}`);
  }
});

test('roomWebRtc.js enforces stage roles and recvonly for listeners', () => {
  const rtcSource = fs.readFileSync(
    path.resolve('src/utils/roomWebRtc.js'),
    'utf8'
  );
  assert.ok(rtcSource.includes("LISTENER_CANNOT_PUBLISH_AUDIO"));
  assert.ok(rtcSource.includes("direction: 'recvonly'"));
  assert.ok(rtcSource.includes('this.allowedStageIds.has(peerId)'));
  assert.ok(rtcSource.includes('this.disableMic()'));
});

test('RoomsScreen.jsx preserves TEST 1-5 rooms and implements Public/Private + Raise Hand flows', () => {
  const roomsSource = fs.readFileSync(
    path.resolve('src/components/RoomsScreen.jsx'),
    'utf8'
  );
  for (const expected of [
    'TEST 1',
    'TEST 2',
    'TEST 3',
    'TEST 4',
    'TEST 5',
    'Search by Room ID or room name',
    'Room not found.',
    'Waiting for host approval.',
    'Request to Join',
    'Raise Hand',
    'End Room',
  ]) {
    assert.ok(roomsSource.includes(expected), `Missing UI text: ${expected}`);
  }
});
