package com.handover.app.calling;

import static org.junit.Assert.*;
import android.content.Context;
import android.content.Intent;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.util.UUID;

@RunWith(AndroidJUnit4.class)
public class CallLifecycleTest {
    @Test
    public void staleActionsDoNotReplaceOrEndANewerCall() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String id = UUID.randomUUID().toString();
        String old = UUID.randomUUID().toString();
        assertNull(NativeCallStateStore.getActiveCall(context));
        try {
            NativeCallStateStore.saveActiveCall(context, new JSONObject()
                    .put("state", "RINGING").put("callId", id));
            assertTrue(NativeCallStateStore.isRinging(context, id));
            new CallActionReceiver().onReceive(context, new Intent(CallActionReceiver.ACTION_END)
                    .putExtra(CallActionReceiver.EXTRA_CALL_ID, old));
            assertFalse(NativeCallStateStore.markActive(context, old));
            assertTrue(NativeCallStateStore.isRinging(context, id));
            assertNotNull(CallNotificationManager.buildIncomingCallNotification(context, id, "Test", true));
            assertTrue(NativeCallStateStore.markActive(context, id));
            assertFalse(NativeCallStateStore.isRinging(context, id));
            new CallActionReceiver().onReceive(context, new Intent(CallActionReceiver.ACTION_DECLINE)
                    .putExtra(CallActionReceiver.EXTRA_CALL_ID, id));
            assertTrue(NativeCallStateStore.matches(context, id));
        } finally {
            NativeCallStateStore.clearActiveCall(context, id);
        }
    }
}
