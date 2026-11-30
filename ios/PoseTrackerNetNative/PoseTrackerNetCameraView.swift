import AVFoundation
import React
import UIKit

/// The `config` prop. A change of any field restarts the core.
private struct CoreConfig: Equatable {
  let instanceId: Int
  let apiKey: String
  let apiBase: String
  let variant: String
  let facing: String

  init?(_ map: NSDictionary?) {
    guard let map else { return nil }
    instanceId = (map["instanceId"] as? NSNumber)?.intValue ?? 0
    apiKey = (map["apiKey"] as? String) ?? ""
    apiBase = (map["apiBase"] as? String) ?? ""
    variant = ((map["variant"] as? String) ?? "auto").lowercased()
    facing = ((map["facing"] as? String) ?? "front").lowercased()
  }

  var front: Bool { facing != "back" }

  var core: PoseTrackerNet.Config {
    PoseTrackerNet.Config(
      apiKey: apiKey,
      apiBase: URL(string: apiBase) ?? ModelDelivery.defaultAPIBase,
      variant: variant == "lite" ? .lite : (variant == "ultra" || variant == "full" ? .ultra : .auto),
      camera: front ? .front : .back)
  }
}

/// Hosts the PoseTrackerNet core: its camera preview, the skeleton over it, and the forwarding
/// of its events to JavaScript.
///
/// The core's preview view shows the whole picture (aspect fit). The WebView page crops it to
/// fill the view (`object-fit: cover`), so this view gives the core's preview the frame of the
/// picture scaled to cover, and clips it. The core's own overlay is turned off: the skeleton is
/// drawn here, from the SDK's skeleton definition.
final class PoseTrackerNetCameraView: UIView, PoseTrackerNetDelegate {
  @objc var config: NSDictionary?
  @objc var drawSkeleton: Bool = true
  @objc var skeleton: NSDictionary?
  @objc var paused: Bool = false

  private let preview = PoseTrackerNetPreviewView()
  private let overlay = PoseTrackerNetSkeletonOverlay()
  private var tracker: PoseTrackerNet?
  private var running: CoreConfig?
  /// Size of the upright camera picture; the core's default until the first pose says it.
  private var picture = CGSize(width: 480, height: 640)

  // the current second
  private var windowStart = 0.0
  private var times: [Double] = []

  override init(frame: CGRect) {
    super.init(frame: frame)
    setUp()
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    setUp()
  }

  private func setUp() {
    backgroundColor = .black
    clipsToBounds = true
    preview.showsSkeleton = false
    addSubview(preview)
    overlay.backgroundColor = .clear
    overlay.isOpaque = false
    overlay.isUserInteractionEnabled = false
    addSubview(overlay)
  }

  deinit { tracker?.stop() }

  // ---- props and when the core runs (main thread)

  override func didSetProps(_ changedProps: [String]!) {
    overlay.draws = drawSkeleton
    overlay.spec = PoseTrackerNetSkeletonSpec(skeleton)
    sync()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    sync()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    overlay.frame = bounds
    let scale = max(bounds.width / picture.width, bounds.height / picture.height)
    let size = CGSize(width: picture.width * scale, height: picture.height * scale)
    preview.frame = CGRect(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2, width: size.width, height: size.height)
  }

  private func sync() {
    let wanted = (window != nil && !paused) ? CoreConfig(config) : nil
    if wanted == running && (wanted == nil || tracker != nil) { return }
    stopCore()
    guard let wanted else { return }
    running = wanted
    let next = PoseTrackerNet(config: wanted.core)
    next.delegate = self
    tracker = next
    windowStart = 0
    times.removeAll()
    Task { @MainActor [weak self] in
      do {
        try await next.start(in: self?.preview)
      } catch {
        guard let self, self.tracker === next else { return }
        self.fail((error as? PoseTrackerNetError) ?? .engine(error.localizedDescription))
      }
    }
  }

  private func stopCore() {
    tracker?.delegate = nil
    tracker?.stop()
    tracker = nil
    running = nil
    overlay.clear()
  }

  private func event() -> [String: Any] { ["id": running?.instanceId ?? 0] }

  // ---- the core's events (main thread)

