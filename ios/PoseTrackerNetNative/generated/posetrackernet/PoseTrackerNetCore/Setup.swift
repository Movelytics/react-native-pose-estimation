import Foundation

/// One way of running the model: which network, the side of the picture given to it, the threads.
public struct Setup: Hashable, Codable, Sendable, CustomStringConvertible {
  public var variant: ModelVariant
  public var inputSize: Int
  public var threads: Int

  public init(variant: ModelVariant, inputSize: Int, threads: Int) {
    self.variant = variant
    self.inputSize = inputSize
    self.threads = threads
  }

  public var description: String { "\(variant.rawValue) \(inputSize) px, \(threads) threads" }
}

/// Why the set-up in use was taken.
public enum SetupReason: String, Codable, Sendable {
  /// Everything was fixed by the developer.
  case forced
  /// Measured on this phone at start: the richest set-up that leaves a margin under the camera's frame time.
  case measured
  /// Measured at start, and nothing left the margin: the fastest set-up was taken.
  case fastestAvailable
  /// The choice of an earlier launch.
  case remembered
  /// Pictures were missed while running: one step down.
  case steppedDown
  /// A long steady spell after a step down: one step back up.
  case steppedUp
}

/// The model's work on a picture, without a camera: what a set-up is measured and run with.
/// The package's iOS target gives one over TensorFlow Lite; tests give a fake.
public protocol InferenceEngine: AnyObject {
  /// The model's two outputs for the last `run`, in the order the file gives them.
  var outputA: [Float] { get }
  var outputB: [Float] { get }
  /// `input`: inputSize x inputSize x 3 floats in -1...1.
  func run(_ input: UnsafeMutableBufferPointer<Float>) throws
}

/// Builds an engine from a decrypted model held in memory.
public typealias InferenceEngineFactory = (_ model: Data, _ setup: Setup) throws -> InferenceEngine

public enum SetupChooser {
  public static let inputSizes = [192, 224]
  public static let threadCounts = [2, 4]

  /// Every set-up allowed, richest first: the ultra network before the light one, the larger
  /// picture before the smaller. An empty list means "whatever exists".
  public static func candidates(variants: [ModelVariant] = [], inputSizes: [Int] = [], threads: [Int] = []) -> [Setup] {
    let variants = variants.isEmpty ? ModelVariant.allCases : variants
    let sizes = inputSizes.isEmpty ? Self.inputSizes : inputSizes
    let threads = threads.isEmpty ? threadCounts : threads
    var all: [Setup] = []
    for variant in [ModelVariant.ultra, .lite] where variants.contains(variant) {
      for size in sizes.sorted(by: >) {
        for count in threads.sorted() { all.append(Setup(variant: variant, inputSize: size, threads: count)) }
      }
    }
    return all
  }

  /// Time of each candidate, in ms: the median of `runs` runs after one that does not count (the
  /// first run of an interpreter is slow). `run` runs the model once on a blank picture; a
  /// candidate that throws is left out. `clock` gives milliseconds.
  public static func measure(_ candidates: [Setup], runs: Int = 5, clock: () -> Double, run: (Setup) throws -> Void) -> [Setup: Double] {
    var timings: [Setup: Double] = [:]
    for setup in candidates {
      do {
        try run(setup)
        var times: [Double] = []
        for _ in 0..<runs {
          let t0 = clock()
          try run(setup)
          times.append(clock() - t0)
        }
        times.sort()
        timings[setup] = times[times.count / 2]
      } catch {
        continue
      }
    }
    return timings
  }

  /// The richest measured set-up whose model time leaves a margin under the time one camera
  /// picture allows (`margin` = the share of that time the model may take; the rest is for the
  /// camera, the pre-processing and the drawing). For one network and picture size, the faster
  /// thread count is taken. When nothing fits, the fastest of all.
  public static func pick(timings: [Setup: Double], candidates: [Setup], cameraFps: Double = 30, margin: Double = 0.6) -> (setup: Setup, reason: SetupReason)? {
    let measured = candidates.filter { timings[$0] != nil }
    guard !measured.isEmpty else { return nil }
    let budget = 1000 / cameraFps * margin
    var seen: [Setup] = []   // one entry per network and size, in the candidates' order (richest first)
    for c in measured where !seen.contains(where: { $0.variant == c.variant && $0.inputSize == c.inputSize }) {
      let best = measured.filter { $0.variant == c.variant && $0.inputSize == c.inputSize }.min { timings[$0]! < timings[$1]! }!
      seen.append(best)
      if timings[best]! <= budget { return (best, .measured) }
    }
    return (measured.min { timings[$0]! < timings[$1]! }!, .fastestAvailable)
  }

  /// One step down among `candidates`: the smaller picture first, then the light network, and the
  /// thread count last (4 to 2: fewer threads is slower unless the phone has limited its fast
  /// cores). nil when there is nothing lower.
  public static func stepDown(from s: Setup, candidates: [Setup]) -> Setup? {
    let smaller = candidates.filter { $0.variant == s.variant && $0.threads == s.threads && $0.inputSize < s.inputSize }
    if let next = smaller.max(by: { $0.inputSize < $1.inputSize }) { return next }
    if s.variant == .ultra, let next = candidates.first(where: { $0.variant == .lite && $0.inputSize == s.inputSize && $0.threads == s.threads }) { return next }
    let fewer = candidates.filter { $0.variant == s.variant && $0.inputSize == s.inputSize && $0.threads < s.threads }
    return fewer.max { $0.threads < $1.threads }
  }
}

