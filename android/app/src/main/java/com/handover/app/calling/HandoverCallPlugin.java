package com.handover.app.calling;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.telecom.DisconnectCause;
import android.text.TextUtils;
import android.util.Log;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Capacitor Native Bridge unifying Android Telecom, CallStyle notifications,
 * AudioManager routing, FCM push token lifecycle, and deep-links with the Handover JS Call Engine.
 */
@CapacitorPlugin(
        name = "HandoverCall",
        permissions = {
                @Permission(strings = {Manifest.permission.RECORD_AUDIO}, alias = "recordAudio"),
                @Permission(strings = {Manifest.permission.POST_NOTIFICATIONS}, alias = "notifications"),
                @Permission(strings = {Manifest.permission.CAMERA}, alias = "camera"),
                @Permission(strings = {
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                }, alias = "location"),
                @Permission(strings = {Manifest.permission.BLUETOOTH_CONNECT}, alias = "bluetooth"),
                @Permission(strings = {
                        Manifest.permission.READ_MEDIA_IMAGES,
                        Manifest.permission.READ_MEDIA_VIDEO
                }, alias = "media33"),
                @Permission(strings = {Manifest.permission.READ_EXTERNAL_STORAGE}, alias = "mediaLegacy")
        }
)
public class HandoverCallPlugin extends Plugin {
    private static volatile HandoverCallPlugin instance;

    @Override
    public void load() {
        super.load();
        instance = this;
        HandoverConnectionService.registerPhoneAccount(getContext());
        CallNotificationManager.ensureChannels(getContext());
        if (getActivity() != null && getActivity().getIntent() != null) {
            String initialUrl = getActivity().getIntent().getStringExtra("handoverTargetUrl");
            if (!TextUtils.isEmpty(initialUrl)) {
                NativeCallStateStore.savePendingDeepLink(getContext(), initialUrl);
            }
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null) return;
        String targetUrl = intent.getStringExtra("handoverTargetUrl");
        if (!TextUtils.isEmpty(targetUrl)) {
            JSObject data = new JSObject();
            data.put("url", targetUrl);
            notifyListeners("onDeepLink", data);
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (hasListeners("onPermissionsChanged")) {
            notifyListeners("onPermissionsChanged", buildPermissionsSnapshot());
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }

    public static void notifyIncomingCall(String callId, String callerId, String callerName) {
        HandoverCallPlugin plugin = instance;
        if (plugin == null) return;
        JSObject data = new JSObject();
        data.put("callId", callId);
        data.put("callerId", callerId);
        data.put("callerName", callerName);
        plugin.notifyListeners("onIncomingCall", data);
    }

    public static boolean notifyCallAccepted(String callId) {
        HandoverCallPlugin plugin = instance;
        if (plugin == null || !plugin.hasListeners("onCallAccepted")) return false;
        JSObject data = new JSObject();
        data.put("callId", callId);
        plugin.notifyListeners("onCallAccepted", data);
        return true;
    }

    public static boolean notifyCallDeclined(String callId) {
        HandoverCallPlugin plugin = instance;
        if (plugin == null || !plugin.hasListeners("onCallDeclined")) return false;
        JSObject data = new JSObject();
        data.put("callId", callId);
        plugin.notifyListeners("onCallDeclined", data);
        return true;
    }

    public static boolean notifyCallEnded(String callId, String reason) {
        HandoverCallPlugin plugin = instance;
        if (plugin == null || !plugin.hasListeners("onCallEnded")) return false;
        JSObject data = new JSObject();
        data.put("callId", callId);
        data.put("reason", reason);
        plugin.notifyListeners("onCallEnded", data);
        return true;
    }

    public static void notifyAudioRouteChanged(String route) {
        HandoverCallPlugin plugin = instance;
        if (plugin == null) return;
        JSObject data = new JSObject();
        data.put("route", route);
        plugin.notifyListeners("onAudioRouteChanged", data);
    }

    public static void notifyCallInterrupted(String reason) {
        HandoverCallPlugin plugin = instance;
        if (plugin == null) return;
        JSObject data = new JSObject();
        data.put("reason", reason);
        plugin.notifyListeners("onCallInterrupted", data);
    }

    public static void notifyPushToken(String platform, String tokenType, String token) {
        HandoverCallPlugin plugin = instance;
        if (plugin == null) return;
        JSObject data = new JSObject();
        data.put("platform", platform);
        data.put("tokenType", tokenType);
        data.put("token", token);
        plugin.notifyListeners("onPushToken", data);
    }

    @PluginMethod
    public void initializeCalling(PluginCall call) {
        HandoverConnectionService.registerPhoneAccount(getContext());
        CallNotificationManager.ensureChannels(getContext());

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("platform", "android");
        String cachedFcm = NativeCallStateStore.getFcmToken(getContext());
        if (!TextUtils.isEmpty(cachedFcm)) {
            ret.put("fcmToken", cachedFcm);
        }

        try {
            if (!FirebaseApp.getApps(getContext()).isEmpty()) {
                FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                    if (task.isSuccessful() && !TextUtils.isEmpty(task.getResult())) {
                        String tok = task.getResult();
                        NativeCallStateStore.saveFcmToken(getContext(), tok);
                        ret.put("fcmToken", tok);
                        notifyPushToken("android", "fcm", tok);
                    }
                    call.resolve(ret);
                });
                return;
            }
        } catch (Throwable ignored) {}

        call.resolve(ret);
    }

