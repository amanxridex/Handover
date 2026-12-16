package com.handover.app.calling;

import android.content.ComponentName;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.telecom.CallAudioState;
import android.telecom.Connection;
import android.telecom.ConnectionRequest;
import android.telecom.ConnectionService;
import android.telecom.DisconnectCause;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Self-managed Android Telecom ConnectionService integrating Handover voice calls
 * with system call state, Bluetooth headsets, and cellular call interruptions.
 */
public class HandoverConnectionService extends ConnectionService {
    private static final String ACCOUNT_ID = "handover_voip_account";
    private static final Map<String, HandoverConnection> ACTIVE_CONNECTIONS = new ConcurrentHashMap<>();

    public static PhoneAccountHandle getPhoneAccountHandle(Context context) {
        return new PhoneAccountHandle(
                new ComponentName(context.getApplicationContext(), HandoverConnectionService.class),
                ACCOUNT_ID
        );
    }

    public static void registerPhoneAccount(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            TelecomManager tm = (TelecomManager) context.getSystemService(Context.TELECOM_SERVICE);
            if (tm == null) return;
            PhoneAccountHandle handle = getPhoneAccountHandle(context);
            PhoneAccount account = PhoneAccount.builder(handle, "Handover Voice")
                    .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                    .build();
            tm.registerPhoneAccount(account);
        } catch (Throwable ignored) {}
    }

    public static void addIncomingCall(Context context, String callId, String callerName) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            registerPhoneAccount(context);
            TelecomManager tm = (TelecomManager) context.getSystemService(Context.TELECOM_SERVICE);
            if (tm == null) return;
            Bundle extras = new Bundle();
            extras.putString("callId", callId);
            extras.putString("callerName", callerName);
            extras.putParcelable(TelecomManager.EXTRA_INCOMING_CALL_ADDRESS, Uri.fromParts("sip", callId, null));
            tm.addNewIncomingCall(getPhoneAccountHandle(context), extras);
        } catch (Throwable ignored) {}
    }

    public static void placeOutgoingCall(Context context, String callId, String peerName) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            registerPhoneAccount(context);
            TelecomManager tm = (TelecomManager) context.getSystemService(Context.TELECOM_SERVICE);
            if (tm == null) return;
            Bundle extras = new Bundle();
            Bundle callExtras = new Bundle();
            callExtras.putString("callId", callId);
            callExtras.putString("peerName", peerName);
            extras.putBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS, callExtras);
            extras.putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, getPhoneAccountHandle(context));
            tm.placeCall(Uri.fromParts("sip", callId, null), extras);
        } catch (Throwable ignored) {}
    }

    public static void markActive(String callId) {
        try {
            HandoverConnection conn = callId != null ? ACTIVE_CONNECTIONS.get(callId) : null;
            if (conn != null) conn.setActive();
        } catch (Throwable ignored) {}
    }

    public static void disconnectCall(String callId, int causeCode) {
        try {
            HandoverConnection conn = callId != null ? ACTIVE_CONNECTIONS.remove(callId) : null;
            if (conn != null) {
                conn.setDisconnected(new DisconnectCause(causeCode));
                conn.destroy();
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public Connection onCreateIncomingConnection(PhoneAccountHandle connectionManagerPhoneAccount, ConnectionRequest request) {
        Bundle extras = request != null ? request.getExtras() : null;
        String callId = extras != null ? extras.getString("callId", "") : "";
        String callerName = extras != null ? extras.getString("callerName", "Handover Member") : "Handover Member";

        if (!NativeCallStateStore.matches(this, callId)) {
            return Connection.createFailedConnection(new DisconnectCause(DisconnectCause.CANCELED));
        }
        HandoverConnection conn = new HandoverConnection(getApplicationContext(), callId);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                conn.setConnectionProperties(Connection.PROPERTY_SELF_MANAGED);
            }
            conn.setConnectionCapabilities(Connection.CAPABILITY_MUTE | Connection.CAPABILITY_SUPPORT_HOLD | Connection.CAPABILITY_HOLD);
            conn.setCallerDisplayName(callerName, TelecomManager.PRESENTATION_ALLOWED);
            conn.setRinging();
            if (!callId.isEmpty()) ACTIVE_CONNECTIONS.put(callId, conn);
        } catch (Throwable ignored) {}
        return conn;
    }

    @Override
    public Connection onCreateOutgoingConnection(PhoneAccountHandle connectionManagerPhoneAccount, ConnectionRequest request) {
        Bundle extras = request != null ? request.getExtras() : null;
        String callId = extras != null ? extras.getString("callId", "") : "";
        String peerName = extras != null ? extras.getString("peerName", "Handover Member") : "Handover Member";
        if (callId.isEmpty() && extras != null) {
            Bundle nested = extras.getBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS);
            if (nested != null) {
                callId = nested.getString("callId", "");
                peerName = nested.getString("peerName", peerName);
            }
        }

        if (!NativeCallStateStore.matches(this, callId)) {
            return Connection.createFailedConnection(new DisconnectCause(DisconnectCause.CANCELED));
        }
        HandoverConnection conn = new HandoverConnection(getApplicationContext(), callId);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                conn.setConnectionProperties(Connection.PROPERTY_SELF_MANAGED);
            }
            conn.setConnectionCapabilities(Connection.CAPABILITY_MUTE | Connection.CAPABILITY_SUPPORT_HOLD | Connection.CAPABILITY_HOLD);
            conn.setCallerDisplayName(peerName, TelecomManager.PRESENTATION_ALLOWED);
            conn.setDialing();
            if (!callId.isEmpty()) ACTIVE_CONNECTIONS.put(callId, conn);
        } catch (Throwable ignored) {}
        return conn;
    }

    public static class HandoverConnection extends Connection {
        private final Context appContext;
        private final String callId;

        public HandoverConnection(Context context, String callId) {
            this.appContext = context.getApplicationContext();
            this.callId = callId;
        }

        @Override
        public void onAnswer() {
            if (!NativeCallStateStore.isRinging(appContext, callId)) return;
            try {
                setActive();
            } catch (Throwable ignored) {}
            NativeCallStateStore.postCallActionAsync(appContext, callId, "accept");
            HandoverCallService.startActive(appContext, callId, "Handover Voice Call");
            boolean delivered = HandoverCallPlugin.notifyCallAccepted(callId);
            if (!delivered) {
                NativeCallStateStore.savePendingAction(appContext, "accept", callId);
            }
        }

        @Override
        public void onReject() {
            try {
                setDisconnected(new DisconnectCause(DisconnectCause.REJECTED));
                destroy();
            } catch (Throwable ignored) {}
            ACTIVE_CONNECTIONS.remove(callId);
            NativeCallStateStore.postCallActionAsync(appContext, callId, "decline");
            if (NativeCallStateStore.matches(appContext, callId)) {
                NativeCallStateStore.clearActiveCall(appContext, callId);
                HandoverCallService.stopService(appContext);
            }
            boolean delivered = HandoverCallPlugin.notifyCallDeclined(callId);
            if (!delivered) {
                NativeCallStateStore.savePendingAction(appContext, "decline", callId);
            }
        }

        @Override
        public void onDisconnect() {
            try {
                setDisconnected(new DisconnectCause(DisconnectCause.LOCAL));
                destroy();
            } catch (Throwable ignored) {}
            ACTIVE_CONNECTIONS.remove(callId);
            NativeCallStateStore.postCallActionAsync(appContext, callId, "end");
            if (NativeCallStateStore.matches(appContext, callId)) {
                NativeCallStateStore.clearActiveCall(appContext, callId);
                HandoverCallService.stopService(appContext);
            }
            HandoverCallPlugin.notifyCallEnded(callId, "telecom_disconnect");
        }

        @Override
        public void onAbort() {
            // Only detach the Telecom wrapper so OEM Telecom aborts never tear down an active WebRTC call
            try {
                setDisconnected(new DisconnectCause(DisconnectCause.CANCELED));
                destroy();
            } catch (Throwable ignored) {}
            ACTIVE_CONNECTIONS.remove(callId);
        }

        @Override
        public void onHold() {
            try {
                setOnHold();
            } catch (Throwable ignored) {}
            HandoverCallPlugin.notifyCallInterrupted("cellular_or_system_hold");
        }

        @Override
        public void onUnhold() {
            try {
                setActive();
            } catch (Throwable ignored) {}
        }

        @Override
        public void onCallAudioStateChanged(CallAudioState state) {
            if (state == null) return;
            String route = "earpiece";
            if ((state.getRoute() & CallAudioState.ROUTE_SPEAKER) != 0) route = "speaker";
            else if ((state.getRoute() & CallAudioState.ROUTE_BLUETOOTH) != 0) route = "bluetooth";
            HandoverCallPlugin.notifyAudioRouteChanged(route);
        }
    }
}
