#if os(iOS)
import AVFoundation
import SwiftUI
import UIKit
#if canImport(PoseTrackerNetCore)
import PoseTrackerNetCore
#endif

/// Camera preview with the skeleton drawn on top. Give it to `PoseTrackerNet.start(in:)`.
/// The whole picture is visible (no cropping), so the overlay is a plain scale of the keypoints.
/// With the front camera the preview is shown as a mirror and the overlay is flipped the same way;
/// the keypoints the SDK gives you are those of the true (non-mirrored) picture.
public final class PoseTrackerNetPreviewView: UIView {
  /// Draw the skeleton over the camera (default true).
  public var showsSkeleton = true {
    didSet { overlay.isHidden = !showsSkeleton }
  }

  let previewLayer = AVCaptureVideoPreviewLayer()
  let overlay = SkeletonOverlay()

  public override init(frame: CGRect) {
    super.init(frame: frame)
    setUp()
  }

  public required init?(coder: NSCoder) {
    super.init(coder: coder)
    setUp()
  }

  private func setUp() {
    backgroundColor = .black
    clipsToBounds = true
    previewLayer.videoGravity = .resizeAspect
    layer.addSublayer(previewLayer)
    overlay.backgroundColor = .clear
    overlay.isOpaque = false
    overlay.isUserInteractionEnabled = false
    addSubview(overlay)
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    previewLayer.frame = bounds
    overlay.frame = bounds
  }
}

/// The same for SwiftUI: `PoseTrackerNetView(tracker)` shows the camera and the skeleton while
/// `tracker` runs. Call `tracker.start()` yourself (it throws the typed errors).
public struct PoseTrackerNetView: UIViewRepresentable {
  private let tracker: PoseTrackerNet
  private let showsSkeleton: Bool

  public init(_ tracker: PoseTrackerNet, showsSkeleton: Bool = true) {
    self.tracker = tracker
    self.showsSkeleton = showsSkeleton
  }

  public func makeUIView(context: Context) -> PoseTrackerNetPreviewView {
    let view = PoseTrackerNetPreviewView()
    tracker.attach(view)
    return view
  }

  public func updateUIView(_ view: PoseTrackerNetPreviewView, context: Context) {
    view.showsSkeleton = showsSkeleton
  }
}

/// Draws the last keypoints. The camera thread only copies them in and asks for a redraw.
final class SkeletonOverlay: UIView {
  private let lock = NSLock()
  private var keypoints: [Keypoint] = []
  private var sourceWidth = 0.0
  private var sourceHeight = 0.0
  private var mirror = false

  private static let fill = UIColor(red: 1 / 255, green: 10 / 255, blue: 115 / 255, alpha: 1)      // #010A73
  private static let stroke = UIColor(red: 1, green: 195 / 255, blue: 0, alpha: 1)                  // #FFC300

  func show(_ keypoints: [Keypoint], width: Double, height: Double, mirror: Bool) {
    lock.lock()
    self.keypoints = keypoints
    sourceWidth = width
    sourceHeight = height
    self.mirror = mirror
    lock.unlock()
    DispatchQueue.main.async { self.setNeedsDisplay() }
  }

  func clear() { show([], width: 0, height: 0, mirror: false) }

  override func draw(_ rect: CGRect) {
    lock.lock()
    let points = keypoints, w = sourceWidth, h = sourceHeight, mirror = self.mirror
    lock.unlock()
    guard !points.isEmpty, w > 0, h > 0, let context = UIGraphicsGetCurrentContext() else { return }
    // Same fit-centre placement as the preview.
    let scale = min(bounds.width / w, bounds.height / h)
    let left = (bounds.width - w * scale) / 2, top = (bounds.height - h * scale) / 2
    func place(_ p: Keypoint) -> CGPoint {
      CGPoint(x: left + (mirror ? w - p.x : p.x) * scale, y: top + p.y * scale)
    }
    context.setLineWidth(3)
    context.setStrokeColor(Self.fill.cgColor)
    for edge in PoseTrackerNetSpec.skeletonEdges where points[edge[0]].score > 0 && points[edge[1]].score > 0 {
      context.move(to: place(points[edge[0]]))
      context.addLine(to: place(points[edge[1]]))
    }
    context.strokePath()
    context.setFillColor(Self.fill.cgColor)
    context.setStrokeColor(Self.stroke.cgColor)
    context.setLineWidth(2)
    let radius: CGFloat = 4
    for p in points where p.score > 0 {
      let c = place(p)
      let circle = CGRect(x: c.x - radius, y: c.y - radius, width: 2 * radius, height: 2 * radius)
      context.fillEllipse(in: circle)
      context.strokeEllipse(in: circle)
    }
  }
}
#endif