  func poseTrackerNet(_ tracker: PoseTrackerNet, didOutput pose: Pose) {
    guard tracker === self.tracker, let running else { return }
    if pose.imageWidth > 0, pose.imageHeight > 0,
       picture.width != pose.imageWidth || picture.height != pose.imageHeight {
      picture = CGSize(width: pose.imageWidth, height: pose.imageHeight)
      setNeedsLayout()
    }
    overlay.show(pose, mirrored: running.front)
    var k: [Double] = []
    k.reserveCapacity(pose.keypoints.count * 3)
    for p in pose.keypoints {
      k.append(p.x)
      k.append(p.y)
      k.append(p.score)
    }
    var body = event()
    body["k"] = k                                   // x, y, score of the 39 keypoints, in picture pixels
    body["w"] = pose.imageWidth
    body["h"] = pose.imageHeight
    body["mirrored"] = running.front
    body["inferenceMs"] = pose.inferenceMs
    body["timestampMs"] = Date().timeIntervalSince1970 * 1000
    body["viewWidth"] = Double(bounds.width)        // the preview is cropped to fill this size
    body["viewHeight"] = Double(bounds.height)
    PoseTrackerNetNativeModule.emit(PoseTrackerNetNativeModule.poseEvent, body)
    second(pose)
  }

  /// Once a second: the real rate and the model's median time (the core does not report them on iOS).
  private func second(_ pose: Pose) {
    let now = CACurrentMediaTime()
    if windowStart == 0 {
      windowStart = now
      times.removeAll()
      return
    }
    times.append(pose.inferenceMs)
    let elapsed = now - windowStart
    if elapsed < 1 { return }
    let got = times
    windowStart = now
    times.removeAll()
    if elapsed > 2 { return } // the app was paused: this second says nothing
    guard let info = tracker?.modelInfo else { return }
    var body = event()
    body["picturesPerSecond"] = Double(got.count) / elapsed
    body["cameraPicturesPerSecond"] = 0             // not counted on iOS
    body["modelMs"] = got.sorted()[got.count / 2]
    body["setup"] = Self.setupMap(info)
    PoseTrackerNetNativeModule.emit(PoseTrackerNetNativeModule.statsEvent, body)
  }

  func poseTrackerNet(_ tracker: PoseTrackerNet, didChange modelInfo: ModelInfo) {
    guard tracker === self.tracker else { return }
    var timings: [String: Double] = [:]
    for (setup, ms) in tracker.measuredTimings where ms.isFinite {
      timings["\(setup.variant.rawValue)/\(setup.inputSize)/\(setup.threads)"] = ms
    }
    var body = event()
    body["setup"] = Self.setupMap(modelInfo)
    body["reason"] = Self.sentence(modelInfo.reason)
    body["timingsMs"] = timings
    body["model"] = [
      "name": modelInfo.name,
      "version": modelInfo.version,
      "variant": modelInfo.variant.rawValue,
      "inputSize": modelInfo.inputSize,
      "threads": modelInfo.threads,
      "licenseNotice": modelInfo.licenseNotice,
      "attribution": modelInfo.attribution,
      "licenseUrl": modelInfo.licenseURL ?? "",
    ] as [String: Any]
    PoseTrackerNetNativeModule.emit(PoseTrackerNetNativeModule.setupEvent, body)
  }

  func poseTrackerNet(_ tracker: PoseTrackerNet, didFailWith error: PoseTrackerNetError) {
    guard tracker === self.tracker else { return }
    fail(error)
  }

  /// The core has stopped. Same kinds as on Android.
  private func fail(_ error: PoseTrackerNetError) {
    var body = event()
    switch error {
    case .missingAPIKey:
      body["kind"] = "ApiKeyMissing"
    case let .apiRefused(status, _):
      body["kind"] = (status == 401 || status == 403) ? "ApiKeyRefused" : "Server"
      body["status"] = status
    case .network:
      body["kind"] = "Network"
    case .invalidModelFile, .decryptionFailed:
      body["kind"] = "ModelFile"
    case .cameraDenied, .cameraUnavailable:
      body["kind"] = "Camera"
    case .engineUnavailable, .engine:
      body["kind"] = "Engine"
    }
    body["message"] = error.errorDescription ?? "PoseTrackerNet error"
    overlay.clear()
    // Keeps `running`: the same config does not start again by itself.
    tracker?.delegate = nil
    tracker?.stop()
    PoseTrackerNetNativeModule.emit(PoseTrackerNetNativeModule.errorEvent, body)
  }

  private static func setupMap(_ info: ModelInfo) -> [String: Any] {
    ["variant": info.variant.rawValue, "inputSize": info.inputSize, "threads": info.threads]
  }

  private static func sentence(_ reason: SetupReason) -> String {
    switch reason {
    case .forced: return "set by the app"
    case .measured: return "measured on this phone: the richest set-up that leaves a margin"
    case .fastestAvailable: return "measured on this phone: nothing leaves the margin, the fastest set-up"
    case .remembered: return "remembered from an earlier start on this phone"
    case .steppedDown: return "pictures were missed for a few seconds: one step down"
    case .steppedUp: return "steady: one step up"
    }
  }
}

