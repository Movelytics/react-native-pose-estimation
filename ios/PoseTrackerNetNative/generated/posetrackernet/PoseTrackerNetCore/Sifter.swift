import Foundation

/// Sorts out keypoints that cannot be right, before they are smoothed and shown:
///  - outside: a keypoint that falls outside the picture (in the black band that pads it to the
///    model's square) is dropped;
///  - twins: with one arm or leg in the picture the model tends to give the left and the right
///    joint at the same place; when left and right of an elbow, wrist, knee, ankle, heel or toe are
///    closer than 4 % of the square's side, one is dropped (kept: the one whose carrying joint is
///    there, else the one already shown, else the higher score). Not applied to a person seen from
///    the side, where left and right do fall on each other;
///  - head: a hip, knee, ankle, heel or toe inside the circle of the face keypoints is dropped;
///  - chain: a limb keypoint is dropped when the joint that carries it is not there on its side;
///  - time: a keypoint is shown once it has passed these tests and the score `threshold` on 3
///    frames in a row, and never under that score (`keep` is 0); when it fails it is held for 3
///    more frames at its last place, so a gap of a frame or two does not blink;
///  - arm taken for a leg: with a hand raised and the legs out of the picture, the model may read the
///    arm as a leg (ankle and heel on the wrist, toes on the fingers). An ankle goes when it sits on
///    a wrist (within `arm` x the square) with a lower score than the wrist, higher in the picture
///    than the hips (when a hip is there), and its knee is not there (score under 0.5) or sits on
///    that arm's elbow (within `elbow` x the square, and goes too). A heel or a toe goes when it is
///    further from its ankle than twice the shin or `foot` x the square, whichever is larger;
///  - jump: a shown keypoint that leaves its place alone by more than a quarter of the person's
///    size in one frame is held where it was for up to 5 frames, then believed if it stays there.
///
/// The frame counts are those of 30 pictures per second. With the time of each picture they are
/// applied as durations (3 frames = 0.1 s, at least 2 pictures) and the jump limit grows with the
/// time between two pictures. Port of `createSifter` of the reference module, line for line.
public final class Sifter {
  public struct Settings {
    public var threshold = PoseTrackerNetSpec.minScore
    public var support = 0.35
    public var frames = 3.0
    /// Once shown, a keypoint stays down to `threshold - keep` (0.5): no blinking around the score.
    public var keep = 0.2
    public var linger = 3.0
    public var twin = 0.04
    public var profile = 0.1
    public var head = 1.6
    public var jump = 0.25
    public var hold = 5.0
    public var arm = 0.1
    public var elbow = 0.15
    public var foot = 0.25
    public init() {}
  }

  private let s: Settings
  private let n = PoseTrackerNetSpec.modelKeypoints.count
  private let face: [Int]
  private let lower: [Int]
  private let chains: [(k: Int, backers: [Int])]
  private let backersOf: [Int: [Int]]
  private let twins: [(l: Int, r: Int)]
  private let ls: Int, rs: Int
  private let hips: [Int]
  private let legs: [(ankle: Int, knee: Int, feet: [Int])]
  private let arms: [(wrist: Int, elbow: Int)]

  // what is shown
  private var px: [Double], py: [Double], ps: [Double]
  private var vx: [Double], vy: [Double], nx: [Double], ny: [Double]
  // in pictures of 1/30 s (fractions allowed), so that the rules hold at any picture rate
  private var streak: [Double], held: [Double], stable: [Double], gone: [Double]
  private var count: [Int]
  private var last = 0.0

