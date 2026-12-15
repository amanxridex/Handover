import { Capacitor, registerPlugin } from '@capacitor/core';

const HandoverAudioNative = registerPlugin('HandoverAudio');
const isNative = () => Capacitor.isNativePlatform();

async function safeInvoke(method, args = {}, fallback = { ok: false, unsupported: true }) {
  if (!isNative()) return fallback;
  try {
    return await HandoverAudioNative[method](args);
  } catch (err) {
    return { ok: false, error: err?.message || 'NATIVE_AUDIO_ERROR' };
  }
}

export const audioSessionNativeBridge = {
  isSupported() {
    return isNative();
  },

  startAudioSession(payload = {}) {
    return safeInvoke('startAudioSession', payload, { ok: true, web: true });
  },

  updateAudioSession(payload = {}) {
    return safeInvoke('updateAudioSession', payload, { ok: true, web: true });
  },

  endAudioSession(sessionId = '') {
    return safeInvoke('endAudioSession', { sessionId: String(sessionId || '') }, { ok: true, web: true });
  },

  setMicMuted(muted) {
    return safeInvoke('setMicMuted', { muted: Boolean(muted) }, { ok: true, web: true });
  },

  setPlaybackMuted(muted) {
    return safeInvoke('setPlaybackMuted', { muted: Boolean(muted) }, { ok: true, web: true });
  },

  setAudioRoute(route) {
    return safeInvoke('setAudioRoute', { route: String(route || 'earpiece') }, { ok: true, web: true });
  },

  getSessionState() {
    return safeInvoke('getSessionState', {}, { ok: true, session: null });
  },

  consumePendingAction() {
    return safeInvoke('consumePendingAction', {}, { ok: true, action: null });
  },

  syncAuthContext({ supabaseUrl, supabaseAnonKey, sessionToken, userId, apiBaseUrl }) {
    return safeInvoke(
      'syncAuthContext',
      {
        supabaseUrl: String(supabaseUrl || ''),
        supabaseAnonKey: String(supabaseAnonKey || ''),
        sessionToken: String(sessionToken || ''),
        userId: String(userId || ''),
        apiBaseUrl: String(apiBaseUrl || ''),
      },
      { ok: true, web: true }
    );
  },

  addListener(eventName, callback) {
    if (!isNative() || typeof callback !== 'function') {
      return Promise.resolve({ remove: () => {} });
    }
    return HandoverAudioNative.addListener(eventName, callback);
  },

  onSessionAction(cb) {
    return this.addListener('onSessionAction', cb);
  },

  onAudioRouteChanged(cb) {
    return this.addListener('onAudioRouteChanged', cb);
  },

  onAudioInterrupted(cb) {
    return this.addListener('onAudioInterrupted', cb);
  },
};
