package com.posetracker.posetrackernet.core

import kotlin.math.hypot

/**
 * Sorts out keypoints that cannot be right, before they are smoothed and shown:
 *  - outside: a keypoint that falls outside the picture (in the black band that pads it to the
 *    model's square) is dropped;
 *  - twins: with one arm or leg in the picture the model tends to give the left and the right
 *    joint at the same place; when left and right of an elbow, wrist, knee, ankle, heel or toe are
 *    closer than 4 % of the square's side, one is dropped (kept: the one whose carrying joint is
 *    there, else the one already shown, else the higher score). Not applied to a person seen from
 *    the side, where left and right do fall on each other;
 *  - head: a hip, knee, ankle, heel or toe inside the circle of the face keypoints is dropped;
 *  - chain: a limb keypoint is dropped when the joint that carries it is not there on its side
 *    (elbow without shoulder, wrist without elbow, knee without hip and ankle, ankle without knee,
 *    heel or toe without ankle);
 *  - time: a keypoint is shown once it has passed these tests and the score `threshold` on 3
 *    frames in a row, and never under that score (`keep` is 0: nothing is shown under 0.7); when
 *    it fails it is held for 3 more frames at its last place, so a gap of a frame or two does not blink;
 *  - arm taken for a leg: with a hand raised and the legs out of the picture, the model may read the
 *    arm as a leg (ankle and heel on the wrist, toes on the fingers). An ankle goes when it sits on
 *    a wrist (within `arm` x the square) with a lower score than the wrist, higher in the picture
 *    than the hips (when a hip is there), and its knee is not there (score under 0.5) or sits on
 *    that arm's elbow (within `elbow` x the square, and goes too). A heel or a toe goes when it is
 *    further from its ankle than twice the shin or `foot` x the square, whichever is larger;
 *  - jump: a shown keypoint that leaves its place alone by more than a quarter of the person's
 *    size in one frame is held where it was for up to 5 frames, then believed if it stays there.
 *
 * The frame counts are those of 30 pictures per second. They are applied as durations (3 frames =
 * 0.1 s, at least 2 pictures) and the jump limit grows with the time between two pictures.
 */
