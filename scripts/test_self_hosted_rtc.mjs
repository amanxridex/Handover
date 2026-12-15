import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildTimeLimitedIceServers } from '../api/rtc/ice-servers.js';
import {
  isAuthorizedTopicForUser,
  validateWsFrame,
} from '../packages/rtc-protocol/index.js';

test('buildTimeLimitedIceServers generates valid HMAC credentials and only Handover STUN/TURN URLs', () => {
  const secret = 'test-turn-shared-secret-64-bytes';
  const result = buildTimeLimitedIceServers({
    userId: 'user-123',
    turnSecret: secret,
    stunDomain: 'stun.handover.example',
    turnDomain: 'turn.handover.example',
    ttlSeconds: 3600,
  });

  assert.equal(result.ttl, 3600);
  assert.equal(result.iceServers.length, 2);
  assert.deepEqual(result.iceServers[0].urls, ['stun:stun.handover.example:3478']);

  const turnEntry = result.iceServers[1];
  assert.ok(turnEntry.urls.includes('turn:turn.handover.example:3478?transport=udp'));
  assert.ok(turnEntry.urls.includes('turn:turn.handover.example:3478?transport=tcp'));
  assert.ok(turnEntry.urls.includes('turns:turn.handover.example:5349?transport=tcp'));

  const expectedCred = crypto
    .createHmac('sha1', secret)
    .update(turnEntry.username)
    .digest('base64');
  assert.equal(turnEntry.credential, expectedCred);
});

test('rtc-protocol validates frames and enforces user-scoped topic authorization', () => {
  assert.equal(validateWsFrame({ type: 'subscribe', topic: 'audio_room:1' }).ok, true);
  assert.equal(validateWsFrame({ type: 'unknown_type' }).ok, false);
  assert.equal(isAuthorizedTopicForUser('audio_room_user:u1', 'u1'), true);
  assert.equal(isAuthorizedTopicForUser('audio_room_user:u2', 'u1'), false);
  assert.equal(isAuthorizedTopicForUser('private_call_user:u2', 'u1'), false);
});

test('Frontend src/ has zero external real-time communication dependencies', () => {
  const filesToCheck = [
    'src/services/realtimeService.js',
    'src/utils/roomWebRtc.js',
    'src/utils/privateCallWebRtc.js',
    'src/utils/iceConfig.js',
  ];
  const forbidden = ['supabase.channel', 'stun.l.google.com', 'firebase', 'agora', 'twilio', 'pusher', 'ably', 'livekit'];
  for (const rel of filesToCheck) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    for (const term of forbidden) {
      assert.ok(!content.includes(term), `Found forbidden external dependency "${term}" in ${rel}`);
    }
  }
});
