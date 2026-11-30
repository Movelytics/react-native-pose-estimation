import Foundation
import React

/// `NativeModules.PoseTrackerNetNative`. Its presence in the app binary is what the JavaScript
/// side tests to choose the native backend. The camera and the model live in the view
/// (`PoseTrackerNetCameraView`); this module sends its events to JavaScript.
@objc(PoseTrackerNetNative)
final class PoseTrackerNetNativeModule: RCTEventEmitter {
  static let poseEvent = "PoseTrackerNetPose"
  static let setupEvent = "PoseTrackerNetSetup"
  static let statsEvent = "PoseTrackerNetStats"
  static let errorEvent = "PoseTrackerNetError"
  private static let allEvents = [poseEvent, setupEvent, statsEvent, errorEvent]

  private static weak var shared: PoseTrackerNetNativeModule?
  private var observing = false

  override init() {
    super.init()
    Self.shared = self
  }

  @objc override static func requiresMainQueueSetup() -> Bool { false }

  override func supportedEvents() -> [String]! { Self.allEvents }

  override func startObserving() { observing = true }
  override func stopObserving() { observing = false }

  override func constantsToExport() -> [AnyHashable: Any]! {
    [
      "platform": "ios",
      // The order of the keypoints in every pose event: checked against the SDK's own list in JavaScript.
      "keypointNames": PoseTrackerNetSpec.keypointNames,
      "licenseNotice": PoseTrackerNetSpec.licenseNotice,
      "attribution": PoseTrackerNetSpec.attribution,
      "events": Self.allEvents,
    ]
  }

  /// Forgets the set-up remembered on this phone: the next start measures the phone again.
  @objc func forgetSetup() {
    PoseTrackerNet.forgetRememberedSetup()
  }

  /// Called by the view, on the main thread.
  static func emit(_ name: String, _ body: [String: Any]) {
    guard let module = shared, module.observing else { return }
    module.sendEvent(withName: name, body: body)
  }
}
