package com.handover.app.calling;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.telecom.DisconnectCause;

/**
 * Handles native Decline and End Call actions tapped directly from
 * Android CallStyle notifications or lock-screen notification drawers.
 */
public class CallActionReceiver extends BroadcastReceiver {
    public static final String ACTION_ACCEPT = "com.handover.app.CALL_ACTION_ACCEPT";
    public static final String ACTION_DECLINE = "com.handover.app.CALL_ACTION_DECLINE";
    public static final String ACTION_END = "com.handover.app.CALL_ACTION_END";
    public static final String EXTRA_CALL_ID = "callId";
    public static final String EXTRA_CALLER_NAME = "callerName";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        String callId = intent.getStringExtra(EXTRA_CALL_ID);
        if (!NativeCallStateStore.matches(context, callId)) return;
        if (ACTION_DECLINE.equals(action)) {
            if (!NativeCallStateStore.isRinging(context, callId)) return;
            NativeCallStateStore.postCallActionAsync(context, callId, "decline");
            NativeCallStateStore.clearActiveCall(context, callId);
            HandoverConnectionService.disconnectCall(callId, DisconnectCause.REJECTED);
            HandoverCallService.stopService(context);
            boolean delivered = HandoverCallPlugin.notifyCallDeclined(callId);
            if (!delivered) {
                NativeCallStateStore.savePendingAction(context, "decline", callId);
            }

            try {
                Intent closeIncoming = new Intent(IncomingCallActivity.ACTION_CLOSE_INCOMING);
                closeIncoming.setPackage(context.getPackageName());
                closeIncoming.putExtra(IncomingCallActivity.EXTRA_CALL_ID, callId);
                context.sendBroadcast(closeIncoming);
            } catch (Throwable ignored) {}
        } else if (ACTION_END.equals(action)) {
            NativeCallStateStore.postCallActionAsync(context, callId, "end");
            NativeCallStateStore.clearActiveCall(context, callId);
            HandoverConnectionService.disconnectCall(callId, DisconnectCause.LOCAL);
            HandoverCallService.stopService(context);
            boolean delivered = HandoverCallPlugin.notifyCallEnded(callId, "notification_end");
            if (!delivered) {
                NativeCallStateStore.savePendingAction(context, "end", callId);
            }
        }
    }
}