  public init(_ settings: Settings = Settings()) {
    s = settings
    let names = PoseTrackerNetSpec.modelKeypoints
    let idx = { (name: String) in names.firstIndex(of: name) }
    face = ["nose", "left_eye", "right_eye", "left_ear", "right_ear"].compactMap(idx)
    let lowerParts = ["hip", "knee", "ankle", "heel", "toe_inner", "toe_outer"]
    lower = names.indices.filter { k in lowerParts.contains { names[k] == "left_" + $0 || names[k] == "right_" + $0 } }
    let needs: [(String, [String])] = [
      ("elbow", ["shoulder"]), ("wrist", ["elbow"]), ("knee", ["hip", "ankle"]), ("ankle", ["knee"]),
      ("heel", ["ankle"]), ("toe_inner", ["ankle"]), ("toe_outer", ["ankle"]),
    ]
    var chains: [(k: Int, backers: [Int])] = []
    for (part, backers) in needs {
      for side in ["left_", "right_"] {
        let b = backers.compactMap { idx(side + $0) }
        if let k = idx(side + part), !b.isEmpty { chains.append((k, b)) }
      }
    }
    self.chains = chains
    backersOf = Dictionary(uniqueKeysWithValues: chains.map { ($0.k, $0.backers) })
    twins = ["elbow", "wrist", "knee", "ankle", "heel", "toe_inner", "toe_outer"].compactMap { part in
      guard let l = idx("left_" + part), let r = idx("right_" + part) else { return nil }
      return (l, r)
    }
    hips = ["left_", "right_"].compactMap { idx($0 + "hip") }
    legs = ["left_", "right_"].compactMap { side in
      guard let ankle = idx(side + "ankle"), let knee = idx(side + "knee") else { return nil }
      return (ankle, knee, ["heel", "toe_inner", "toe_outer"].compactMap { idx(side + $0) })
    }
    arms = ["left_", "right_"].compactMap { side in
      guard let wrist = idx(side + "wrist"), let elbow = idx(side + "elbow") else { return nil }
      return (wrist, elbow)
    }
    ls = idx("left_shoulder")!
    rs = idx("right_shoulder")!
    let zeros = [Double](repeating: 0, count: n)
    px = zeros; py = zeros; ps = zeros; vx = zeros; vy = zeros; nx = zeros; ny = zeros
    streak = zeros; held = zeros; stable = zeros; gone = zeros
    count = [Int](repeating: 0, count: n)
  }

  private func isShown(_ k: Int) -> Bool {
    Double(count[k]) >= min(s.frames, 2) && streak[k] >= s.frames - 0.5
  }

