package com.handover.app.calling;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.telecom.DisconnectCause;

import com.handover.app.MainActivity;

/**
 * Handles native Accept, Decline, and End Call actions tapped directly from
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
        String callerName = intent.getStringExtra(EXTRA_CALLER_NAME);
        if (callId == null) callId = "";

        if (ACTION_ACCEPT.equals(action)) {
            NativeCallStateStore.savePendingAction(context, "accept", callId);
            NativeCallStateStore.postCallActionAsync(context, callId, "accept");
            HandoverCallService.startActive(context, callId, callerName);
            HandoverCallPlugin.notifyCallAccepted(callId);

            Intent closeIncoming = new Intent(IncomingCallActivity.ACTION_CLOSE_INCOMING);
            closeIncoming.setPackage(context.getPackageName());
            closeIncoming.putExtra(IncomingCallActivity.EXTRA_CALL_ID, callId);
            context.sendBroadcast(closeIncoming);

            Intent launch = new Intent(context, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            launch.putExtra(EXTRA_CALL_ID, callId);
            context.startActivity(launch);
        } else if (ACTION_DECLINE.equals(action)) {
            NativeCallStateStore.savePendingAction(context, "decline", callId);
            NativeCallStateStore.postCallActionAsync(context, callId, "decline");
            NativeCallStateStore.clearActiveCall(context, callId);
            HandoverConnectionService.disconnectCall(callId, DisconnectCause.REJECTED);
            HandoverCallService.stopService(context);
            HandoverCallPlugin.notifyCallDeclined(callId);

            Intent closeIncoming = new Intent(IncomingCallActivity.ACTION_CLOSE_INCOMING);
            closeIncoming.setPackage(context.getPackageName());
            closeIncoming.putExtra(IncomingCallActivity.EXTRA_CALL_ID, callId);
            context.sendBroadcast(closeIncoming);
        } else if (ACTION_END.equals(action)) {
            NativeCallStateStore.savePendingAction(context, "end", callId);
            NativeCallStateStore.postCallActionAsync(context, callId, "end");
            NativeCallStateStore.clearActiveCall(context, callId);
            HandoverConnectionService.disconnectCall(callId, DisconnectCause.LOCAL);
            HandoverCallService.stopService(context);
            HandoverCallPlugin.notifyCallEnded(callId, "notification_end");
        }
    }
}
