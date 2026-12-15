package com.handover.app;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;
import com.handover.app.audio.HandoverAudioPlugin;
import com.handover.app.calling.HandoverCallPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HandoverCallPlugin.class);
        registerPlugin(HandoverAudioPlugin.class);
        super.onCreate(savedInstanceState);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge() == null || getBridge().getWebView() == null) {
                    moveTaskToBack(true);
                    return;
                }
                getBridge().getWebView().evaluateJavascript(
                    "(function(){ if (typeof window.__handoverHandleNativeBack === 'function') { return window.__handoverHandleNativeBack(); } return 'unhandled'; })()",
                    value -> {
                        if ("\"exit\"".equals(value)) {
                            moveTaskToBack(true);
                        } else if (!"\"handled\"".equals(value)) {
                            if (getBridge().getWebView().canGoBack()) {
                                getBridge().getWebView().goBack();
                            } else {
                                moveTaskToBack(true);
                            }
                        }
                    }
                );
            }
        });
    }
}