  /// `pose` in the model's order; `side`: side of the square the model saw; `width`, `height`: the
  /// upright picture. Returns the same list, same order; score 0 = not shown.
  public func update(_ pose: [Keypoint], side: Double = 0, nowMs: Double? = nil, width: Double = 0, height: Double = 0) -> [Keypoint] {
    let steps = elapsedSteps(nowMs, last)
    if let nowMs { last = nowMs }
    let threshold = s.threshold
    func X(_ k: Int) -> Double { pose[k].x }
    func Y(_ k: Int) -> Double { pose[k].y }
    // A keypoint outside the picture (in the black band that pads it to a square) is not there.
    func out(_ k: Int) -> Bool {
      width > 0 && height > 0 && (pose[k].x < 0 || pose[k].y < 0 || pose[k].x >= width || pose[k].y >= height)
    }
    func S(_ k: Int) -> Double { pose[k].score >= s.support && !out(k) ? pose[k].score : 0 }
    var ok = (0..<n).map { S($0) > 0 }

    // the head
    var cx = 0.0, cy = 0.0, seen = 0.0
    for k in face where S(k) >= threshold { cx += X(k); cy += Y(k); seen += 1 }
    if seen >= 2 {
      cx /= seen; cy /= seen
      var radius = 0.0
      for k in face where S(k) >= threshold { radius = max(radius, hypot(X(k) - cx, Y(k) - cy)) }
      radius *= s.head
      for k in lower where ok[k] && hypot(X(k) - cx, Y(k) - cy) < radius { ok[k] = false }
    }

    // twins
    let sideways = ok[ls] && ok[rs] && hypot(X(ls) - X(rs), Y(ls) - Y(rs)) < s.profile * side
    if side > 0 && !sideways {
      for (l, r) in twins {
        if !(ok[l] && ok[r]) || hypot(X(l) - X(r), Y(l) - Y(r)) >= s.twin * side { continue }
        func backed(_ k: Int) -> Bool { backersOf[k].map { $0.contains { ok[$0] } } ?? true }
        let bl = backed(l), br = backed(r), sl = isShown(l), sr = isShown(r)
        let keepLeft = bl != br ? bl : sl != sr ? sl : S(l) >= S(r)
        ok[keepLeft ? r : l] = false
      }
    }

    // an arm taken for a leg, and feet away from their ankle
    if side > 0 {
      func D(_ a: Int, _ b: Int) -> Double { hypot(X(a) - X(b), Y(a) - Y(b)) }
      var hipY = Double.infinity
      for h in hips where ok[h] { hipY = min(hipY, Y(h)) }
      for leg in legs {
        if ok[leg.ankle] && Y(leg.ankle) < hipY {
          for a in arms {
            if !ok[a.wrist] || D(leg.ankle, a.wrist) >= s.arm * side || S(leg.ankle) >= S(a.wrist) { continue }
            let onElbow = ok[leg.knee] && ok[a.elbow] && D(leg.knee, a.elbow) < s.elbow * side
            if S(leg.knee) < 0.5 || onElbow {
              ok[leg.ankle] = false
              if onElbow { ok[leg.knee] = false }
              break
            }
          }
        }
        if !ok[leg.ankle] { continue }                        // its heel and toes go with the chains, below
        let reach = max(ok[leg.knee] ? 2 * D(leg.knee, leg.ankle) : 0, s.foot * side)
        for f in leg.feet where ok[f] && D(f, leg.ankle) > reach { ok[f] = false }
      }
    }
    // the chains
    for (k, backers) in chains where ok[k] && !backers.contains(where: { ok[$0] }) { ok[k] = false }

    // jumps: how the shown keypoints moved as a whole, and how large the person is
    var sx: [Double] = [], sy: [Double] = []
    var left = Double.infinity, top = Double.infinity, right = -Double.infinity, bottom = -Double.infinity
    for k in 0..<n where isShown(k) && ok[k] && S(k) >= threshold {
      sx.append(X(k) - px[k]); sy.append(Y(k) - py[k])
      left = min(left, X(k)); right = max(right, X(k)); top = min(top, Y(k)); bottom = max(bottom, Y(k))
    }
    let limit = sx.count >= 4 ? s.jump * steps * max(right - left, bottom - top) : 0
    let bodyX = limit > 0 ? median(sx) : 0, bodyY = limit > 0 ? median(sy) : 0

    // time, and what is shown
    for k in 0..<n {
      let shown = isShown(k)
      if !(ok[k] && S(k) >= (shown ? threshold - s.keep : threshold)) {
        if shown && gone[k] + steps <= s.linger {
          gone[k] += steps; px[k] += bodyX; py[k] += bodyY
          continue
        }
        streak[k] = 0; count[k] = 0; held[k] = 0; gone[k] = 0; ps[k] = 0
        continue
      }
      gone[k] = 0
      streak[k] += count[k] == 0 ? 1 : steps
      count[k] += 1
      if !isShown(k) { ps[k] = 0; continue }
      let dx = X(k) - px[k], dy = Y(k) - py[k]
      let jumping = shown && limit > 0 && hypot(dx - bodyX, dy - bodyY) > limit && hypot(dx - vx[k], dy - vy[k]) > limit
      if jumping {
        stable[k] = held[k] > 0 && hypot(X(k) - nx[k], Y(k) - ny[k]) < limit / 2 ? stable[k] + steps : 0
        nx[k] = X(k); ny[k] = Y(k)
        held[k] += steps
        if stable[k] < s.hold && held[k] > 2 * s.hold {
          streak[k] = 0; count[k] = 0; held[k] = 0; ps[k] = 0
          continue
        }
        if stable[k] < s.hold { px[k] += bodyX; py[k] += bodyY; continue }
        vx[k] = 0; vy[k] = 0
      } else if shown {
        vx[k] = 0.5 * vx[k] + 0.5 * dx; vy[k] = 0.5 * vy[k] + 0.5 * dy
      } else {
        vx[k] = 0; vy[k] = 0
      }
      held[k] = 0
      px[k] = X(k); py[k] = Y(k); ps[k] = S(k)
    }
    return pose.indices.map { k in
      Keypoint(name: pose[k].name, x: ps[k] > 0 ? px[k] : pose[k].x, y: ps[k] > 0 ? py[k] : pose[k].y, score: ps[k])
    }
  }

  private func median(_ values: [Double]) -> Double {
    let v = values.sorted(), n = v.count
    return n % 2 == 1 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2
  }
}
