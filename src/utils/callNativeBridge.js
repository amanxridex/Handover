import { Capacitor, registerPlugin } from '@capacitor/core';

const HandoverCallNative = registerPlugin('HandoverCall');

const isNative = () => Capacitor.isNativePlatform();

async function safeInvoke(method, args = {}, fallback = { ok: false, unsupported: true }) {
  if (!isNative()) return fallback;
  try {
    return await HandoverCallNative[method](args);
  } catch (err) {
    return { ok: false, error: err?.message || 'NATIVE_CALL_ERROR' };
  }
}

export const callNativeBridge = {
  isSupported() {
    return isNative();
  },

  getPlatform() {
    return Capacitor.getPlatform();
  },

  initializeCalling(config = {}) {
    return safeInvoke('initializeCalling', config, { ok: true, web: true });
  },

  syncAuthContext({ apiBaseUrl, sessionToken, userId, installationId }) {
    return safeInvoke('syncAuthContext', {
      apiBaseUrl: String(apiBaseUrl || ''),
      sessionToken: String(sessionToken || ''),
      userId: String(userId || ''),
      installationId: String(installationId || ''),
    });
  },

  registerDevice(payload = {}) {
    return safeInvoke('registerDevice', payload);
  },

  startOutgoingCall(call) {
    return safeInvoke('startOutgoingCall', {
      callId: call?.call_id || call?.id || '',
      peerId: call?.receiver_id || '',
      expiresAt: call?.expires_at || '',
      peerName: call?.receiver_name || 'Handover Member',
      peerAvatar: call?.receiver_avatar || '',
    });
  },

  reportIncomingCall(call) {
    return safeInvoke('reportIncomingCall', {
      callId: call?.call_id || call?.id || '',
      callerId: call?.caller_id || '',
      callerName: call?.caller_name || 'Handover Member',
      callerAvatar: call?.caller_avatar || '',
      createdAt: call?.created_at || '',
      expiresAt: call?.expires_at || '',
      stateVersion: call?.state_version || 1,
    });
  },

  acceptCall(callId, peerName = '') {
    return safeInvoke('acceptCall', {
      callId: String(callId || ''),
      ...(peerName ? { peerName: String(peerName) } : {}),
    });
  },

  declineCall(callId) {
    return safeInvoke('declineCall', { callId: String(callId || '') });
  },

  cancelCall(callId) {
    return safeInvoke('cancelCall', { callId: String(callId || '') });
  },

  endCall(callId) {
    return safeInvoke('endCall', { callId: String(callId || '') });
  },

  setMuted(callId, muted) {
    return safeInvoke('setMuted', { callId: String(callId || ''), muted: Boolean(muted) });
  },

  setAudioRoute(route) {
    return safeInvoke('setAudioRoute', { route: String(route || 'earpiece') });
  },

  getActiveCall() {
    return safeInvoke('getActiveCall', {}, { ok: true, activeCall: null });
  },

  getPendingCallAction() {
    return safeInvoke('getPendingCallAction', {}, { ok: true, action: null });
  },

  getPendingDeepLink() {
    return safeInvoke('getPendingDeepLink', {}, { ok: true, url: null });
  },

  onDeepLink(cb) {
    return this.addListener('onDeepLink', cb);
  },

  getPermissionsStatus() {
    return safeInvoke('getPermissionsStatus', {}, {
      ok: true,
      recordAudio: true,
      notifications: true,
      camera: true,
      location: true,
      bluetooth: true,
      media: true,
      fullScreenIntent: true,
      batteryOptimization: true,
    });
  },

  requestCallPermissions() {
    return safeInvoke('requestCallPermissions', {}, { ok: true });
  },

  requestAppPermissions(permissions = []) {
    return safeInvoke(
      'requestAppPermissions',
      Array.isArray(permissions) && permissions.length > 0 ? { permissions } : {},
      { ok: true }
    );
  },

  requestNotificationPermission() {
    return safeInvoke('requestNotificationPermission', {}, { ok: true, notifications: true });
  },

  getAppVersionInfo() {
    return safeInvoke('getAppVersionInfo', {}, { ok: true, versionCode: 0, versionName: 'web' });
  },

  openExternalUrl(url) {
    return safeInvoke('openExternalUrl', { url: String(url || '') }, { ok: false });
  },

  openFullScreenIntentSettings() {
    return safeInvoke('openFullScreenIntentSettings', {}, { ok: false });
  },

  openAppSettings() {
    return safeInvoke('openAppSettings', {}, { ok: false });
  },

  openNotificationSettings() {
    return safeInvoke('openNotificationSettings', {}, { ok: false });
  },

  requestBatteryOptimizationExemption() {
    return safeInvoke('requestBatteryOptimizationExemption', {}, { ok: false });
  },

  onPermissionsChanged(cb) {
    return this.addListener('onPermissionsChanged', cb);
  },

  addListener(eventName, callback) {
    if (!isNative() || typeof callback !== 'function') {
      return Promise.resolve({ remove: () => {} });
    }
    return HandoverCallNative.addListener(eventName, callback);
  },

  onIncomingCall(cb) {
    return this.addListener('onIncomingCall', cb);
  },
  onCallAccepted(cb) {
    return this.addListener('onCallAccepted', cb);
  },
  onCallDeclined(cb) {
    return this.addListener('onCallDeclined', cb);
  },
  onCallEnded(cb) {
    return this.addListener('onCallEnded', cb);
  },
  onAudioRouteChanged(cb) {
    return this.addListener('onAudioRouteChanged', cb);
  },
  onCallInterrupted(cb) {
    return this.addListener('onCallInterrupted', cb);
  },
  onPushToken(cb) {
    return this.addListener('onPushToken', cb);
  },
};
