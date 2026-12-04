import Foundation

/// Steadies the keypoints from frame to frame without making them late ("one euro" filter): a
/// keypoint at rest is averaged over about the last fifth of a second, so it stops trembling; the
/// faster it moves, the less it is averaged, so it stays on a limb in fast motion. A keypoint that
/// was not there on the previous frame starts again from its measurement.
///
/// Give it the keypoints after the score rule: those with a score of 0 are left alone.
public final class Smoother {
  public struct Settings {
    public var restHz = 0.8
    public var speedGain = 80.0
    public var speedFloor = 0.1
    public var speedHz = 1.0
    public init() {}
  }

  private let s: Settings
  private var x: [Double] = [], y: [Double] = [], vx: [Double] = [], vy: [Double] = []
  private var was: [Bool] = []
  private var last = 0.0

  public init(_ settings: Settings = Settings()) { s = settings }

  public func reset() {
    last = 0
    was = []
  }

  /// Share of the new measurement in the average, for a low-pass filter cutting at `hz`.
  private func share(_ dt: Double, _ hz: Double) -> Double { 1 / (1 + 1 / (2 * Double.pi * hz * dt)) }

  /// Changes `pose` in place. `side`: side of the square the model saw, in the same pixels (the
  /// tremor of a keypoint is proportional to it); `nowMs`: time of the frame.
  public func update(_ pose: inout [Keypoint], side: Double, nowMs: Double) {
    let n = pose.count
    if was.count != n {
      x = [Double](repeating: 0, count: n); y = x; vx = x; vy = x
      was = [Bool](repeating: false, count: n)
    }
    let dt = (nowMs - last) / 1000
    let fresh = last == 0 || dt <= 0 || dt > 0.5   // after a pause the past says nothing
    last = nowMs
    for k in 0..<n {
      let p = pose[k]
      if !(p.score > 0) { was[k] = false; continue }
      if fresh || !was[k] {
        x[k] = p.x; y[k] = p.y; vx[k] = 0; vy[k] = 0; was[k] = true
        continue
      }
      let a = share(dt, s.speedHz)
      vx[k] += a * ((p.x - x[k]) / dt - vx[k])
      vy[k] += a * ((p.y - y[k]) / dt - vy[k])
      let b = share(dt, s.restHz + s.speedGain * max(0, hypot(vx[k], vy[k]) / side - s.speedFloor))
      x[k] += b * (p.x - x[k])
      y[k] += b * (p.y - y[k])
      pose[k].x = x[k]
      pose[k].y = y[k]
    }
  }
}

/// The chain after the model, in the order of the reference module: tracker, filter, PoseTracker's
/// keypoint order, smoothing. One instance per camera session.
///
///   let square = chain.square(width: w, height: h)       // what the model must see
///   ... pre-process `square`, run the model ...
///   let keypoints = chain.keypoints(outputA, outputB, square: square, width: w, height: h, nowMs: t)
public final class PoseChain {
  public let tracker = Tracker()
  private let sifter = Sifter()
  private let smoother = Smoother()

  public init() {}

  public func square(width: Double, height: Double) -> Square { tracker.square(width: width, height: height) }

  /// The model's two outputs -> the 39 keypoints of the SDK (score 0 = not shown).
  public func keypoints(_ a: [Float], _ b: [Float], square: Square, width: Double, height: Double, nowMs: Double) -> [Keypoint] {
    keypoints(pose: Decoder.decode(a, b, square: square), square: square, width: width, height: height, nowMs: nowMs)
  }

  /// The same from a decoded pose (model order, pixels of the upright picture).
  public func keypoints(pose: [Keypoint], square: Square, width: Double, height: Double, nowMs: Double) -> [Keypoint] {
    tracker.update(pose, width: width, height: height, nowMs: nowMs)
    let shown = sifter.update(pose, side: square.side, nowMs: nowMs, width: width, height: height)
    // The filter has already applied the 0.7 rule: the reorder must not apply a second one.
    var keypoints = PoseTrackerNetSpec.toPoseTrackerKeypoints(shown, minScore: 0)
    smoother.update(&keypoints, side: square.side, nowMs: nowMs)
    return keypoints
  }
}
