/**
 * Registers the PoseTrackerNet native backend with React Native:
 * the module `PoseTrackerNetNative` and the view `PoseTrackerNetNativeView`
 * (Swift classes of this folder). The model code itself is the vendored
 * PoseTrackerNet iOS core, under generated/posetrackernet (never edited by hand).
 */

#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import <React/RCTViewManager.h>

@interface RCT_EXTERN_MODULE(PoseTrackerNetNative, RCTEventEmitter)
RCT_EXTERN_METHOD(forgetSetup)
@end

// The view's JavaScript name is the manager's name without "Manager".
@interface RCT_EXTERN_MODULE(PoseTrackerNetNativeViewManager, RCTViewManager)
RCT_EXPORT_VIEW_PROPERTY(config, NSDictionary)
RCT_EXPORT_VIEW_PROPERTY(drawSkeleton, BOOL)
RCT_EXPORT_VIEW_PROPERTY(skeleton, NSDictionary)
RCT_EXPORT_VIEW_PROPERTY(paused, BOOL)
@end
