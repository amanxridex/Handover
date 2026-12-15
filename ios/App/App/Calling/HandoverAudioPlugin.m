#import <UIKit/UIKit.h>
#import <Capacitor/Capacitor.h>

// Registers HandoverAudioPlugin with Capacitor 7
CAP_PLUGIN(HandoverAudioPlugin, "HandoverAudio",
    CAP_PLUGIN_METHOD(syncAuthContext, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(startAudioSession, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(updateAudioSession, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(endAudioSession, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(setMicMuted, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(setPlaybackMuted, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(setAudioRoute, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(getSessionState, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(consumePendingAction, CAPPluginReturnPromise);
)
