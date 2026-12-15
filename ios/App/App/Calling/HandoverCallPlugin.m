#import <UIKit/UIKit.h>
#import <Capacitor/Capacitor.h>

// Registers HandoverCallPlugin with Capacitor 7
CAP_PLUGIN(HandoverCallPlugin, "HandoverCall",
    CAP_PLUGIN_METHOD(initializeCalling, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(syncAuthContext, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(registerDevice, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(startOutgoingCall, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(reportIncomingCall, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(acceptCall, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(declineCall, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(cancelCall, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(endCall, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(setMuted, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(setAudioRoute, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(getActiveCall, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(getPendingCallAction, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(getPermissionsStatus, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(requestCallPermissions, CAPPluginReturnPromise);
)
