package com.handover.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;
import com.handover.app.audio.HandoverAudioPlugin;
import com.handover.app.calling.HandoverCallPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HandoverCallPlugin.class);
        registerPlugin(HandoverAudioPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
