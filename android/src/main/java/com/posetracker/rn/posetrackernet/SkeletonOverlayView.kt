package com.posetracker.rn.posetrackernet

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.view.View
import com.facebook.react.bridge.ReadableMap
import com.posetracker.posetrackernet.Pose
import com.posetracker.posetrackernet.PoseTrackerNet

/**
 * What to draw, resolved in JavaScript from the SDK's skeleton definition (the model's own
 * skeleton by default, or the app's custom one): index pairs for the lines, the indices of the
 * keypoints that get a circle, colours as ARGB integers, sizes in device pixels.
 */
internal class SkeletonSpec(
  val lines: IntArray,
  val points: BooleanArray,
  val lineColor: Int,
  val lineWidth: Float,
  val fillColor: Int,
  val strokeColor: Int,
  val strokeWidth: Float,
  val radius: Float,
) {
  companion object {
    private const val NAVY = 0xFF010A73.toInt()
    private const val GOLD = 0xFFFFC300.toInt()
    private const val N = 39

    /** PoseTracker's skeleton for this model, in the SDK's default colours and sizes. */
    fun default(density: Float): SkeletonSpec {
      val lines = IntArray(PoseTrackerNet.SKELETON.size * 2)
      for ((i, pair) in PoseTrackerNet.SKELETON.withIndex()) {
        lines[2 * i] = pair.first
        lines[2 * i + 1] = pair.second
      }
      return SkeletonSpec(lines, BooleanArray(N) { true }, NAVY, 4f * density, NAVY, GOLD, 4f * density, 8f * density)
    }

    fun from(map: ReadableMap, density: Float): SkeletonSpec {
      val fallback = default(density)
      val lines = map.getArray("lines")?.let { array ->
        val pairs = IntArray(array.size() - array.size() % 2) { array.getInt(it) }
        if (pairs.all { it in 0 until N }) pairs else null
      } ?: fallback.lines
      val points = map.getArray("points")?.let { array ->
        BooleanArray(N).also { shown -> for (i in 0 until array.size()) array.getInt(i).let { if (it in 0 until N) shown[it] = true } }
      } ?: fallback.points
      fun color(key: String, other: Int) = if (map.hasKey(key) && !map.isNull(key)) map.getDouble(key).toLong().toInt() else other
      fun size(key: String, other: Float) = if (map.hasKey(key) && !map.isNull(key)) map.getDouble(key).toFloat() * density else other
      return SkeletonSpec(
        lines, points,
        color("lineColor", fallback.lineColor), size("lineWidth", fallback.lineWidth),
        color("fillColor", fallback.fillColor), color("strokeColor", fallback.strokeColor),
        size("strokeWidth", fallback.strokeWidth), size("radius", fallback.radius),
      )
    }
  }
}

/**
 * Draws the last pose over the preview. The preview fills the view and is cropped
 * (FILL_CENTER, the WebView page's `object-fit: cover`), mirrored with the front camera: the
 * overlay places the keypoints the same way.
 */
internal class SkeletonOverlayView(context: Context) : View(context) {
  private class Frame(val k: FloatArray, val width: Int, val height: Int, val mirrored: Boolean)

  private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.BUTT }
  private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }

  @Volatile private var frame: Frame? = null
  @Volatile private var spec: SkeletonSpec = SkeletonSpec.default(resources.displayMetrics.density)
  @Volatile private var draws = true

  /** Called on the core's thread for every picture. */
  fun show(pose: Pose) {
    if (!draws) return
    val k = FloatArray(3 * pose.keypoints.size)
    for ((i, p) in pose.keypoints.withIndex()) {
      k[3 * i] = p.x
      k[3 * i + 1] = p.y
      k[3 * i + 2] = p.score
    }
    frame = Frame(k, pose.width, pose.height, pose.mirrored)
    postInvalidateOnAnimation()
  }

  fun clear() {
    frame = null
    postInvalidateOnAnimation()
  }

  fun setSpec(next: SkeletonSpec?) {
    spec = next ?: SkeletonSpec.default(resources.displayMetrics.density)
    postInvalidateOnAnimation()
  }

  fun setDraws(on: Boolean) {
    draws = on
    if (!on) frame = null
    postInvalidateOnAnimation()
  }

  override fun onDraw(canvas: Canvas) {
    val f = frame ?: return
    val s = spec
    if (!draws || f.width <= 0 || f.height <= 0 || width <= 0 || height <= 0) return
    val n = f.k.size / 3
    val scale = maxOf(width.toFloat() / f.width, height.toFloat() / f.height)
    val left = (width - f.width * scale) / 2
    val top = (height - f.height * scale) / 2
    fun x(i: Int) = left + (if (f.mirrored) f.width - f.k[3 * i] else f.k[3 * i]) * scale
    fun y(i: Int) = top + f.k[3 * i + 1] * scale
    fun shown(i: Int) = i < n && f.k[3 * i + 2] > 0f

    line.color = s.lineColor
    line.strokeWidth = s.lineWidth
    var i = 0
    while (i + 1 < s.lines.size) {
      val a = s.lines[i]
      val b = s.lines[i + 1]
      if (shown(a) && shown(b)) canvas.drawLine(x(a), y(a), x(b), y(b), line)
      i += 2
    }
    fill.color = s.fillColor
    stroke.color = s.strokeColor
    stroke.strokeWidth = s.strokeWidth
    for (j in 0 until n) {
      if (j >= s.points.size || !s.points[j] || !shown(j)) continue
      canvas.drawCircle(x(j), y(j), s.radius, fill)
      if (s.strokeWidth > 0f) canvas.drawCircle(x(j), y(j), s.radius, stroke)
    }
  }
}
