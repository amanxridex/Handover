import { callNativeBridge } from '../utils/callNativeBridge';
import { isNativePlatform } from '../utils/nativeBridge';
import {
  getNotificationPermission,
  requestNotificationPermissionAndRegister,
  syncDevicePushSubscription,
} from './nativeNotifySender';
import { registerDevicePushToken } from './callEngine';
import { getStoredSettings } from './settingsService';

const STARTUP_PROMPT_KEY = 'handover_startup_permissions_v1';
const WEB_PERM_CACHE_KEY = 'handover_web_perm_state_v1';

export const PERMISSION_CATALOG = [
  {
    id: 'notifications',
    title: 'Notifications',
    desc: 'Incoming voice calls (even when app is closed or locked), direct messages, likes & comments',
    settingsKey: 'notificationsEnabled',
    essential: true,
    nativeOnly: false,
    specialOsOnly: false,
  },
  {
    id: 'recordAudio',
    title: 'Microphone',
    desc: '1:1 voice calls and speaking inside live Audio Rooms',
    settingsKey: 'permMicAllowed',
    essential: true,
    nativeOnly: false,
    specialOsOnly: false,
  },
  {
    id: 'camera',
    title: 'Camera',
    desc: 'Take photos and vertical clips for profile, posts & Overs',
    settingsKey: 'permCameraAllowed',
    essential: true,
    nativeOnly: false,
    specialOsOnly: false,
  },
  {
    id: 'location',
    title: 'Location',
    desc: 'Location context and nearby creator/founder discovery',
    settingsKey: 'permLocationAllowed',
    essential: true,
    nativeOnly: false,
    specialOsOnly: false,
  },
  {
    id: 'media',
    title: 'Photos & Media',
    desc: 'Upload photos and videos from your device gallery',
    settingsKey: 'permMediaAllowed',
    essential: false,
    nativeOnly: true,
    specialOsOnly: false,
  },
  {
    id: 'bluetooth',
    title: 'Bluetooth Audio',
    desc: 'Route voice calls cleanly through Bluetooth earbuds & headsets',
    settingsKey: 'permBluetoothAllowed',
    essential: false,
    nativeOnly: true,
    specialOsOnly: false,
  },
  {
    id: 'fullScreenIntent',
    title: 'Lock-Screen Incoming Calls',
    desc: 'Show incoming call screen automatically when your phone is locked',
    settingsKey: null,
    essential: true,
    nativeOnly: true,
    specialOsOnly: true,
  },
  {
    id: 'batteryOptimization',
    title: 'Unrestricted Background Delivery',
    desc: 'Prevent Doze mode from delaying calls & messages when app is closed',
    settingsKey: null,
    essential: true,
    nativeOnly: true,
    specialOsOnly: true,
  },
];

export function getVisiblePermissionCatalog() {
  const isNative = callNativeBridge.isSupported();
  return PERMISSION_CATALOG.filter((item) => isNative || !item.nativeOnly);
}

export function hasCompletedStartupPermissions() {
  try {
    return window.localStorage.getItem(STARTUP_PROMPT_KEY) === 'done';
  } catch {
    return false;
  }
}

export function markStartupPermissionsHandled() {
  try {
    window.localStorage.setItem(STARTUP_PROMPT_KEY, 'done');
  } catch {
    // Ignore storage error
  }
}

