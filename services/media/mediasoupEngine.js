/**
 * Handover Self-Hosted Mediasoup SFU Engine
 * Manages isolated Routers, WebRtcTransports, Producers, and Consumers
 * for public/private audio rooms and 1:1 private calls.
 */

const STAGE_ROLES = new Set(['host', 'admin', 'speaker']);

export class HandoverMediasoupEngine {
  constructor({ announcedIp = '127.0.0.1', rtcMinPort = 40000, rtcMaxPort = 40100 } = {}) {
    this.announcedIp = announcedIp;
    this.rtcMinPort = rtcMinPort;
    this.rtcMaxPort = rtcMaxPort;
    this.worker = null;
    this.routers = new Map(); // sessionId -> { router, transports: Map, producers: Map, type }
  }

  async init() {
    if (this.worker) return true;
    try {
      const mediasoup = await import('mediasoup');
      this.worker = await mediasoup.createWorker({
        rtcMinPort: this.rtcMinPort,
        rtcMaxPort: this.rtcMaxPort,
        logLevel: 'warn',
      });
      this.worker.on('died', () => {
        this.worker = null;
      });
      return true;
    } catch {
      // Running in non-SFU environment (e.g. Windows dev without native C++ worker)
      return false;
    }
  }

  async ensureRouter(sessionId, type = 'room') {
    if (!this.worker) {
      const ok = await this.init();
      if (!ok) throw new Error('MEDIASOUP_WORKER_UNAVAILABLE');
    }
    let entry = this.routers.get(sessionId);
    if (entry) return entry;

    const router = await this.worker.createRouter({
      mediaCodecs: [
        {
          kind: 'audio',
          mimeType: 'audio/opus',
          clockRate: 48000,
          channels: 2,
        },
      ],
    });

    entry = {
      type,
      router,
      transports: new Map(),
      producers: new Map(),
    };
    this.routers.set(sessionId, entry);
    return entry;
  }

  async createTransport(sessionId, userId, direction, role = 'listener') {
    if (direction === 'send' && !STAGE_ROLES.has(role) && role !== 'private_call') {
      throw new Error('LISTENER_CANNOT_PUBLISH_AUDIO');
    }
    const entry = await this.ensureRouter(sessionId);
    const transport = await entry.router.createWebRtcTransport({
      listenIps: [{ ip: '0.0.0.0', announcedIp: this.announcedIp }],
      enableUdp: true,
      enableTcp: true,
      preferUdp: true,
    });
    entry.transports.set(`${userId}:${direction}`, transport);
    return {
      id: transport.id,
      iceParameters: transport.iceParameters,
      iceCandidates: transport.iceCandidates,
      dtlsParameters: transport.dtlsParameters,
    };
  }

  async closeSession(sessionId) {
    const entry = this.routers.get(sessionId);
    if (!entry) return;
    for (const t of entry.transports.values()) {
      t.close();
    }
    entry.router.close();
    this.routers.delete(sessionId);
  }

  getMetrics() {
    return {
      workerActive: Boolean(this.worker),
      activeRouters: this.routers.size,
    };
  }
}
