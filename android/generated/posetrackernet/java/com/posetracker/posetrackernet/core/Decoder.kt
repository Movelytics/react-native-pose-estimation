package com.posetracker.posetrackernet.core

import kotlin.math.roundToInt
import kotlin.math.sqrt

/** An offset of 0..1 covers 6 cells, centred on its own cell. */
private const val OFFSET_REACH = 6.0

internal object Decoder {
  /**
   * The model's two outputs (in any order: they are told apart by their length) -> x, y, score per
   * keypoint in `out`, in pixels of the picture the square was taken from. Every keypoint is given,
   * whatever its score. The grid (24 cells for a 192 px input, 28 for 224) is read from the length.
   *
   * Per keypoint: the best cell of its score map, then the place is read from that cell and its
   * eight neighbours. Each cell says where the keypoint is (its own position + its offset); the
   * answers are averaged with the cells' scores as weights, which steadies the int8 files.
   */
  fun decode(a: FloatArray, b: FloatArray, square: Square, out: DoubleArray) {
    val n = Model.N
    val scores = if (a.size < b.size) a else b
    val offsets = if (a.size < b.size) b else a
    val grid = sqrt(scores.size.toDouble() / n).roundToInt()
    val cell = square.side / grid
    for (k in 0 until n) {
      var best = -1f
      var at = 0
      var i = k
      for (c in 0 until grid * grid) {
        if (scores[i] > best) { best = scores[i]; at = c }
        i += n
      }
      val row = at / grid
      val col = at % grid
      var sx = 0.0
      var sy = 0.0
      var sw = 0.0
      for (r in maxOf(row - 1, 0)..minOf(row + 1, grid - 1)) {
        for (c in maxOf(col - 1, 0)..minOf(col + 1, grid - 1)) {
          val j = r * grid + c
          val o = j * 2 * n + 2 * k
          val score = scores[j * n + k].toDouble()
          val w = if (r == row && c == col) maxOf(score, 1e-6) else score
          sx += w * (c + (offsets[o + 1] - 0.5) * OFFSET_REACH) // channel 2k + 1: horizontal
          sy += w * (r + (offsets[o] - 0.5) * OFFSET_REACH)     // channel 2k: vertical
          sw += w
        }
      }
      out[3 * k] = sx / sw * cell + square.x
      out[3 * k + 1] = sy / sw * cell + square.y
      out[3 * k + 2] = best.toDouble()
    }
  }
}