function readWebPermCache() {
  try {
    const raw = window.localStorage.getItem(WEB_PERM_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeWebPermCache(patch) {
  try {
    const prev = readWebPermCache();
    window.localStorage.setItem(WEB_PERM_CACHE_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {
    // Ignore storage error
  }
}

async function queryBrowserPermission(name) {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return null;
  }
  try {
    const status = await navigator.permissions.query({ name });
    return status?.state || null; // 'granted' | 'denied' | 'prompt'
  } catch {
    return null;
  }
}

export async function fetchLivePermissionsSnapshot(settingsInput = null) {
  const settings = settingsInput || getStoredSettings();
  const isNative = callNativeBridge.isSupported();

  const app = {
    notifications: settings.notificationsEnabled !== false,
    recordAudio: settings.permMicAllowed !== false,
    camera: settings.permCameraAllowed !== false,
    location: settings.permLocationAllowed !== false,
    media: settings.permMediaAllowed !== false,
    bluetooth: settings.permBluetoothAllowed !== false,
    fullScreenIntent: true,
    batteryOptimization: true,
  };

  if (isNative) {
    const nativeStatus = await callNativeBridge.getPermissionsStatus();
    const os = {
      notifications: Boolean(nativeStatus?.notifications),
      recordAudio: Boolean(nativeStatus?.recordAudio),
      camera: Boolean(nativeStatus?.camera),
      location: Boolean(nativeStatus?.location),
      media: Boolean(nativeStatus?.media),
      bluetooth: nativeStatus?.bluetooth !== false,
      fullScreenIntent: Boolean(nativeStatus?.fullScreenIntent),
      batteryOptimization: Boolean(nativeStatus?.batteryOptimization),
    };
    const nativeStates = nativeStatus?.states || {};
    const state = {};
    for (const item of PERMISSION_CATALOG) {
      if (item.specialOsOnly) {
        state[item.id] = os[item.id] ? 'granted' : 'prompt';
      } else if (!app[item.id]) {
        state[item.id] = 'disabled_in_app';
      } else if (os[item.id]) {
        state[item.id] = 'granted';
      } else {
        const rawNative = nativeStates[item.id];
        state[item.id] =
          rawNative === 'prompt' || rawNative === 'rationale' || rawNative === 'denied'
            ? rawNative
            : 'prompt';
      }
    }
    return {
      native: true,
      apiLevel: Number(nativeStatus?.apiLevel || 0),
      os,
      app,
      state,
      effective: {
        notifications: os.notifications && app.notifications,
        recordAudio: os.recordAudio && app.recordAudio,
        camera: os.camera && app.camera,
        location: os.location && app.location,
        media: os.media && app.media,
        bluetooth: os.bluetooth && app.bluetooth,
        fullScreenIntent: os.fullScreenIntent,
        batteryOptimization: os.batteryOptimization,
      },
    };
  }

  const cachedWeb = readWebPermCache();
  const notifState = getNotificationPermission(); // 'granted' | 'denied' | 'default' | 'unsupported'
  const [micQ, camQ, geoQ] = await Promise.all([
    queryBrowserPermission('microphone'),
    queryBrowserPermission('camera'),
    queryBrowserPermission('geolocation'),
  ]);

  const toOsBool = (qState, fallbackKey) => {
    if (qState === 'granted') return true;
    if (qState === 'denied') return false;
    return cachedWeb[fallbackKey] === 'granted';
  };
  const toRawState = (qState, fallbackKey) => {
    if (qState === 'granted' || qState === 'denied' || qState === 'prompt') return qState;
    return cachedWeb[fallbackKey] || 'prompt';
  };

  const os = {
    notifications: notifState === 'granted',
    recordAudio: toOsBool(micQ, 'recordAudio'),
    camera: toOsBool(camQ, 'camera'),
    location: toOsBool(geoQ, 'location'),
    media: true,
    bluetooth: true,
    fullScreenIntent: true,
    batteryOptimization: true,
  };

  const state = {
    notifications: !app.notifications
      ? 'disabled_in_app'
      : notifState === 'default'
        ? 'prompt'
        : notifState,
    recordAudio: !app.recordAudio ? 'disabled_in_app' : toRawState(micQ, 'recordAudio'),
    camera: !app.camera ? 'disabled_in_app' : toRawState(camQ, 'camera'),
    location: !app.location ? 'disabled_in_app' : toRawState(geoQ, 'location'),
    media: app.media ? 'granted' : 'disabled_in_app',
    bluetooth: app.bluetooth ? 'granted' : 'disabled_in_app',
    fullScreenIntent: 'granted',
    batteryOptimization: 'granted',
  };

  return {
    native: false,
    apiLevel: 0,
    os,
    app,
    state,
    effective: {
      notifications: os.notifications && app.notifications,
      recordAudio: os.recordAudio && app.recordAudio,
      camera: os.camera && app.camera,
      location: os.location && app.location,
      media: true,
      bluetooth: true,
      fullScreenIntent: true,
      batteryOptimization: true,
    },
  };
}

export async function shouldShowStartupPermissionsModal(settingsInput = null) {
  if (hasCompletedStartupPermissions()) return false;
  const snap = await fetchLivePermissionsSnapshot(settingsInput);
  if (snap.native) {
    return !(
      snap.os.notifications &&
      snap.os.recordAudio &&
      snap.os.camera &&
      snap.os.location
    );
  }
  return (
    snap.state.notifications === 'prompt' ||
    snap.state.recordAudio === 'prompt' ||
    snap.state.camera === 'prompt' ||
    snap.state.location === 'prompt'
  );
}

export async function syncPushNotificationsWithServer(enabled) {
  if (isNativePlatform()) {
    try {
      const reg = await callNativeBridge.registerDevice();
      if (reg?.fcmToken) {
        await registerDevicePushToken({
          platform: callNativeBridge.getPlatform(),
          pushToken: reg.fcmToken,
          pushTokenType: callNativeBridge.getPlatform() === 'ios' ? 'apns_voip' : 'fcm',
          notificationsEnabled: Boolean(enabled),
        });
      }
    } catch {
      // Ignore sync errors offline
    }
    return;
  }

  if (enabled) {
    await syncDevicePushSubscription().catch(() => {});
  }
}

async function requestWebMediaPermission(constraints, cacheKey) {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return 'unsupported';
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore
      }
    });
    writeWebPermCache({ [cacheKey]: 'granted' });
    return 'granted';
  } catch (err) {
    const denied =
      err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
    const next = denied ? 'denied' : 'prompt';
    writeWebPermCache({ [cacheKey]: next });
    return next;
  }
}

