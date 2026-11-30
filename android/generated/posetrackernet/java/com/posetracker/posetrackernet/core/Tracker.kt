package com.posetracker.posetrackernet.core

import kotlin.math.pow

/** The keypoints that say where the person is (no face detail, no feet). */
private val BODY = listOf(
  "nose", "left_shoulder", "right_shoulder", "left_elbow", "right_elbow", "left_wrist", "right_wrist",
  "left_hip", "right_hip", "left_knee", "right_knee", "left_ankle", "right_ankle",
).map { Model.index(it) }.toIntArray()

/**
 * Follows one person from frame to frame: the square to give the model for the next frame, from
 * the pose of this one. While the person is found the model sees a square around them (they fill
 * the input, which places small joints better and leaves other people out); when they are lost it
 * sees the whole picture again.
 *
 * The rules are written for 30 pictures per second (`smooth`, `maxStep` per picture, `lostAfter`
 * in pictures) and applied by elapsed time, so a slower phone follows the person as fast in seconds.
 */
internal class Tracker(
  private val threshold: Double = Model.TRACKING_SCORE,
  /** Side of the square = this x the longer side of the box of the body keypoints. */
  private val margin: Double = 1.8,
  /** Body keypoints above the threshold needed to take the square, and to keep it. */
  private val acquire: Int = 6,
  private val keep: Int = 4,
  private val lostAfter: Double = 5.0,
  private val maxStep: Double = 1.2,
  private val smooth: Double = 0.4,
  /** Smallest side, as a share of the longer side of the picture. */
  private val minSide: Double = 0.15,
) {
  private val lock = Square()
  private var misses = 0
  private var missedMs = 0.0
  private var last = 0.0
  var locked = false
    private set

  /** The square to give the model for the next frame, written into `out`. */
  fun square(width: Int, height: Int, out: Square) {
    if (locked) { out.x = lock.x; out.y = lock.y; out.side = lock.side } else out.whole(width, height)
  }

  fun update(pose: DoubleArray, width: Int, height: Int, nowMs: Double) {
    // pictures of 1/30 s elapsed since the last call
    val steps = if (last != 0.0) ((nowMs - last) / Model.FRAME_MS).coerceIn(1.0, 30.0) else 1.0
    last = nowMs
    var n = 0
    var x0 = Double.POSITIVE_INFINITY
    var y0 = Double.POSITIVE_INFINITY
    var x1 = Double.NEGATIVE_INFINITY
    var y1 = Double.NEGATIVE_INFINITY
    for (k in BODY) {
      if (pose[3 * k + 2] <= threshold) continue
      n++
      x0 = minOf(x0, pose[3 * k]); x1 = maxOf(x1, pose[3 * k])
      y0 = minOf(y0, pose[3 * k + 1]); y1 = maxOf(y1, pose[3 * k + 1])
    }
    if (n < (if (locked) keep else acquire)) {
      if (locked) {
        misses++
        missedMs += steps * Model.FRAME_MS
        if (misses >= 2 && missedMs >= (lostAfter - 0.5) * Model.FRAME_MS) { locked = false; misses = 0; missedMs = 0.0 }
      }
      return
    }
    misses = 0
    missedMs = 0.0
    val full = maxOf(width, height).toDouble()
    var side = minOf(maxOf(margin * maxOf(x1 - x0, y1 - y0), minSide * full), full)
    val cx = ((x0 + x1) / 2).coerceIn(0.0, width.toDouble())
    val cy = ((y0 + y1) / 2).coerceIn(0.0, height.toDouble())
    if (!locked) {
      locked = true
      lock.side = side; lock.x = cx - side / 2; lock.y = cy - side / 2
      return
    }
    val step = maxStep.pow(steps)
    val follow = 1 - (1 - smooth).pow(steps)
    side = minOf(maxOf(side, lock.side / step), lock.side * step)
    val ox = lock.x + lock.side / 2
    val oy = lock.y + lock.side / 2
    lock.side += follow * (side - lock.side)
    lock.x = ox + follow * (cx - ox) - lock.side / 2
    lock.y = oy + follow * (cy - oy) - lock.side / 2
  }
}
