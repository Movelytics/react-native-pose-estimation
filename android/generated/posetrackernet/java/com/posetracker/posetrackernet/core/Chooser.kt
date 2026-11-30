package com.posetracker.posetrackernet.core

import com.posetracker.posetrackernet.Setup
import com.posetracker.posetrackernet.Variant

/**
 * Which set-up the phone holds at the camera's rate. The phone is measured, not guessed: the time
 * of the model alone for each candidate, then the richest one that leaves a margin.
 *
 * Richer = the ultra network before the lite one, then 224 px before 192. The thread count is not
 * a matter of quality: the fewest threads that fit are taken (less heat, cores left to the app).
 */
internal object Chooser {
  /** Share of a camera picture's time the model alone may take; the rest is for the camera copy, the reading and the app. */
  const val MARGIN = 0.75

  /** Every candidate the developer's settings allow (null = free), lightest first. */
  fun candidates(variant: Variant?, inputSize: Int?, threads: Int?): List<Setup> {
    val out = ArrayList<Setup>()
    for (v in if (variant != null) listOf(variant) else listOf(Variant.LITE, Variant.ULTRA))
      for (s in if (inputSize != null) listOf(inputSize) else listOf(192, 224))
        for (t in if (threads != null) listOf(threads) else listOf(2, 4)) out.add(Setup(v, s, t))
    return out
  }

  /**
   * Times the candidates with `time` (milliseconds for one run of the model), lightest first, for
   * at most about `limitMs` in all: a candidate is not started once the limit is passed. A
   * candidate that can only be slower than one already over the budget (same threads, larger
   * picture or larger network) is not timed either. What is not timed is never chosen.
   */
  fun measure(candidates: List<Setup>, budgetMs: Double, limitMs: Double, clockMs: () -> Double, time: (Setup) -> Double): Map<Setup, Double> {
    val timings = LinkedHashMap<Setup, Double>()
    val start = clockMs()
    for (c in candidates) {
      if (clockMs() - start >= limitMs) break
      val lighterIsOver = timings.any { (o, ms) ->
        ms > budgetMs && o.threads == c.threads && o.inputSize <= c.inputSize && o.variant.ordinal <= c.variant.ordinal
      }
      if (!lighterIsOver) timings[c] = time(c)
    }
    return timings
  }

  class Choice(val setup: Setup, val reason: String)

  private fun richness(s: Setup) = s.variant.ordinal * 1000 + s.inputSize

  /** The richest candidate whose time is within the budget, on the fewest threads that fit. */
  fun pick(candidates: List<Setup>, timings: Map<Setup, Double>, budgetMs: Double): Choice {
    val fit = candidates.filter { (timings[it] ?: Double.MAX_VALUE) <= budgetMs }
    val best = fit.maxWithOrNull(compareBy<Setup>({ richness(it) }, { -it.threads }))
    if (best != null) {
      return Choice(best, "measured ${ms(timings[best])} ms for a budget of ${ms(budgetMs)} ms: the richest set-up that fits")
    }
    // Nothing fits: the lightest picture and network, on the thread count that was fastest.
    val timed = candidates.filter { it in timings }
    val least = timed.minWithOrNull(compareBy<Setup>({ richness(it) }, { timings[it] })) ?: candidates.first()
    return Choice(least, "nothing fits the budget of ${ms(budgetMs)} ms (${timings[least]?.let { ms(it) + " ms measured" } ?: "not measured"}): the lightest set-up")
  }

  private fun ms(v: Double?) = if (v == null) "?" else (Math.round(v * 10) / 10.0).toString()

  /**
   * One step lighter. First the thread count measured clearly faster for the same network and
   * picture, if there is one: nothing is lost in quality. Then 224 to 192 px, then ultra to lite.
   * Fewer threads is slower, so the thread count never goes down here.
   */
  fun down(s: Setup, candidates: List<Setup>, timings: Map<Setup, Double>): Setup? {
    val mine = timings[s]
    if (mine != null) {
      candidates.filter { it.variant == s.variant && it.inputSize == s.inputSize && (timings[it] ?: Double.MAX_VALUE) < 0.9 * mine }
        .minByOrNull { timings.getValue(it) }?.let { return it }
    }
    if (s.inputSize > 192) s.copy(inputSize = 192).let { if (it in candidates) return it }
    if (s.variant == Variant.ULTRA) s.copy(variant = Variant.LITE).let { if (it in candidates) return it }
    return null
  }