/// What to draw, resolved in JavaScript from the SDK's skeleton definition (the model's own
/// skeleton by default, or the app's custom one): index pairs for the lines, the indices of the
/// keypoints that get a circle, colours as ARGB integers, sizes in points.
struct PoseTrackerNetSkeletonSpec {
  var lines: [Int] = PoseTrackerNetSpec.skeletonEdges.flatMap { $0 }
  var points: Set<Int> = Set(0..<PoseTrackerNetSpec.keypointNames.count)
  var lineColor = UIColor(red: 1 / 255, green: 10 / 255, blue: 115 / 255, alpha: 1)   // #010A73
  var lineWidth: CGFloat = 4
  var fillColor = UIColor(red: 1 / 255, green: 10 / 255, blue: 115 / 255, alpha: 1)
  var strokeColor = UIColor(red: 1, green: 195 / 255, blue: 0, alpha: 1)              // #FFC300
  var strokeWidth: CGFloat = 4
  var radius: CGFloat = 8

  init(_ map: NSDictionary?) {
    guard let map else { return }
    let count = PoseTrackerNetSpec.keypointNames.count
    if let given = map["lines"] as? [NSNumber] {
      let pairs = given.map(\.intValue)
      if pairs.allSatisfy({ $0 >= 0 && $0 < count }) { lines = Array(pairs.prefix(pairs.count - pairs.count % 2)) }
    }
    if let given = map["points"] as? [NSNumber] {
      points = Set(given.map(\.intValue).filter { $0 >= 0 && $0 < count })
    }
    func color(_ key: String, _ other: UIColor) -> UIColor {
      guard let value = map[key] as? NSNumber else { return other }
      let argb = UInt32(truncatingIfNeeded: value.int64Value)
      return UIColor(
        red: CGFloat((argb >> 16) & 0xFF) / 255, green: CGFloat((argb >> 8) & 0xFF) / 255,
        blue: CGFloat(argb & 0xFF) / 255, alpha: CGFloat((argb >> 24) & 0xFF) / 255)
    }
    func size(_ key: String, _ other: CGFloat) -> CGFloat {
      guard let value = map[key] as? NSNumber else { return other }
      return CGFloat(value.doubleValue)
    }
    lineColor = color("lineColor", lineColor)
    lineWidth = size("lineWidth", lineWidth)
    fillColor = color("fillColor", fillColor)
    strokeColor = color("strokeColor", strokeColor)
    strokeWidth = size("strokeWidth", strokeWidth)
    radius = size("radius", radius)
  }
}

/// Draws the last pose over the cropped preview, mirrored with the front camera.
final class PoseTrackerNetSkeletonOverlay: UIView {
  var spec = PoseTrackerNetSkeletonSpec(nil) { didSet { setNeedsDisplay() } }
  var draws = true { didSet { setNeedsDisplay() } }
  private var pose: Pose?
  private var mirrored = false

  func show(_ pose: Pose, mirrored: Bool) {
    guard draws else { return }
    self.pose = pose
    self.mirrored = mirrored
    setNeedsDisplay()
  }

  func clear() {
    pose = nil
    setNeedsDisplay()
  }

  override func draw(_ rect: CGRect) {
    guard draws, let pose, pose.imageWidth > 0, pose.imageHeight > 0, let context = UIGraphicsGetCurrentContext() else { return }
    let points = pose.keypoints
    let w = CGFloat(pose.imageWidth), h = CGFloat(pose.imageHeight)
    // Same cover placement as the preview.
    let scale = max(bounds.width / w, bounds.height / h)
    let left = (bounds.width - w * scale) / 2, top = (bounds.height - h * scale) / 2
    func place(_ i: Int) -> CGPoint {
      let x = CGFloat(points[i].x), y = CGFloat(points[i].y)
      return CGPoint(x: left + (mirrored ? w - x : x) * scale, y: top + y * scale)
    }
    func shown(_ i: Int) -> Bool { i < points.count && points[i].score > 0 }

    context.setLineWidth(spec.lineWidth)
    context.setStrokeColor(spec.lineColor.cgColor)
    var i = 0
    while i + 1 < spec.lines.count {
      let a = spec.lines[i], b = spec.lines[i + 1]
      if shown(a) && shown(b) {
        context.move(to: place(a))
        context.addLine(to: place(b))
      }
      i += 2
    }
    context.strokePath()
    context.setFillColor(spec.fillColor.cgColor)
    context.setStrokeColor(spec.strokeColor.cgColor)
    context.setLineWidth(spec.strokeWidth)
    for j in points.indices where spec.points.contains(j) && shown(j) {
      let c = place(j)
      let circle = CGRect(x: c.x - spec.radius, y: c.y - spec.radius, width: 2 * spec.radius, height: 2 * spec.radius)
      context.fillEllipse(in: circle)
      if spec.strokeWidth > 0 { context.strokeEllipse(in: circle) }
    }
  }
}
