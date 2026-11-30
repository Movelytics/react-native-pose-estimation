package com.posetracker.posetrackernet.core

/** What is fixed by the model: its keypoints in output order, and PoseTracker's settings for it. */
internal object Model {
  /** The model's keypoints, in the order of its outputs. The public order is [ORDER]. */
  val KEYPOINTS = listOf(
    "nose", "lower_neck_front", "left_eye", "right_eye", "left_ear", "right_ear", "left_shoulder", "right_shoulder",
    "left_elbow", "right_elbow", "left_hip", "right_hip", "left_knee", "right_knee", "left_ankle", "right_ankle",
    "left_toe_inner", "right_toe_inner", "left_heel", "right_heel", "lower_neck_back", "trunk_f1", "trunk_f2", "trunk_f3",
    "trunk_f4", "trunk_f5", "trunk_b1", "trunk_b2", "trunk_b3", "trunk_b4", "trunk_b5", "left_deltoid", "right_deltoid",
    "left_trapezius", "right_trapezius", "upper_neck_front", "upper_neck_back", "left_wrist", "right_wrist",
  )
  const val N = 39

  /** Skeleton lines as pairs of indices in [KEYPOINTS]. */
  val EDGES = listOf(
    0 to 1, 1 to 6, 1 to 7, 6 to 7, 6 to 8, 8 to 37, 7 to 9, 9 to 38, 6 to 10, 7 to 11, 10 to 11, 10 to 12, 12 to 14,
    11 to 13, 13 to 15, 14 to 16, 14 to 18, 15 to 17, 15 to 19,
  )

  /** The 17 points every PoseTracker model gives, in the order PoseTracker has always sent them. */
  val BASE_KEYPOINTS = listOf(
    "nose", "left_eye", "right_eye", "left_ear", "right_ear", "left_shoulder", "right_shoulder", "left_elbow", "right_elbow",
    "left_wrist", "right_wrist", "left_hip", "right_hip", "left_knee", "right_knee", "left_ankle", "right_ankle",
  )

  /** Public position -> model position: the 17 base points first, then the 22 others in model order. */
  val ORDER: IntArray = (BASE_KEYPOINTS.map { KEYPOINTS.indexOf(it) } + KEYPOINTS.indices.filter { KEYPOINTS[it] !in BASE_KEYPOINTS }).toIntArray()

  /** The lines of PoseTracker's skeleton for this model, as pairs of names. */
  val SKELETON_LINES = listOf(
    // the lines of the default skeleton
    "right_shoulder" to "left_shoulder", "right_hip" to "left_hip",
    "right_hip" to "right_shoulder", "right_hip" to "right_knee", "right_ankle" to "right_knee", "right_shoulder" to "right_elbow", "right_wrist" to "right_elbow",
    "left_hip" to "left_shoulder", "left_hip" to "left_knee", "left_ankle" to "left_knee", "left_shoulder" to "left_elbow", "left_wrist" to "left_elbow",
    // feet
    "left_ankle" to "left_heel", "left_heel" to "left_toe_inner", "left_ankle" to "left_toe_inner",
    "right_ankle" to "right_heel", "right_heel" to "right_toe_inner", "right_ankle" to "right_toe_inner",
    // neck and trunk, front
    "upper_neck_front" to "lower_neck_front", "lower_neck_front" to "trunk_f1", "trunk_f1" to "trunk_f2", "trunk_f2" to "trunk_f3", "trunk_f3" to "trunk_f4", "trunk_f4" to "trunk_f5",
    // neck and trunk, back
    "upper_neck_back" to "lower_neck_back", "lower_neck_back" to "trunk_b1", "trunk_b1" to "trunk_b2", "trunk_b2" to "trunk_b3", "trunk_b3" to "trunk_b4", "trunk_b4" to "trunk_b5",
    // shoulder line
    "left_trapezius" to "left_deltoid", "left_deltoid" to "left_shoulder", "right_trapezius" to "right_deltoid", "right_deltoid" to "right_shoulder",
  )

  /** A keypoint under this score is not shown and not used. */
  const val MIN_SCORE = 0.7
  /** Score at which the square around the person is taken and kept. */
  const val TRACKING_SCORE = 0.5
  /** The picture rate the frame-count rules of the tracker and the sifter were tuned at. */
  const val FRAME_MS = 1000.0 / 30

  const val LICENSE_NOTICE = "PoseTrackerNet © PoseTracker. Proprietary model, not open source: no redistribution, retraining, distillation or use in a competing SDK; commercial use requires a paid plan or PoseTracker's written agreement. Use subject to the PoseTrackerNet licence."
  const val ATTRIBUTION = "Pose estimation by PoseTrackerNet — posetracker.com"

  fun index(name: String) = KEYPOINTS.indexOf(name)
}

/** A square of the upright picture, in its pixels: left, top, side. It may extend past the picture. */
internal class Square(var x: Double = 0.0, var y: Double = 0.0, var side: Double = 0.0) {
  /** The whole picture, padded to a centred square. */
  fun whole(width: Int, height: Int) {
    side = maxOf(width, height).toDouble()
    x = (width - side) / 2
    y = (height - side) / 2
  }
}

// A pose, everywhere in this package: x, y, score for each keypoint, in one DoubleArray of 3 x 39.
// Doubles, as in the reference module, so that the same inputs give the same keypoints.