  /**
   * One step richer (lite to ultra, then 192 to 224 px), if its time fits the budget as the phone
   * runs now: its measured time scaled by how the current set-up really runs against its own
   * measure (a warm phone is slower than when it was measured).
   */
  fun up(s: Setup, candidates: List<Setup>, timings: Map<Setup, Double>, budgetMs: Double, modelMsNow: Double): Setup? {
    val mine = timings[s] ?: return null
    val slowdown = modelMsNow / mine
    val richer = candidates.filter { richness(it) > richness(s) }.map { richness(it) }.minOrNull() ?: return null
    return candidates.filter { richness(it) == richer && (timings[it] ?: Double.MAX_VALUE) * slowdown <= budgetMs }.minByOrNull { it.threads }
  }
}

/**
 * Watches the real rate while the model runs, one call per second, and says when to change the
 * set-up. Pictures missed for a few seconds in a row: one step down. A long steady spell: one step
 * up, if the time measured for the richer set-up still fits; a step up that had to be taken back
 * doubles the wait before the next try, so that it does not swing.
 */
internal class Governor(
  private val candidates: List<Setup>,
  private val timings: Map<Setup, Double>,
  private val budgetMs: Double,
  start: Setup,
  /** Seconds in a row with pictures missed before a step down. */
  private val downAfter: Int = 3,
  /** Steady seconds before a step up. */
  private val upAfter: Int = 60,
  /** Seconds left out after a change: the new set-up settles. */
  private val settle: Int = 2,
) {
  var current = start
    private set
  private var bad = 0
  private var good = 0
  private var skip = settle
  private var wait = upAfter
  private var sinceUp = Int.MAX_VALUE

  /**
   * More than one in twenty of the camera's pictures were not read: 2 or more at 30 per second.
   * One picture of difference is the noise of counting on two threads. (A tenth was too loose: the
   * reference phone, warm, read 26.8 of 29.6 pictures per second and that did not count.)
   */
  private fun missed(camera: Int, read: Int) = (camera - read) * 20 > camera

  /**
   * `camera`: pictures the camera gave in the last second; `read`: pictures read; `modelMs`: the
   * model's time now. Returns the set-up to move to (it becomes [current]), or null to stay.
   */
  fun onSecond(camera: Int, read: Int, modelMs: Double): Setup? {
    if (skip > 0) { skip--; return null }
    if (sinceUp < Int.MAX_VALUE) sinceUp++
    if (missed(camera, read)) { bad++; good = 0 } else { good++; bad = 0 }
    val next = when {
      bad >= downAfter -> Chooser.down(current, candidates, timings)?.also {
        if (sinceUp <= wait) wait = minOf(wait * 2, upAfter * 16) // the last step up did not hold
        sinceUp = Int.MAX_VALUE
      }
      good >= wait -> Chooser.up(current, candidates, timings, budgetMs, modelMs)?.also { sinceUp = 0 }
      else -> null
    }
    if (bad >= downAfter) bad = 0
    if (good >= wait) good = 0
    if (next != null) { current = next; skip = settle }
    return next
  }
}

/** The choice as kept between two starts: "lite/192/2" and "lite/192/2=18.2;lite/192/4=14.9". Never the model. */
internal object SetupCodec {
  fun encode(s: Setup) = s.toString()
  fun decode(text: String?): Setup? {
    val p = text?.split("/") ?: return null
    if (p.size != 3) return null
    val variant = Variant.values().firstOrNull { it != Variant.AUTO && it.name.lowercase() == p[0] } ?: return null
    return Setup(variant, p[1].toIntOrNull() ?: return null, p[2].toIntOrNull() ?: return null)
  }
  fun encodeTimings(t: Map<Setup, Double>) = t.entries.joinToString(";") { "${encode(it.key)}=${it.value}" }
  fun decodeTimings(text: String?): Map<Setup, Double> {
    val out = LinkedHashMap<Setup, Double>()
    for (part in text.orEmpty().split(";")) {
      val s = decode(part.substringBefore("=")) ?: continue
      out[s] = part.substringAfter("=", "").toDoubleOrNull() ?: continue
    }
    return out
  }
}
