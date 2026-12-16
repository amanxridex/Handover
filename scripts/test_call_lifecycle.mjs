import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { setImmediate as flush } from 'node:timers/promises';

// Bundle the actual lifecycle with deterministic transport and platform boundaries.
const { outputFiles } = await build({
  stdin: {
    contents: "export * from './src/services/callEngine.js'; export * from './src/utils/privateCallWebRtc.js';",
    resolveDir: process.cwd(),
  },
  bundle: true, write: false, format: 'esm',
  define: { 'import.meta.env': JSON.stringify({ VITE_RTC_API_URL: 'https://test.invalid' }) },
  plugins: [{
    name: 'call-test',
    setup(builder) {
      builder.onResolve({ filter: /^\./ }, ({ path, importer }) => importer === '<stdin>' ? undefined : { path, namespace: 'mock' });
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: `
        export const supabase = null, isSupabaseConfigured = false;
        export const getStoredSessionToken = () => 'token';
        export const subscribeRealtimeChannel = (_, name, cb) => {
          events.set(name, cb);
          const listeners = events;
          return () => listeners.delete(name);
        };
        export const callNativeBridge = {
          isSupported: () => false,
          startOutgoingCall: async c => actions.push('dial:' + c.id),
          acceptCall: async id => actions.push('answer:' + id),
          endCall: async id => actions.push('end:' + id),
        };
        export const getHandoverIceServers = async () => [];
        export async function noop() {}
        export { noop as broadcastRealtimeEvent, noop as sendPriorityPushToRecipient,
          noop as playCallBusyTone, noop as playCallConnectedTone, noop as playCallEndedTone,
          noop as startIncomingRingtone, noop as startOutgoingRingback, noop as stopAllCallSounds };
      ` }));
    },
  }],
});
const { startCallEngineLifecycle, PrivateCallWebRtcClient } = await import('data:text/javascript;base64,' +
  Buffer.from(outputFiles[0].contents).toString('base64'));
const outgoing = { id: 'one', state: 'INITIATED', caller_id: 'me', receiver_id: 'you', state_version: 1 };
const incoming = { ...outgoing, caller_id: 'you', receiver_id: 'me' };
const active = { ...incoming, state: 'ACTIVE', state_version: 3 };
const empty = { ok: true, active_call: null, incoming_call: null, outgoing_call: null };
const response = data => new Response(JSON.stringify(data));
function setup(t, handler = () => response(empty)) {
  globalThis.actions = [];
  globalThis.events = new Map();
  const states = [];
  t.mock.method(globalThis, 'fetch', handler);
  const engine = startCallEngineLifecycle({ userId: 'me', onStateChange: c => states.push(c?.state || null) });
  t.after(() => { engine.stop(); delete globalThis.events; delete globalThis.actions; });
  return { engine, states };
}

test('an old empty poll cannot erase a newer dial, and a failed poll is not a hangup', async t => {
  const delayed = Promise.withResolvers();
  let first = true;
  const { engine, states } = setup(t, () => {
    if (first) { first = false; return delayed.promise; }
    throw new Error('offline');
  });
  engine.applyCallState(outgoing, 'dial');
  delayed.resolve(response(empty));
  await flush();
  await engine.syncFromServer();
  assert.deepEqual(states, ['INITIATED']);
  assert.deepEqual(actions, ['dial:one']);
});

test('a snapshot alone cannot dial or open media on another device', async t => {
  const { states } = setup(t, () => response({ ...empty, active_call: active }));
  await flush();
  await events.get('call.initiated')({ call: outgoing });
  assert.deepEqual(states, []);
  assert.deepEqual(actions, []);
});

test('close wins over late success, ringing and stale events for the previous id', async t => {
  const { engine, states } = setup(t);
  engine.forget('one');
  engine.applyCallState(outgoing, 'dial');
  engine.applyCallState({ ...outgoing, id: 'two' }, 'dial');
  await events.get('call.notification.dismiss')({ call_id: 'one', reason: 'ended' });
  await events.get('call.ended')({ call: { ...outgoing, state: 'ENDED' } });
  assert.deepEqual(actions, ['dial:two']);
  assert.deepEqual(states, ['INITIATED']);
});

test('a duplicate answer shares a single request, and older ringing cannot regress media', async t => {
  const { engine, states } = setup(t, url => response(url.endsWith('/accept') ? { ok: true, call: active } : empty));
  engine.applyCallState(incoming);
  await Promise.all([engine.answer('one'), engine.answer('one')]);
  engine.applyCallState(incoming);
  assert.deepEqual(states, ['INITIATED', 'ACTIVE']);
  assert.deepEqual(actions, ['answer:one']);
});

test('answer rejected by server never acquires media or reopens the call', async t => {
  const { engine, states } = setup(t, () => response({ ok: false, already_accepted: true, error: 'ALREADY_ACCEPTED_ON_DEVICE' }));
  engine.applyCallState(incoming);
  await engine.answer('one');
  engine.applyCallState(active);
  assert.deepEqual(states, ['INITIATED', null]);
  assert.ok(!actions.includes('answer:one'));
});

test('expiry stops ringing without a server dismissal', async t => {
  const { engine, states } = setup(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  engine.applyCallState({ ...incoming, expires_at: new Date(Date.now() + 30000).toISOString() });
  t.mock.timers.tick(30001);
  engine.applyCallState(incoming);
  assert.deepEqual(states, ['INITIATED', null]);
});

test('an expired, older ringing event cannot end an active call', async t => {
  const { engine, states } = setup(t);
  engine.applyCallState(active, 'answer');
  engine.applyCallState({ ...incoming, expires_at: new Date(0).toISOString() });
  assert.deepEqual(states, ['ACTIVE']);
});

test('early WebRTC offers wait for the microphone, then negotiate on a single peer', async t => {
  setup(t);
  const permission = Promise.withResolvers();
  const track = { stop: t.mock.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true, value: { getUserMedia: () => permission.promise },
  });
  const steps = [];
  globalThis.RTCPeerConnection = class {
    constructor() { steps.push('create'); }
    addTrack() { steps.push('track'); }
    async setRemoteDescription() { steps.push('offer'); }
    async createAnswer() { return { type: 'answer' }; }
    async setLocalDescription() { steps.push('answer'); }
    close() {}
  };
  globalThis.RTCSessionDescription = class {};
  const client = new PrivateCallWebRtcClient({ mediaSessionId: 'm', myUserId: 'me', peerUserId: 'you' });
  t.after(() => {
    client.destroy();
    delete navigator.mediaDevices;
    delete globalThis.RTCPeerConnection;
    delete globalThis.RTCSessionDescription;
  });
  const start = client.start();
  events.get('rtc_signal')({ type: 'offer', mediaSessionId: 'm', from: 'you', to: 'me', sdp: { sdp: 'test' } });
  await flush();
  assert.deepEqual(steps, []);
  permission.resolve(stream);
  await start;
  await flush();
  assert.deepEqual(steps, ['create', 'track', 'offer', 'answer']);
  client.destroy();
  assert.equal(track.stop.mock.callCount(), 1);
});
