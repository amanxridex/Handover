package com.handover.app.calling;

import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

import com.handover.app.MainActivity;
import com.handover.app.R;

/**
 * Full-screen & lock-screen incoming VoIP call Activity displayed over lock screen
 * when permitted by the user's Android OS settings.
 */
public class IncomingCallActivity extends AppCompatActivity {
    public static final String EXTRA_CALL_ID = "callId";
    public static final String EXTRA_CALLER_NAME = "callerName";
    public static final String ACTION_CLOSE_INCOMING = "com.handover.app.ACTION_CLOSE_INCOMING_CALL";

    private String callId = "";
    private String callerName = "Handover Member";

    private final BroadcastReceiver closeReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String targetId = intent.getStringExtra(EXTRA_CALL_ID);
            if (targetId == null || targetId.isEmpty() || targetId.equals(callId)) {
                finishAndRemoveTaskCompat();
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                    WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                            | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                            | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            );
        }

        setContentView(R.layout.activity_incoming_call);

        callId = getIntent().getStringExtra(EXTRA_CALL_ID);
        if (callId == null) callId = "";
        String passedName = getIntent().getStringExtra(EXTRA_CALLER_NAME);
        if (passedName != null && !passedName.isEmpty()) callerName = passedName;

        TextView nameView = findViewById(R.id.call_caller_name);
        TextView badgeView = findViewById(R.id.call_avatar_badge);
        Button declineBtn = findViewById(R.id.btn_decline_call);
        Button acceptBtn = findViewById(R.id.btn_accept_call);

        nameView.setText(callerName);
        badgeView.setText(callerName.substring(0, 1).toUpperCase());

        declineBtn.setOnClickListener(v -> handleDecline());
        acceptBtn.setOnClickListener(v -> handleAccept());

        ContextCompat.registerReceiver(
                this,
                closeReceiver,
                new IntentFilter(ACTION_CLOSE_INCOMING),
                ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    private void handleAccept() {
        NativeCallStateStore.savePendingAction(this, "accept", callId);
        NativeCallStateStore.postCallActionAsync(this, callId, "accept");
        HandoverCallService.startActive(this, callId, callerName);
        HandoverCallPlugin.notifyCallAccepted(callId);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            if (km != null && km.isKeyguardLocked()) {
                km.requestDismissKeyguard(this, null);
            }
        }

        Intent launch = new Intent(this, MainActivity.class);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        launch.putExtra(EXTRA_CALL_ID, callId);
        startActivity(launch);
        finishAndRemoveTaskCompat();
    }

    private void handleDecline() {
        NativeCallStateStore.savePendingAction(this, "decline", callId);
        NativeCallStateStore.postCallActionAsync(this, callId, "decline");
        NativeCallStateStore.clearActiveCall(this, callId);
        HandoverConnectionService.disconnectCall(callId, android.telecom.DisconnectCause.REJECTED);
        HandoverCallService.stopService(this);
        HandoverCallPlugin.notifyCallDeclined(callId);
        finishAndRemoveTaskCompat();
    }

    private void finishAndRemoveTaskCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            finishAndRemoveTask();
        } else {
            finish();
        }
    }

    @Override
    protected void onDestroy() {
        try {
            unregisterReceiver(closeReceiver);
        } catch (Exception ignored) {}
        super.onDestroy();
    }
}
