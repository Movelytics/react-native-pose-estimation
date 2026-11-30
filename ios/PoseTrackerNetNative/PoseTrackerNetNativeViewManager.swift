import React
import UIKit

/// `PoseTrackerNetNativeView`: the camera preview of the PoseTrackerNet core with the skeleton
/// drawn over it. Props (see PoseTrackerNetNativeBridge.m):
/// - `config` `{ instanceId, apiKey, apiBase, variant: 'auto'|'lite'|'ultra', facing: 'front'|'back' }`:
///   a change restarts the core (the model is fetched again, as a WebView reload does);
/// - `drawSkeleton` (default true) and `skeleton` (lines, points, colours);
/// - `paused`: stops the core (camera and model released); it starts again when false.
@objc(PoseTrackerNetNativeViewManager)
final class PoseTrackerNetNativeViewManager: RCTViewManager {
  @objc override static func requiresMainQueueSetup() -> Bool { true }

  override func view() -> UIView! { PoseTrackerNetCameraView() }
}