internal class Sifter(
  private val threshold: Double = Model.MIN_SCORE,
  /** Score from which a keypoint counts as "there" when it only has to back another one up. */
  private val support: Double = 0.35,
  private val frames: Double = 3.0,
  private val keep: Double = 0.2,   // once shown, a keypoint stays down to threshold - keep (0.5): no blinking around the score
  private val linger: Double = 3.0,
  private val twin: Double = 0.04,
  private val profile: Double = 0.1,
  private val head: Double = 1.6,
  private val jump: Double = 0.25,
  private val hold: Double = 5.0,
  private val arm: Double = 0.1,
  private val elbow: Double = 0.15,
  private val foot: Double = 0.25,
) {
  private val n = Model.N
  private val sides = listOf("left_", "right_")
  private val face = listOf("nose", "left_eye", "right_eye", "left_ear", "right_ear").map { Model.index(it) }.filter { it >= 0 }
  private val lower = listOf("hip", "knee", "ankle", "heel", "toe_inner", "toe_outer")
    .flatMap { part -> sides.map { Model.index(it + part) } }.filter { it >= 0 }.sorted()
  /** A keypoint and the ones that carry it: it is kept when at least one of them is there. Read in order. */
  private val chains: List<Pair<Int, List<Int>>> = listOf(
    "elbow" to listOf("shoulder"), "wrist" to listOf("elbow"), "knee" to listOf("hip", "ankle"), "ankle" to listOf("knee"),
    "heel" to listOf("ankle"), "toe_inner" to listOf("ankle"), "toe_outer" to listOf("ankle"),
  ).flatMap { (part, backers) ->
    sides.map { s -> Model.index(s + part) to backers.map { Model.index(s + it) }.filter { it >= 0 } }
  }.filter { (k, b) -> k >= 0 && b.isNotEmpty() }
  private val backersOf = chains.toMap()
  private val twins = listOf("elbow", "wrist", "knee", "ankle", "heel", "toe_inner", "toe_outer")
    .map { Model.index("left_$it") to Model.index("right_$it") }.filter { (l, r) -> l >= 0 && r >= 0 }
  private val hips = sides.map { Model.index(it + "hip") }.filter { it >= 0 }
  private class Leg(val ankle: Int, val knee: Int, val feet: List<Int>)
  private class Arm(val wrist: Int, val elbow: Int)
  private val legs = sides.map { s -> Leg(Model.index(s + "ankle"), Model.index(s + "knee"),
    listOf("heel", "toe_inner", "toe_outer").map { Model.index(s + it) }.filter { it >= 0 }) }.filter { it.ankle >= 0 && it.knee >= 0 }
  private val arms = sides.map { Arm(Model.index(it + "wrist"), Model.index(it + "elbow")) }.filter { it.wrist >= 0 && it.elbow >= 0 }
  private val ls = Model.index("left_shoulder")
  private val rs = Model.index("right_shoulder")

  // what is shown
  private val px = DoubleArray(n)
  private val py = DoubleArray(n)
  private val ps = DoubleArray(n)
  private val vx = DoubleArray(n)
  private val vy = DoubleArray(n)
  private val nx = DoubleArray(n)
  private val ny = DoubleArray(n)
  // in pictures of 1/30 s (fractions allowed), so that the rules hold at any picture rate
  private val streak = DoubleArray(n)
  private val held = DoubleArray(n)
  private val stable = DoubleArray(n)
  private val gone = DoubleArray(n)
  private val count = IntArray(n)
  private var last = 0.0

  private val ok = BooleanArray(n)
  private val s = DoubleArray(n)
  private val moveX = DoubleArray(n)
  private val moveY = DoubleArray(n)
  private val out = DoubleArray(3 * n)

  private fun isShown(k: Int) = count[k] >= minOf(frames, 2.0) && streak[k] >= frames - 0.5

  private fun median(v: DoubleArray, size: Int): Double {
    v.sort(0, size)
    return if (size % 2 == 1) v[(size - 1) / 2] else (v[size / 2 - 1] + v[size / 2]) / 2
  }

  /** Same order as `pose`; score 0 = not shown. The array returned is rewritten by the next call. */
  fun update(pose: DoubleArray, side: Double, nowMs: Double, width: Int, height: Int): DoubleArray {
    val steps = if (last != 0.0) ((nowMs - last) / Model.FRAME_MS).coerceIn(1.0, 30.0) else 1.0
    last = nowMs
    fun x(k: Int) = pose[3 * k]
    fun y(k: Int) = pose[3 * k + 1]
    for (k in 0 until n) {
      // A keypoint outside the picture (in the black band that pads it to a square) is not there.
      val outside = width > 0 && height > 0 && (x(k) < 0 || y(k) < 0 || x(k) >= width || y(k) >= height)
      s[k] = if (pose[3 * k + 2] >= support && !outside) pose[3 * k + 2] else 0.0
      ok[k] = s[k] > 0
    }
    // the head
    var cx = 0.0
    var cy = 0.0
    var seen = 0
    for (k in face) if (s[k] >= threshold) { cx += x(k); cy += y(k); seen++ }
    if (seen >= 2) {
      cx /= seen; cy /= seen
      var radius = 0.0
      for (k in face) if (s[k] >= threshold) radius = maxOf(radius, hypot(x(k) - cx, y(k) - cy))
      radius *= head
      for (k in lower) if (ok[k] && hypot(x(k) - cx, y(k) - cy) < radius) ok[k] = false
    }
    // twins
    val sideways = ok[ls] && ok[rs] && hypot(x(ls) - x(rs), y(ls) - y(rs)) < profile * side
    if (side > 0 && !sideways) {
      for ((l, r) in twins) {
        if (!(ok[l] && ok[r]) || hypot(x(l) - x(r), y(l) - y(r)) >= twin * side) continue
        val bl = backersOf[l]?.any { ok[it] } ?: true
        val br = backersOf[r]?.any { ok[it] } ?: true
        val sl = isShown(l)
        val sr = isShown(r)
        val keepLeft = if (bl != br) bl else if (sl != sr) sl else s[l] >= s[r]
        ok[if (keepLeft) r else l] = false
      }
    }
    // an arm taken for a leg, and feet away from their ankle
    if (side > 0) {
      fun d(a: Int, b: Int) = hypot(x(a) - x(b), y(a) - y(b))
      var hipY = Double.POSITIVE_INFINITY
      for (h in hips) if (ok[h]) hipY = minOf(hipY, y(h))
      for (leg in legs) {
        if (ok[leg.ankle] && y(leg.ankle) < hipY) {
          for (a in arms) {
            if (!ok[a.wrist] || d(leg.ankle, a.wrist) >= arm * side || s[leg.ankle] >= s[a.wrist]) continue
            val onElbow = ok[leg.knee] && ok[a.elbow] && d(leg.knee, a.elbow) < elbow * side
            if (s[leg.knee] < 0.5 || onElbow) { ok[leg.ankle] = false; if (onElbow) ok[leg.knee] = false; break }
          }
        }
        if (!ok[leg.ankle]) continue                        // its heel and toes go with the chains, below
        val reach = maxOf(if (ok[leg.knee]) 2 * d(leg.knee, leg.ankle) else 0.0, foot * side)
        for (f in leg.feet) if (ok[f] && d(f, leg.ankle) > reach) ok[f] = false
      }
    }
    // the chains
    for ((k, backers) in chains) if (ok[k] && backers.none { ok[it] }) ok[k] = false
    // jumps: how the shown keypoints moved as a whole, and how large the person is
    var moved = 0
    var left = Double.POSITIVE_INFINITY
    var top = Double.POSITIVE_INFINITY
    var right = Double.NEGATIVE_INFINITY
    var bottom = Double.NEGATIVE_INFINITY
    for (k in 0 until n) {
      if (isShown(k) && ok[k] && s[k] >= threshold) {
        moveX[moved] = x(k) - px[k]; moveY[moved] = y(k) - py[k]; moved++
        left = minOf(left, x(k)); right = maxOf(right, x(k)); top = minOf(top, y(k)); bottom = maxOf(bottom, y(k))
      }
    }
    val limit = if (moved >= 4) jump * steps * maxOf(right - left, bottom - top) else 0.0
    val bodyX = if (limit > 0) median(moveX, moved) else 0.0
    val bodyY = if (limit > 0) median(moveY, moved) else 0.0
    // time, and what is shown
    for (k in 0 until n) {
      val shown = isShown(k)
      if (!(ok[k] && s[k] >= (if (shown) threshold - keep else threshold))) {
        if (shown && gone[k] + steps <= linger) { gone[k] += steps; px[k] += bodyX; py[k] += bodyY; continue }
        streak[k] = 0.0; count[k] = 0; held[k] = 0.0; gone[k] = 0.0; ps[k] = 0.0
        continue
      }
      gone[k] = 0.0
      streak[k] += if (count[k] == 0) 1.0 else steps
      count[k]++
      if (!isShown(k)) { ps[k] = 0.0; continue }
      val dx = x(k) - px[k]
      val dy = y(k) - py[k]
      val jumping = shown && limit > 0 && hypot(dx - bodyX, dy - bodyY) > limit && hypot(dx - vx[k], dy - vy[k]) > limit
      if (jumping) {
        stable[k] = if (held[k] > 0 && hypot(x(k) - nx[k], y(k) - ny[k]) < limit / 2) stable[k] + steps else 0.0
        nx[k] = x(k); ny[k] = y(k)
        held[k] += steps
        if (stable[k] < hold && held[k] > 2 * hold) { streak[k] = 0.0; count[k] = 0; held[k] = 0.0; ps[k] = 0.0; continue }
        if (stable[k] < hold) { px[k] += bodyX; py[k] += bodyY; continue }
        vx[k] = 0.0; vy[k] = 0.0
      } else if (shown) {
        vx[k] = 0.5 * vx[k] + 0.5 * dx; vy[k] = 0.5 * vy[k] + 0.5 * dy
      } else {
        vx[k] = 0.0; vy[k] = 0.0
      }
      held[k] = 0.0
      px[k] = x(k); py[k] = y(k); ps[k] = s[k]
    }
    for (k in 0 until n) {
      out[3 * k] = if (ps[k] > 0) px[k] else x(k)
      out[3 * k + 1] = if (ps[k] > 0) py[k] else y(k)
      out[3 * k + 2] = ps[k]
    }
    return out
  }
}
