import Foundation

/// The keypoints that say where the person is (no face detail, no feet).
private let body: [Int] = [
  "nose", "left_shoulder", "right_shoulder", "left_elbow", "right_elbow", "left_wrist", "right_wrist",
  "left_hip", "right_hip", "left_knee", "right_knee", "left_ankle", "right_ankle",
].map { PoseTrackerNetSpec.modelKeypoints.firstIndex(of: $0)! }

/// Follows one person from frame to frame: the square to give the model for the next frame, from
/// the pose of this one. While the person is found the model sees a square around them (they fill
/// the input, which places small joints better and leaves other people out); when they are lost it
/// sees the whole picture again.
///
/// The rules are written for 30 pictures per second (`smooth`, `maxStep` per picture, `lostAfter`
/// in pictures); with the time of each picture they are applied by elapsed time, so a slower
/// phone follows the person as fast in seconds.
public final class Tracker {
  public struct Settings {
    public var threshold = PoseTrackerNetSpec.trackingScore
    public var margin = 1.8
    public var acquire = 6
    public var keep = 4
    public var lostAfter = 5.0
    public var maxStep = 1.2
    public var smooth = 0.4
    public var minSide = 0.15
    public init() {}
  }

  private let s: Settings
  private var lock: Square?
  private var misses = 0
  private var missedMs = 0.0
  private var last = 0.0

  public init(_ settings: Settings = Settings()) { s = settings }

  public var locked: Bool { lock != nil }

  /// The square to give the model for the next frame.
  public func square(width: Double, height: Double) -> Square {
    lock ?? Square.wholeImage(width: width, height: height)
  }

  public func reset() {
    lock = nil
    misses = 0
    missedMs = 0
    last = 0
  }

  /// `pose`: the frame just decoded, in the model's order, in pixels of the upright picture.
  public func update(_ pose: [Keypoint], width: Double, height: Double, nowMs: Double? = nil) {
    let steps = elapsedSteps(nowMs, last)
    if let nowMs { last = nowMs }
    var n = 0
    var x0 = Double.infinity, y0 = Double.infinity, x1 = -Double.infinity, y1 = -Double.infinity
    for k in body {
      let p = pose[k]
      if p.score <= s.threshold { continue }
      n += 1
      x0 = min(x0, p.x); y0 = min(y0, p.y); x1 = max(x1, p.x); y1 = max(y1, p.y)
    }
    if n < (lock != nil ? s.keep : s.acquire) {
      if lock != nil {
        misses += 1
        missedMs += steps * frameMs
        // lost after `lostAfter` pictures' worth of time, and never on a single picture
        if misses >= 2 && missedMs >= (s.lostAfter - 0.5) * frameMs {
          lock = nil
          misses = 0
          missedMs = 0
        }
      }
      return
    }
    misses = 0
    missedMs = 0
    let full = max(width, height)
    var side = min(max(s.margin * max(x1 - x0, y1 - y0), s.minSide * full), full)
    let cx = min(max((x0 + x1) / 2, 0), width), cy = min(max((y0 + y1) / 2, 0), height)
    guard var locked = lock else {
      lock = Square(x: cx - side / 2, y: cy - side / 2, side: side)
      return
    }
    let step = pow(s.maxStep, steps), follow = 1 - pow(1 - s.smooth, steps)
    side = min(max(side, locked.side / step), locked.side * step)
    let ox = locked.x + locked.side / 2, oy = locked.y + locked.side / 2
    locked.side += follow * (side - locked.side)
    locked.x = ox + follow * (cx - ox) - locked.side / 2
    locked.y = oy + follow * (cy - oy) - locked.side / 2
    lock = locked
  }
}
