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
            String targetId = intent != null ? intent.getStringExtra(EXTRA_CALL_ID) : null;
            if (targetId == null || targetId.isEmpty() || targetId.equals(callId)) {
                finish();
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

        callId = getIntent() != null ? getIntent().getStringExtra(EXTRA_CALL_ID) : "";
        if (callId == null) callId = "";
        if (!NativeCallStateStore.isRinging(this, callId)) {
            finish();
            return;
        }
        if (CallActionReceiver.ACTION_ACCEPT.equals(getIntent().getAction())) {
            handleAccept();
            return;
        }
        String passedName = getIntent() != null ? getIntent().getStringExtra(EXTRA_CALLER_NAME) : "";
        if (passedName != null && !passedName.trim().isEmpty()) callerName = passedName.trim();

        TextView nameView = findViewById(R.id.call_caller_name);
        TextView badgeView = findViewById(R.id.call_avatar_badge);
        Button declineBtn = findViewById(R.id.btn_decline_call);
        Button acceptBtn = findViewById(R.id.btn_accept_call);

        nameView.postDelayed(() -> {
            if (!isDestroyed() && !isFinishing()) finish();
        }, NativeCallStateStore.remainingRingMs(this));
        nameView.setText(callerName);
        String initial = callerName.isEmpty() ? "H" : callerName.substring(0, 1).toUpperCase();
        badgeView.setText(initial);

        declineBtn.setOnClickListener(v -> handleDecline());
        acceptBtn.setOnClickListener(v -> handleAccept());

        ContextCompat.registerReceiver(
                this,
                closeReceiver,
                new IntentFilter(ACTION_CLOSE_INCOMING),
                ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String id = intent.getStringExtra(EXTRA_CALL_ID);
        if (!NativeCallStateStore.isRinging(this, id)) return;
        setIntent(intent);
        if (!callId.equals(id)) recreate();
        else if (CallActionReceiver.ACTION_ACCEPT.equals(intent.getAction())) handleAccept();
    }

    private void handleAccept() {
        if (!NativeCallStateStore.isRinging(this, callId)) { finish(); return; }
        NativeCallStateStore.postCallActionAsync(this, callId, "accept");
        HandoverCallService.startActive(this, callId, callerName);
        HandoverConnectionService.markActive(callId);
        boolean delivered = HandoverCallPlugin.notifyCallAccepted(callId);
        if (!delivered) {
            NativeCallStateStore.savePendingAction(this, "accept", callId);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
                if (km != null && km.isKeyguardLocked()) {
                    km.requestDismissKeyguard(this, null);
                }
            } catch (Throwable ignored) {}
        }

        try {
            Intent launch = new Intent(this, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            launch.putExtra(EXTRA_CALL_ID, callId);
            startActivity(launch);
        } catch (Throwable ignored) {}
        finish();
    }

    private void handleDecline() {
        if (!NativeCallStateStore.isRinging(this, callId)) { finish(); return; }
        NativeCallStateStore.postCallActionAsync(this, callId, "decline");
        NativeCallStateStore.clearActiveCall(this, callId);
        HandoverConnectionService.disconnectCall(callId, android.telecom.DisconnectCause.REJECTED);
        HandoverCallService.stopService(this);
        boolean delivered = HandoverCallPlugin.notifyCallDeclined(callId);
        if (!delivered) {
            NativeCallStateStore.savePendingAction(this, "decline", callId);
        }
        finish();
    }

    @Override
    protected void onDestroy() {
        try {
            unregisterReceiver(closeReceiver);
        } catch (Throwable ignored) {}
        super.onDestroy();
    }
}