function requestWebLocationPermission() {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve('unsupported');
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (status) => {
      if (settled) return;
      settled = true;
      writeWebPermCache({ location: status });
      resolve(status);
    };
    try {
      navigator.geolocation.getCurrentPosition(
        () => finish('granted'),
        (err) => {
          if (err?.code === 1) finish('denied');
          else finish('prompt');
        },
        { enableHighAccuracy: false, timeout: 4500, maximumAge: 60000 }
      );
    } catch {
      finish('prompt');
    }
  });
}

export async function requestAllRuntimePermissions(onUpdateSettings = null) {
  markStartupPermissionsHandled();

  if (callNativeBridge.isSupported()) {
    // Trigger Android's native in-app Notification popup cleanly first on its own
    await callNativeBridge.requestNotificationPermission().catch(() => {});
    const otherPerms = ['recordAudio', 'camera', 'location', 'bluetooth', 'media'];
    await callNativeBridge.requestAppPermissions(otherPerms);
    const snap = await fetchLivePermissionsSnapshot();
    const patch = {
      permMicAllowed: true,
      permCameraAllowed: true,
      permLocationAllowed: true,
      permMediaAllowed: true,
      permBluetoothAllowed: true,
      ...(snap.os.notifications ? { notificationsEnabled: true } : {}),
    };
    if (onUpdateSettings) {
      await onUpdateSettings(patch).catch(() => {});
    }
    await syncPushNotificationsWithServer(Boolean(snap.os.notifications));
    return fetchLivePermissionsSnapshot();
  }

  // Browser / PWA: trigger real OS/browser prompts cleanly
  const notifPerm = await requestNotificationPermissionAndRegister({ sendWelcome: false });
  await requestWebMediaPermission({ audio: true, video: false }, 'recordAudio');
  await requestWebMediaPermission({ audio: false, video: true }, 'camera');
  await requestWebLocationPermission();

  if (onUpdateSettings) {
    await onUpdateSettings({
      permMicAllowed: true,
      permCameraAllowed: true,
      permLocationAllowed: true,
      ...(notifPerm === 'granted' ? { notificationsEnabled: true } : {}),
    }).catch(() => {});
  }
  return fetchLivePermissionsSnapshot();
}

export async function openSystemSettingsForPermission(permId) {
  if (!callNativeBridge.isSupported()) return false;
  if (permId === 'fullScreenIntent') {
    const res = await callNativeBridge.openFullScreenIntentSettings();
    if (!res?.ok) await callNativeBridge.openAppSettings();
    return true;
  }
  if (permId === 'batteryOptimization') {
    await callNativeBridge.requestBatteryOptimizationExemption();
    return true;
  }
  if (permId === 'notifications') {
    const res = await callNativeBridge.openNotificationSettings();
    if (!res?.ok) await callNativeBridge.openAppSettings();
    return true;
  }
  await callNativeBridge.openAppSettings();
  return true;
}

