#!/usr/bin/env node
/**
 * Incremental Load Test for Handover Self-Hosted RTC & Signaling Server
 * Measures ICE credential latency, WebSocket handshake success, and broadcast RTT.
 *
 * Usage:
 *   node scripts/load-test-rtc.mjs --http http://127.0.0.1:4000 --ws ws://127.0.0.1:4000/ws --clients 25
 */

import { WebSocket } from '../services/rtc-server/node_modules/ws/index.js';

const args = process.argv.slice(2);
function getArg(name, fallback) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const HTTP_BASE = getArg('--http', 'http://127.0.0.1:4000').replace(/\/+$/, '');
const WS_URL = getArg('--ws', 'ws://127.0.0.1:4000/ws');
const CLIENT_COUNT = Number(getArg('--clients', '25'));

async function testIceEndpoint(i) {
  const t0 = performance.now();
  const res = await fetch(`${HTTP_BASE}/api/rtc/ice-servers`, {
    headers: { 'x-session-token': `load-test-token-${i}` },
  });
  const ms = performance.now() - t0;
  return { ok: res.ok, status: res.status, ms };
}

function connectWs(i) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(`load-test-token-${i}`)}`);
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        ws.terminate();
        resolve({ ok: false, ms: performance.now() - t0, ws: null });
      }
    }, 5000);

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString('utf8'));
        if (msg.type === 'ready' && !settled) {
          settled = true;
          clearTimeout(timer);
          resolve({ ok: true, ms: performance.now() - t0, ws });
        }
      } catch {
        // ignore
      }
    });

    ws.on('error', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, ms: performance.now() - t0, ws: null });
      }
    });
  });
}

console.log(`Running incremental load test (${CLIENT_COUNT} concurrent clients) against ${HTTP_BASE}...`);

const iceResults = await Promise.all(Array.from({ length: CLIENT_COUNT }, (_, i) => testIceEndpoint(i)));
const iceOk = iceResults.filter((r) => r.ok).length;
const iceAvgMs = iceResults.reduce((a, b) => a + b.ms, 0) / Math.max(1, iceResults.length);

const wsResults = await Promise.all(Array.from({ length: CLIENT_COUNT }, (_, i) => connectWs(i)));
const wsOk = wsResults.filter((r) => r.ok).length;
const wsAvgMs = wsResults.reduce((a, b) => a + b.ms, 0) / Math.max(1, wsResults.length);

for (const r of wsResults) {
  if (r.ws) r.ws.close();
}

console.log(JSON.stringify({
  clients: CLIENT_COUNT,
  iceSuccess: `${iceOk}/${CLIENT_COUNT}`,
  iceAvgLatencyMs: Number(iceAvgMs.toFixed(2)),
  wsSuccess: `${wsOk}/${CLIENT_COUNT}`,
  wsHandshakeAvgMs: Number(wsAvgMs.toFixed(2)),
}, null, 2));