/// Watches the real rate while the camera runs and moves the set-up: a step down when pictures are
/// missed for a few seconds, a step back up only after a long steady spell, and a longer spell
/// each time a step up did not hold, so that it does not swing. It never goes above the set-up it
/// started with. Deterministic: it only knows the time of each processed picture.
public final class SetupGovernor {
  public struct Settings {
    /// Length of one observation window.
    public var windowMs = 3000.0
    /// A window is bad above this share of missed pictures, and clean under `cleanShare`.
    public var badShare = 0.10
    public var cleanShare = 0.02
    /// Bad windows in a row before a step down.
    public var badWindows = 2
    /// Clean time before a step up; doubled (up to `maxSteadyMs`) when a step up does not hold.
    public var steadyMs = 60_000.0
    public var maxSteadyMs = 600_000.0
    /// Not looked at after a change: swapping the model costs a few pictures by itself.
    public var graceMs = 2000.0
    public init() {}
  }

  public private(set) var current: Setup
  private let candidates: [Setup]
  private let periodMs: Double
  private let s: Settings
  private var above: [Setup] = []     // the set-ups left by stepping down, the last one on top
  private var steadyMs: Double
  private var last = 0.0
  private var windowStart = 0.0
  private var frames = 0
  private var bad = 0
  private var cleanMs = 0.0
  private var quietUntil = 0.0
  private var steppedUpAt: Double?

  public init(start: Setup, candidates: [Setup], cameraFps: Double = 30, settings: Settings = Settings()) {
    current = start
    self.candidates = candidates
    periodMs = 1000 / cameraFps
    s = settings
    steadyMs = settings.steadyMs
  }

  /// Clean time asked for before the next step up.
  public var steadySpellMs: Double { steadyMs }

  /// Call for each processed picture with its time. Returns the new set-up when it must change.
  public func frame(nowMs: Double) -> (setup: Setup, reason: SetupReason)? {
    defer { last = nowMs }
    let gap = nowMs - last
    // First picture, or a pause (app in the background): start a new window, judge nothing.
    if last == 0 || gap <= 0 || gap > 1000 || nowMs < quietUntil {
      startWindow(nowMs)
      return nil
    }
    frames += 1
    guard nowMs - windowStart >= s.windowMs else { return nil }
    // Share of the camera's pictures that were not processed in this window.
    let length = nowMs - windowStart
    let share = max(0, 1 - Double(frames) * periodMs / length)
    startWindow(nowMs)
    if share > s.badShare {
      cleanMs = 0
      bad += 1
      guard bad >= s.badWindows, let lower = SetupChooser.stepDown(from: current, candidates: candidates) else { return nil }
      // A step up that is undone before a full spell did not hold: wait longer before the next one.
      if let at = steppedUpAt, nowMs - at < steadyMs { steadyMs = min(steadyMs * 2, s.maxSteadyMs) }
      steppedUpAt = nil
      above.append(current)
      return change(to: lower, .steppedDown, nowMs)
    }
    bad = 0
    cleanMs = share <= s.cleanShare ? cleanMs + length : 0
    if cleanMs >= steadyMs, let higher = above.popLast() {
      steppedUpAt = nowMs
      return change(to: higher, .steppedUp, nowMs)
    }
    return nil
  }

  private func startWindow(_ nowMs: Double) {
    windowStart = nowMs
    frames = 0
  }

  private func change(to setup: Setup, _ reason: SetupReason, _ nowMs: Double) -> (Setup, SetupReason) {
    current = setup
    bad = 0
    cleanMs = 0
    quietUntil = nowMs + s.graceMs
    return (setup, reason)
  }
}

/// The choice kept from one launch to the next: the set-up only, never the model.
public struct RememberedSetup: Codable, Equatable, Sendable {
  public var setup: Setup
  public var cameraFps: Double
  /// Seconds since 1970, when it was saved.
  public var savedAt: Double

  public init(setup: Setup, cameraFps: Double, savedAt: Double) {
    self.setup = setup
    self.cameraFps = cameraFps
    self.savedAt = savedAt
  }
}

/// Where the choice is kept. The default writes one small JSON value in `UserDefaults`.
public final class SetupMemory {
  /// After this long the phone is measured again (a system update, a worn battery change the answer).
  public static let maxAge: Double = 7 * 24 * 3600

  private let defaults: UserDefaults
  private let key: String

  public init(defaults: UserDefaults = .standard, key: String = "com.posetracker.posetrackernet.setup") {
    self.defaults = defaults
    self.key = key
  }

  public func save(_ value: RememberedSetup) {
    if let data = try? JSONEncoder().encode(value) { defaults.set(data, forKey: key) }
  }

  public func clear() { defaults.removeObject(forKey: key) }

  /// The remembered set-up when it is still allowed, was taken for the same camera rate and is not too old.
  public func load(candidates: [Setup], cameraFps: Double, now: Double = Date().timeIntervalSince1970) -> Setup? {
    guard let data = defaults.data(forKey: key), let value = try? JSONDecoder().decode(RememberedSetup.self, from: data),
      candidates.contains(value.setup), value.cameraFps == cameraFps, now - value.savedAt < Self.maxAge, now >= value.savedAt
    else { return nil }
    return value.setup
  }
}