export async function togglePermissionFromSettings({
  permId,
  enable,
  currentSettings,
  onUpdateSettings,
}) {
  const item = PERMISSION_CATALOG.find((p) => p.id === permId);
  if (!item) return { ok: false };

  const isNative = callNativeBridge.isSupported();

  // Special Android OS-managed toggles (Full-Screen Calls & Battery Optimization)
  if (item.specialOsOnly) {
    await openSystemSettingsForPermission(permId);
    const snapshot = await fetchLivePermissionsSnapshot(currentSettings);
    return {
      ok: true,
      openedSystemSettings: true,
      snapshot,
      message: isNative
        ? `Manage "${item.title}" directly in Android System Settings.`
        : 'Managed automatically on web.',
    };
  }

  // Turn OFF genuinely inside app + backend push registry (plus offer Android Settings shortcut)
  if (!enable) {
    const patch = item.settingsKey ? { [item.settingsKey]: false } : {};
    const nextSettings = { ...(currentSettings || getStoredSettings()), ...patch };
    if (onUpdateSettings && Object.keys(patch).length > 0) {
      await onUpdateSettings(patch);
    }
    if (permId === 'notifications') {
      await syncPushNotificationsWithServer(false);
    }
    const snapshot = await fetchLivePermissionsSnapshot(nextSettings);
    return {
      ok: true,
      enabled: false,
      snapshot,
      message:
        permId === 'notifications'
          ? 'Push & in-app notifications disabled.'
          : `${item.title} disabled in Handover. Tap System Settings to also revoke OS access.`,
    };
  }

  // Turn ON: enable app flag + prompt real OS / browser permission if missing
  const patch = item.settingsKey ? { [item.settingsKey]: true } : {};
  let nextSettings = { ...(currentSettings || getStoredSettings()), ...patch };
  if (onUpdateSettings && Object.keys(patch).length > 0) {
    await onUpdateSettings(patch);
  }

  if (isNative) {
    if (permId === 'notifications') {
      const notifRes = await callNativeBridge.requestNotificationPermission();
      const granted = Boolean(notifRes?.notifications);
      await syncPushNotificationsWithServer(granted);
      const snap = await fetchLivePermissionsSnapshot(nextSettings);
      if (!granted && notifRes?.osSuppressedDialog) {
        return {
          ok: false,
          enabled: false,
          permanentlyDenied: true,
          snapshot: snap,
          message: 'Android blocked the popup after prior denials — tap System Settings below to turn Notifications on.',
        };
      }
      return {
        ok: true,
        enabled: granted,
        snapshot: snap,
        message: granted ? 'Notifications allowed.' : 'Tap Allow in the system dialog to receive live alerts.',
      };
    }

    const before = await callNativeBridge.getPermissionsStatus();
    if (!before?.[permId]) {
      const reqRes = await callNativeBridge.requestAppPermissions([permId]);
      const after = reqRes?.ok ? reqRes : await callNativeBridge.getPermissionsStatus();
      if (!after?.[permId]) {
        const snapAfter = await fetchLivePermissionsSnapshot(nextSettings);
        const stillDenied = snapAfter?.state?.[permId] === 'denied';
        return {
          ok: false,
          enabled: false,
          permanentlyDenied: stillDenied,
          snapshot: snapAfter,
          message: stillDenied
            ? `Android blocked ${item.title} — tap System Settings below to allow it.`
            : `Tap Allow on the ${item.title} prompt to enable.`,
        };
      }
    }
    const snap = await fetchLivePermissionsSnapshot(nextSettings);
    return {
      ok: true,
      enabled: Boolean(snap.effective[permId]),
      snapshot: snap,
      message: snap.effective[permId]
        ? `${item.title} enabled.`
        : `Allow ${item.title} when prompted.`,
    };
  }

  // Web / PWA real request
  if (permId === 'notifications') {
    const perm = await requestNotificationPermissionAndRegister({ sendWelcome: false });
    const snap = await fetchLivePermissionsSnapshot(nextSettings);
    if (perm === 'denied') {
      return {
        ok: false,
        snapshot: snap,
        message: 'Notifications blocked in browser settings. Enable them in site permissions.',
      };
    }
    return {
      ok: true,
      enabled: perm === 'granted',
      snapshot: snap,
      message: perm === 'granted' ? 'Notifications enabled.' : 'Allow notifications in browser prompt.',
    };
  }

  if (permId === 'recordAudio') {
    const res = await requestWebMediaPermission({ audio: true, video: false }, 'recordAudio');
    const snap = await fetchLivePermissionsSnapshot(nextSettings);
    return {
      ok: res === 'granted',
      enabled: res === 'granted',
      snapshot: snap,
      message:
        res === 'granted'
          ? 'Microphone access allowed.'
          : 'Allow microphone in your browser site permissions.',
    };
  }

  if (permId === 'camera') {
    const res = await requestWebMediaPermission({ audio: false, video: true }, 'camera');
    const snap = await fetchLivePermissionsSnapshot(nextSettings);
    return {
      ok: res === 'granted',
      enabled: res === 'granted',
      snapshot: snap,
      message:
        res === 'granted'
          ? 'Camera access allowed.'
          : 'Allow camera in your browser site permissions.',
    };
  }

  if (permId === 'location') {
    const res = await requestWebLocationPermission();
    const snap = await fetchLivePermissionsSnapshot(nextSettings);
    return {
      ok: res === 'granted',
      enabled: res === 'granted',
      snapshot: snap,
      message:
        res === 'granted'
          ? 'Location access allowed.'
          : 'Allow location in your browser site permissions.',
    };
  }

  const snap = await fetchLivePermissionsSnapshot(nextSettings);
  return { ok: true, enabled: true, snapshot: snap, message: `${item.title} enabled.` };
}