    @PluginMethod
    public void syncAuthContext(PluginCall call) {
        NativeCallStateStore.saveAuthContext(
                getContext(),
                call.getString("apiBaseUrl", ""),
                call.getString("sessionToken", ""),
                call.getString("userId", ""),
                call.getString("installationId", "")
        );
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void registerDevice(PluginCall call) {
        String cachedFcm = NativeCallStateStore.getFcmToken(getContext());
        if (!TextUtils.isEmpty(cachedFcm)) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("fcmToken", cachedFcm);
            call.resolve(ret);
            return;
        }
        try {
            if (!FirebaseApp.getApps(getContext()).isEmpty()) {
                FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    String tok = (task.isSuccessful() && !TextUtils.isEmpty(task.getResult())) ? task.getResult() : "";
                    if (!TextUtils.isEmpty(tok)) {
                        NativeCallStateStore.saveFcmToken(getContext(), tok);
                        notifyPushToken("android", "fcm", tok);
                    }
                    ret.put("fcmToken", tok);
                    call.resolve(ret);
                });
                return;
            }
        } catch (Throwable e) {
            Log.w("HandoverCall", "registerDevice getToken failed: " + e.getMessage());
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("fcmToken", "");
        call.resolve(ret);
    }

    @PluginMethod
    public void startOutgoingCall(PluginCall call) {
        String callId = call.getString("callId", "");
        String peerName = call.getString("peerName", "Handover Member");
        if (NativeCallStateStore.markCallSeenIfNew(callId)) {
            try {
                JSONObject obj = new JSONObject();
                obj.put("callId", callId);
                obj.put("peerName", peerName);
                obj.put("direction", "outgoing");
                obj.put("state", "INITIATED");
                obj.put("expiresAt", call.getString("expiresAt", ""));
                NativeCallStateStore.saveActiveCall(getContext(), obj);
            } catch (Exception ignored) {}
            HandoverConnectionService.placeOutgoingCall(getContext(), callId, peerName);
            HandoverCallService.startOutgoing(getContext(), callId, peerName);
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void reportIncomingCall(PluginCall call) {
        String callId = call.getString("callId", "");
        String callerName = call.getString("callerName", "Handover Member");
        if (!TextUtils.isEmpty(callId) && NativeCallStateStore.markCallSeenIfNew(callId)) {
            try {
                JSONObject obj = new JSONObject();
                obj.put("callId", callId);
                obj.put("callerName", callerName);
                obj.put("direction", "incoming");
                obj.put("state", "RINGING");
                obj.put("expiresAt", call.getString("expiresAt", ""));
                NativeCallStateStore.saveActiveCall(getContext(), obj);
            } catch (Exception ignored) {}
            HandoverConnectionService.addIncomingCall(getContext(), callId, callerName);
            HandoverCallService.startIncoming(getContext(), callId, callerName);
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void acceptCall(PluginCall call) {
        String callId = call.getString("callId", "");
        String passedName = call.getString("peerName", "");
        JSONObject active = NativeCallStateStore.getActiveCall(getContext());
        String storedName = active != null
                ? active.optString("callerName", active.optString("peerName", "Handover Voice Call"))
                : "Handover Voice Call";
        String peerName = !TextUtils.isEmpty(passedName) ? passedName : storedName;
        HandoverCallService.startActive(getContext(), callId, peerName);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void declineCall(PluginCall call) {
        String callId = call.getString("callId", "");
        boolean owned = NativeCallStateStore.matches(getContext(), callId);
        NativeCallStateStore.clearActiveCall(getContext(), callId);
        HandoverConnectionService.disconnectCall(callId, DisconnectCause.REJECTED);
        if (owned) HandoverCallService.stopService(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelCall(PluginCall call) {
        String callId = call.getString("callId", "");
        boolean owned = NativeCallStateStore.matches(getContext(), callId);
        NativeCallStateStore.clearActiveCall(getContext(), callId);
        HandoverConnectionService.disconnectCall(callId, DisconnectCause.CANCELED);
        if (owned) HandoverCallService.stopService(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void endCall(PluginCall call) {
        String callId = call.getString("callId", "");
        boolean owned = NativeCallStateStore.matches(getContext(), callId);
        NativeCallStateStore.clearActiveCall(getContext(), callId);
        HandoverConnectionService.disconnectCall(callId, DisconnectCause.LOCAL);
        if (owned) HandoverCallService.stopService(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void setMuted(PluginCall call) {
        boolean muted = call.getBoolean("muted", false);
        HandoverCallService.setMuted(muted);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void setAudioRoute(PluginCall call) {
        String route = call.getString("route", "earpiece");
        HandoverCallService.setRoute(getContext(), route);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("route", route);
        call.resolve(ret);
    }

    @PluginMethod
    public void getActiveCall(PluginCall call) {
        JSONObject active = NativeCallStateStore.getActiveCall(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        if (active != null) {
            try {
                ret.put("activeCall", JSObject.fromJSONObject(active));
            } catch (Exception e) {
                ret.put("activeCall", JSObject.NULL);
            }
        } else {
            ret.put("activeCall", JSObject.NULL);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void getPendingCallAction(PluginCall call) {
        JSONObject pending = NativeCallStateStore.consumePendingAction(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        if (pending != null) {
            ret.put("action", pending.optString("action", ""));
            ret.put("callId", pending.optString("callId", ""));
        } else {
            ret.put("action", JSObject.NULL);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void getPendingDeepLink(PluginCall call) {
        String url = NativeCallStateStore.consumePendingDeepLink(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("url", TextUtils.isEmpty(url) ? JSObject.NULL : url);
        call.resolve(ret);
    }

    private JSObject buildPermissionsSnapshot() {
        JSObject ret = new JSObject();
        Context ctx = getContext();
        ret.put("ok", true);
        ret.put("apiLevel", Build.VERSION.SDK_INT);
        boolean micGranted = ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        boolean notifGranted = CallNotificationManager.hasNotificationPermission(ctx);
        boolean cameraGranted = ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        boolean locationGranted =
                ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean bluetoothGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
                ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
        boolean mediaGranted;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            mediaGranted =
                    ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED ||
                    ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED;
        } else {
            mediaGranted = ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
        }
        boolean batteryOptIgnored = isIgnoringBatteryOptimizations(ctx);

        ret.put("recordAudio", micGranted);
        ret.put("notifications", notifGranted);
        ret.put("camera", cameraGranted);
        ret.put("location", locationGranted);
        ret.put("bluetooth", bluetoothGranted);
        ret.put("media", mediaGranted);
        ret.put("fullScreenIntent", CallNotificationManager.canUseFullScreenIntent(ctx));
        ret.put("batteryOptimization", batteryOptIgnored);
        return ret;
    }

    private boolean isIgnoringBatteryOptimizations(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            return pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
        } catch (Throwable t) {
            return false;
        }
    }

    private List<String> resolveMissingAliases(List<String> requestedKeys) {
        List<String> aliases = new ArrayList<>();
        boolean askAll = requestedKeys == null || requestedKeys.isEmpty();

        if ((askAll || requestedKeys.contains("notifications")) &&
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                getPermissionState("notifications") != PermissionState.GRANTED) {
            aliases.add("notifications");
        }
        if ((askAll || requestedKeys.contains("recordAudio")) &&
                getPermissionState("recordAudio") != PermissionState.GRANTED) {
            aliases.add("recordAudio");
        }
        if ((askAll || requestedKeys.contains("camera")) &&
                getPermissionState("camera") != PermissionState.GRANTED) {
            aliases.add("camera");
        }
        if (askAll || requestedKeys.contains("location")) {
            boolean hasAnyLoc =
                    ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                    ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            if (!hasAnyLoc) {
                aliases.add("location");
            }
        }
        if ((askAll || requestedKeys.contains("bluetooth")) &&
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                getPermissionState("bluetooth") != PermissionState.GRANTED) {
            aliases.add("bluetooth");
        }
        if (askAll || requestedKeys.contains("media")) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                boolean hasMedia33 =
                        ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED ||
                        ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED;
                if (!hasMedia33) {
                    aliases.add("media33");
                }
            } else if (getPermissionState("mediaLegacy") != PermissionState.GRANTED) {
                aliases.add("mediaLegacy");
            }
        }
        return aliases;
    }

    @PluginMethod
    public void getPermissionsStatus(PluginCall call) {
        call.resolve(buildPermissionsSnapshot());
    }

    @PluginMethod
    public void requestCallPermissions(PluginCall call) {
        List<String> subset = new ArrayList<>();
        subset.add("recordAudio");
        subset.add("notifications");
        subset.add("bluetooth");
        List<String> aliases = resolveMissingAliases(subset);
        if (aliases.isEmpty()) {
            call.resolve(buildPermissionsSnapshot());
            return;
        }
        requestPermissionForAliases(aliases.toArray(new String[0]), call, "handlePermissionsCallback");
    }

    @PluginMethod
    public void requestAppPermissions(PluginCall call) {
        List<String> requestedKeys = new ArrayList<>();
        JSArray arr = call.getArray("permissions");
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                String k = arr.optString(i, "").trim();
                if (!k.isEmpty()) requestedKeys.add(k);
            }
        }
        List<String> aliases = resolveMissingAliases(requestedKeys);
        if (aliases.isEmpty()) {
            call.resolve(buildPermissionsSnapshot());
            return;
        }
        requestPermissionForAliases(aliases.toArray(new String[0]), call, "handlePermissionsCallback");
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            Intent intent = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            ret.put("ok", true);
        } catch (Throwable e) {
            ret.put("ok", false);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            } else {
                intent = new Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + getContext().getPackageName())
                );
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            ret.put("ok", true);
        } catch (Throwable e) {
            ret.put("ok", false);
        }
        call.resolve(ret);
    }

    @SuppressLint("BatteryLife")
    @PluginMethod
    public void requestBatteryOptimizationExemption(PluginCall call) {
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || isIgnoringBatteryOptimizations(getContext())) {
            ret.put("ok", true);
            ret.put("alreadyIgnored", true);
            call.resolve(ret);
            return;
        }
        try {
            Intent intent = new Intent(
                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            ret.put("ok", true);
            call.resolve(ret);
            return;
        } catch (Throwable ignored) {}
        try {
            Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(fallback);
            ret.put("ok", true);
        } catch (Throwable e) {
            ret.put("ok", false);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void getAppVersionInfo(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ok", true);
        try {
            PackageInfo pkg = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pkg.getLongVersionCode() : pkg.versionCode;
            ret.put("versionCode", code);
            ret.put("versionName", pkg.versionName != null ? pkg.versionName : "1.0.0");
            ret.put("packageName", pkg.packageName);
        } catch (Throwable e) {
            ret.put("versionCode", 0);
            ret.put("versionName", "1.0.0");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String url = call.getString("url", "");
        JSObject ret = new JSObject();
        if (TextUtils.isEmpty(url)) {
            ret.put("ok", false);
            call.resolve(ret);
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            ret.put("ok", true);
        } catch (Throwable e) {
            ret.put("ok", false);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openFullScreenIntentSettings(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                Intent intent = new Intent(
                        Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                        Uri.parse("package:" + getContext().getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                ret.put("ok", true);
                call.resolve(ret);
                return;
            }
        } catch (Throwable ignored) {}
        ret.put("ok", false);
        call.resolve(ret);
    }

    @PermissionCallback
    private void handlePermissionsCallback(PluginCall call) {
        JSObject snapshot = buildPermissionsSnapshot();
        if (hasListeners("onPermissionsChanged")) {
            notifyListeners("onPermissionsChanged", snapshot);
        }
        call.resolve(snapshot);
    }
}
