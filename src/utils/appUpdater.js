/* global __APP_BUILD_VERSION__ */
import { isNativePlatform } from './nativeBridge';
import { persistentAudioSessionManager, SESSION_TYPES } from '../services/persistentAudioSessionManager';

let reloadScheduled = false;

async function forceCleanReload() {
  if (reloadScheduled) return true;
  // Never interrupt an active call, live audio room, or active chat composer for a web OTA reload
  const activeType = persistentAudioSessionManager.getState()?.sessionType;
  if (activeType && activeType !== SESSION_TYPES.NONE) {
    return false;
  }
  if (typeof window !== 'undefined' && window.location?.pathname?.startsWith('/chat/')) {
    return false;
  }
  const activeTag = typeof document !== 'undefined' ? document.activeElement?.tagName : '';
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') {
    return false;
  }
  reloadScheduled = true;

  try {
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k)));
    }
  } catch {
    // Ignore cache clear failure
  }

  window.location.reload();
  return true;
}

export async function checkAndApplyAppUpdate() {
  const isRemoteHttps = typeof window !== 'undefined' && window.location?.protocol === 'https:';
  if (!import.meta.env.PROD || typeof window === 'undefined' || (isNativePlatform() && !isRemoteHttps)) {
    return false;
  }

  try {
    const swTask =
      'serviceWorker' in navigator
        ? navigator.serviceWorker
            .getRegistration()
            .then(async (reg) => {
              if (!reg) return false;
              await Promise.race([
                reg.update().catch(() => {}),
                new Promise((resolve) => setTimeout(resolve, 1600)),
              ]);
              if (reg.waiting) {
                reg.waiting.postMessage('SKIP_WAITING');
                return true;
              }
              return false;
            })
            .catch(() => false)
        : Promise.resolve(false);

    const versionTask = fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    })
      .then(async (res) => {
        if (!res.ok) return false;
        const data = await res.json();
        const remoteVer = String(data?.version || '');
        const localVer =
          typeof __APP_BUILD_VERSION__ !== 'undefined'
            ? String(__APP_BUILD_VERSION__)
            : '';
        return Boolean(remoteVer && localVer && remoteVer !== localVer);
      })
      .catch(() => false);

    const [swHasUpdate, versionChanged] = await Promise.all([
      swTask,
      versionTask,
    ]);

    if (versionChanged || swHasUpdate) {
      await forceCleanReload();
      return true;
    }
  } catch {
    // Ignore network/offline errors on pull-to-refresh
  }

  return false;
}

export async function checkNativeApkOtaUpdate(currentVersionCode = 0) {
  if (typeof window === 'undefined' || !isNativePlatform()) return null;
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const latestCode = Number(data?.latestApkVersionCode || 0);
    const localCode = Number(currentVersionCode || 0);
    if (latestCode > 0 && localCode > 0 && latestCode > localCode && data?.apkUrl) {
      return {
        updateAvailable: true,
        latestVersionCode: latestCode,
        latestVersionName: String(data.latestApkVersionName || ''),
        apkUrl: String(data.apkUrl),
      };
    }
    return null;
  } catch {
    return null;
  }
}
