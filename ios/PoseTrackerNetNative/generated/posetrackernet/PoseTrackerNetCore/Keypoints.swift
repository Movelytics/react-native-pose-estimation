import Foundation

/// One keypoint: `x`, `y` in pixels of the upright camera picture, `score` 0...1 (0 = not shown).
public struct Keypoint: Equatable, Sendable {
  public var name: String
  public var x: Double
  public var y: Double
  public var score: Double

  public init(name: String, x: Double, y: Double, score: Double) {
    self.name = name
    self.x = x
    self.y = y
    self.score = score
  }
}

/// A square of the upright picture, in its pixels: left, top, side. It may extend past the picture.
public struct Square: Equatable, Sendable {
  public var x: Double
  public var y: Double
  public var side: Double

  public init(x: Double, y: Double, side: Double) {
    self.x = x
    self.y = y
    self.side = side
  }

  /// The whole picture, padded to a centred square.
  public static func wholeImage(width: Double, height: Double) -> Square {
    let side = max(width, height)
    return Square(x: (width - side) / 2, y: (height - side) / 2, side: side)
  }
}

/// Skeleton in PoseTracker's skeleton format: the keypoints, the lines between them (by name) and
/// the colours PoseTracker draws them with.
public struct Skeleton: Sendable {
  public let keypoints: [String]
  public let lines: [[String]]
  public let circleFillColor = "#010A73"
  public let circleStrokeColor = "#FFC300"
  public let lineStrokeColor = "#010A73"
  public let strokeWidth = 4.0
  public let radius = 8.0
}

/// Names, order and settings of PoseTrackerNet. The values are those of the reference module.
public enum PoseTrackerNetSpec {
  public static let licenseNotice = "PoseTrackerNet © PoseTracker. Proprietary model, not open source: no redistribution, retraining, distillation or use in a competing SDK; commercial use requires a paid plan or PoseTracker's written agreement. Use subject to the PoseTrackerNet licence."
  public static let attribution = "Pose estimation by PoseTrackerNet — posetracker.com"

  /// A keypoint under this score is not shown and not used.
  public static let minScore = 0.7
  /// Score at which the square around the person is taken and kept.
  public static let trackingScore = 0.5

  /// The 39 names in the order of the model's outputs (internal order; the SDK gives `keypointNames`).
  public static let modelKeypoints = [
    "nose", "lower_neck_front", "left_eye", "right_eye", "left_ear", "right_ear", "left_shoulder", "right_shoulder",
    "left_elbow", "right_elbow", "left_hip", "right_hip", "left_knee", "right_knee", "left_ankle", "right_ankle",
    "left_toe_inner", "right_toe_inner", "left_heel", "right_heel", "lower_neck_back",
    "trunk_f1", "trunk_f2", "trunk_f3", "trunk_f4", "trunk_f5", "trunk_b1", "trunk_b2", "trunk_b3", "trunk_b4", "trunk_b5",
    "left_deltoid", "right_deltoid", "left_trapezius", "right_trapezius", "upper_neck_front", "upper_neck_back",
    "left_wrist", "right_wrist",
  ]

  /// Light skeleton of the module, as index pairs in the order of `modelKeypoints`.
  public static let modelEdges: [[Int]] = [
    [0, 1], [1, 6], [1, 7], [6, 7], [6, 8], [8, 37], [7, 9], [9, 38], [6, 10], [7, 11], [10, 11], [10, 12], [12, 14],
    [11, 13], [13, 15], [14, 16], [14, 18], [15, 17], [15, 19],
  ]

  /// The 17 points every PoseTracker model gives, in the order PoseTracker has always sent them.
  public static let baseKeypoints = [
    "nose", "left_eye", "right_eye", "left_ear", "right_ear", "left_shoulder", "right_shoulder",
    "left_elbow", "right_elbow", "left_wrist", "right_wrist", "left_hip", "right_hip", "left_knee", "right_knee",
    "left_ankle", "right_ankle",
  ]

  /// For each place of the public list, the index of that keypoint in the model's order.
  static let publicOrder: [Int] = baseKeypoints.map { modelKeypoints.firstIndex(of: $0)! }
    + modelKeypoints.indices.filter { !baseKeypoints.contains(modelKeypoints[$0]) }

  /// The 39 names in the order the SDK gives them: the 17 base points, then the 22 others.
  public static let keypointNames: [String] = publicOrder.map { modelKeypoints[$0] }

  public static let skeleton = Skeleton(keypoints: keypointNames, lines: [
    // the lines of the default skeleton
    ["right_shoulder", "left_shoulder"], ["right_hip", "left_hip"],
    ["right_hip", "right_shoulder"], ["right_hip", "right_knee"], ["right_ankle", "right_knee"], ["right_shoulder", "right_elbow"], ["right_wrist", "right_elbow"],
    ["left_hip", "left_shoulder"], ["left_hip", "left_knee"], ["left_ankle", "left_knee"], ["left_shoulder", "left_elbow"], ["left_wrist", "left_elbow"],
    // feet
    ["left_ankle", "left_heel"], ["left_heel", "left_toe_inner"], ["left_ankle", "left_toe_inner"],
    ["right_ankle", "right_heel"], ["right_heel", "right_toe_inner"], ["right_ankle", "right_toe_inner"],
    // neck and trunk, front
    ["upper_neck_front", "lower_neck_front"], ["lower_neck_front", "trunk_f1"], ["trunk_f1", "trunk_f2"], ["trunk_f2", "trunk_f3"], ["trunk_f3", "trunk_f4"], ["trunk_f4", "trunk_f5"],
    // neck and trunk, back
    ["upper_neck_back", "lower_neck_back"], ["lower_neck_back", "trunk_b1"], ["trunk_b1", "trunk_b2"], ["trunk_b2", "trunk_b3"], ["trunk_b3", "trunk_b4"], ["trunk_b4", "trunk_b5"],
    // shoulder line
    ["left_trapezius", "left_deltoid"], ["left_deltoid", "left_shoulder"], ["right_trapezius", "right_deltoid"], ["right_deltoid", "right_shoulder"],
  ])

  /// The skeleton's lines as index pairs in the order of `keypointNames`: what an overlay draws.
  public static let skeletonEdges: [[Int]] = skeleton.lines.map { $0.map { keypointNames.firstIndex(of: $0)! } }

  /// Pose in the model's order -> the keypoint list of PoseTracker: the 17 base points first, then
  /// the 22 others. A keypoint under `minScore` keeps its place in the list with a score of 0.
  public static func toPoseTrackerKeypoints(_ pose: [Keypoint], minScore: Double = PoseTrackerNetSpec.minScore) -> [Keypoint] {
    publicOrder.map { i in
      var p = pose[i]
      if !(p.score >= minScore) { p.score = 0 }
      return p
    }
  }
}

/// The picture rate the frame-count rules of the tracker and the filter were tuned at.
let frameMs = 1000.0 / 30.0

/// Pictures of 1/30 s elapsed between two calls (1 when no time is given), as in the module.
func elapsedSteps(_ nowMs: Double?, _ last: Double) -> Double {
  guard let nowMs, last != 0 else { return 1 }
  return min(max((nowMs - last) / frameMs, 1), 30)
}
