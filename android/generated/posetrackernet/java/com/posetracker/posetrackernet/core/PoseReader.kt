package com.posetracker.posetrackernet.core

/**
 * The reading chain of one camera session, in the order of the reference module:
 *
 *   square = nextSquare(w, h) -> [picture cut to that square, model run] -> read(outputs, w, h, now)
 *
 * and inside read: decode in the square -> tracker -> sifter -> public order -> smoother.
 */
internal class PoseReader {
  private val tracker = Tracker()
  private val sifter = Sifter()
  private val smoother = Smoother()
  private val pose = DoubleArray(3 * Model.N)
  private val keypoints = DoubleArray(3 * Model.N)

  /** The square the current frame is read in. */
  val square = Square()
  val locked get() = tracker.locked

  fun nextSquare(width: Int, height: Int): Square {
    tracker.square(width, height, square)
    return square
  }

  /** The model's two outputs -> x, y, score per keypoint in public order (score 0 = not shown). Rewritten by the next call. */
  fun read(a: FloatArray, b: FloatArray, width: Int, height: Int, nowMs: Double): DoubleArray {
    Decoder.decode(a, b, square, pose)
    return finish(pose, width, height, nowMs)
  }

  /** The chain after decoding. `pose` is in model order, in pixels of the picture. */
  fun finish(pose: DoubleArray, width: Int, height: Int, nowMs: Double): DoubleArray {
    tracker.update(pose, width, height, nowMs)
    val shown = sifter.update(pose, square.side, nowMs, width, height)
    toPublicOrder(shown, keypoints, 0.0) // the sifter has already applied the score rule
    smoother.update(keypoints, square.side, nowMs)
    return keypoints
  }
}

/** Model order -> public order: the 17 base points, then the 22 others. Under `minScore` the score is 0. */
internal fun toPublicOrder(pose: DoubleArray, out: DoubleArray, minScore: Double = Model.MIN_SCORE) {
  for ((to, from) in Model.ORDER.withIndex()) {
    out[3 * to] = pose[3 * from]
    out[3 * to + 1] = pose[3 * from + 1]
    out[3 * to + 2] = if (pose[3 * from + 2] >= minScore) pose[3 * from + 2] else 0.0
  }
}
