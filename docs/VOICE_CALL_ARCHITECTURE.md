# Handover Voice Call Architecture

## 1. Overview & Infrastructure Ownership

Handover implements private 1:1 WhatsApp-style voice calling directly inside personal chats while reusing the existing room-origin private calling engine (`CHAT` and `AUDIO_ROOM` origins).

| Layer | Technology | Responsibility |
| --- | --- | --- |
| **Frontend & Serverless Web APIs** | React 19 + Vite on **Vercel** (`handover.playstax.xyz`) | Chat UI, Calls History, Voice Call Overlay, Minimized Banner, Settings |
| **Auth, Database & History** | **Supabase** PostgreSQL (`vjhadnhizidigrccrsna`) | Session verification, authoritative `call_sessions`, `call_events`, `call_history`, `user_devices`, `user_blocks`, privacy preferences |
| **Signaling & Call APIs** | Custom Node.js WS + HTTP Server on **AWS Lightsail** (`rtc.playstax.xyz`) | `/api/calls/*`, `/api/devices/*`, `/api/rtc/ice-servers`, `/ws`, 30s expiry worker, outbox worker |
| **Media Relay & NAT Traversal** | Self-hosted **coturn** (`stun.playstax.xyz` / `turn.playstax.xyz`) + **mediasoup** | Time-limited HMAC TURN credentials, STUN/TURN UDP/TCP/TLS relay, Opus audio |
| **Coordination** | Self-hosted **Redis** (`127.0.0.1:6379`) | Multi-topic pub/sub across WebSocket connections |
| **OS Wakeups Only** | **FCM HTTP v1** (Android) & **APNs PushKit VoIP** (iOS) | Strictly OS notification delivery & background wakeups; zero auth/DB/media |

---

## 2. Unified Server-Authoritative Call State Machine

All transitions are enforced transactionally inside PostgreSQL (`public.call_sessions` with `FOR UPDATE` row locks and monotonic `state_version`):

```
INITIATED ──(device ring ack)──> RINGING ──(accept)──> ACCEPTED ──> CONNECTING ──> ACTIVE <──> RECONNECTING
    │                               │                     │             │             │             │
    ├──(cancel)─────────────────────┴──> CANCELLED        │             │             └──(end)─────> ENDED
    ├──(decline)────────────────────┴──> DECLINED         └─────────────┴──(error/timeout)────────> FAILED
    └──(30s expiry worker)──────────┴──> MISSED
(Busy receiver on initiation) ─────────> BUSY
```

- **No fake ringing:** Caller displays `Calling...` on `INITIATED` and transitions to `Ringing...` only after an eligible recipient device acknowledges alert presentation (`POST /api/calls/:id/ringing`).
- **Terminal immutability:** `DECLINED`, `CANCELLED`, `MISSED`, `BUSY`, `FAILED`, and `ENDED` cannot be reopened.
- **Single active call guarantee:** Partial unique indexes (`uq_call_sessions_active_caller`, `uq_call_sessions_active_receiver`) and `is_user_busy_for_call()` prevent simultaneous calls across both `CHAT` and `AUDIO_ROOM` origins.
- **Host protection:** If a host with other connected room participants accepts or initiates a private call, `HOST_TRANSFER_REQUIRED` prevents leaving an audio room hostless.

---

## 3. Media Path & Peer IP Privacy Note

- **1:1 Private Voice Calls:** `PrivateCallWebRtcClient` establishes an Opus `RTCPeerConnection` using Handover's authenticated self-hosted ICE servers (`GET /api/rtc/ice-servers` -> `coturn`), with `echoCancellation`, `noiseSuppression`, `autoGainControl`, `pc.getStats()` live quality telemetry, and bounded `iceRestart` recovery (`25s` grace window).
- **Resource efficiency on 2 GB / 2 vCPU Lightsail:** Routing 1:1 calls directly via ICE/STUN/TURN avoids unnecessary SFU media transcoding/forwarding overhead on the single `MEDIASOUP_WORKERS=1` worker reserved for multi-party Audio Rooms.
- **Peer IP privacy:** When `VITE_FORCE_TURN_RELAY=false` (default), standard ICE may select direct `host`/`srflx` candidates between peers if reachable, exposing peer IP addresses to the call partner. Setting `VITE_FORCE_TURN_RELAY=true` enforces `iceTransportPolicy: 'relay'` so all media passes strictly through `turn.playstax.xyz` (`54.206.161.95`), hiding participant IP addresses at the cost of higher TURN relay bandwidth.
- **Zero audio recording:** Handover never records, buffers, or stores private call audio.

---

## 4. Real-Time WebSocket Events & Recovery

Authenticated topic `call_user:<userId>` (strictly checked in `packages/rtc-protocol/index.js`: `targetId === userId`) and `call_session:<callId>` emit:

- `call.incoming`, `call.initiated`, `call.ringing`, `call.accepted`, `call.declined`, `call.cancelled`, `call.connecting`, `call.connected`, `call.reconnecting`, `call.missed`, `call.busy`, `call.failed`, `call.ended`, `call.state.sync`, `call.notification.dismiss`.

On WebSocket reconnect/subscribe to `call_user:<userId>`, `wsServer.js` triggers `callController.syncUserCallState(userId)` to push `call.state.sync` immediately.
