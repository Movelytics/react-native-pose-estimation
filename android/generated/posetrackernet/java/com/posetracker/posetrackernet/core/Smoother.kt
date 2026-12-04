package com.posetracker.posetrackernet.core

import kotlin.math.PI
import kotlin.math.hypot

/**
 * Steadies the keypoints from frame to frame without making them late ("one euro" filter): a
 * keypoint at rest is averaged over about the last fifth of a second, so it stops trembling; the
 * faster it moves, the less it is averaged, so it stays on a limb in fast motion. A keypoint that
 * was not there on the previous frame starts again from its measurement.
 *
 * Give it the pose after the score rule: keypoints with a score of 0 are left alone.
 */
internal class Smoother(
  /** Hz: how fast a keypoint at rest follows its measurements. Lower = steadier, and later. */
  private val restHz: Double = 0.8,
  /** Hz added per unit of speed, the speed counted in sides of the model's square per second. */
  private val speedGain: Double = 80.0,
  /** Speed under which a keypoint counts as at rest: the tremor reads as a small speed by itself. */
  private val speedFloor: Double = 0.1,
  /** Hz: smoothing of the speed estimate itself. */
  private val speedHz: Double = 1.0,
) {
  private val n = Model.N
  private val x = DoubleArray(n)
  private val y = DoubleArray(n)
  private val vx = DoubleArray(n)
  private val vy = DoubleArray(n)
  private val was = BooleanArray(n)
  private var last = 0.0

  fun reset() { last = 0.0; was.fill(false) }

  /** Changes `pose` in place. `side`: side of the square the model saw. */
  fun update(pose: DoubleArray, side: Double, nowMs: Double) {
    val dt = (nowMs - last) / 1000
    val fresh = last == 0.0 || dt <= 0 || dt > 0.5 // after a pause the past says nothing
    last = nowMs
    for (k in 0 until n) {
      val i = 3 * k
      if (!(pose[i + 2] > 0)) { was[k] = false; continue }
      if (fresh || !was[k]) {
        x[k] = pose[i]; y[k] = pose[i + 1]; vx[k] = 0.0; vy[k] = 0.0; was[k] = true
        continue
      }
      val a = share(dt, speedHz)
      vx[k] += a * ((pose[i] - x[k]) / dt - vx[k])
      vy[k] += a * ((pose[i + 1] - y[k]) / dt - vy[k])
      val b = share(dt, restHz + speedGain * maxOf(0.0, hypot(vx[k], vy[k]) / side - speedFloor))
      x[k] += b * (pose[i] - x[k])
      y[k] += b * (pose[i + 1] - y[k])
      pose[i] = x[k]; pose[i + 1] = y[k]
    }
  }

  /** Share of the new measurement in the average, for a low-pass filter cutting at `hz`. */
  private fun share(dt: Double, hz: Double) = 1 / (1 + 1 / (2 * PI * hz * dt))
}
