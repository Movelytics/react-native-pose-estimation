package com.posetracker.posetrackernet.internal

import com.posetracker.posetrackernet.core.Square
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Camera frame -> model input, in one pass: rotate upright, take the square asked for (black where
 * it leaves the picture), nearest-neighbour resize to [size] x [size], RGB, x / 127.5 - 1.
 *
 * Only the source pixels that end up in the tensor are read, straight from the camera's buffer
 * (no copy of the frame). Their positions depend only on the frame geometry and the square, so
 * they are computed when one of them changes and reused otherwise (whole picture: once); the black
 * padding is written at the same time. Pixels are visited in the order they sit in the camera
 * buffer: with a rotated sensor, walking in tensor order jumps several rows of the frame at every
 * pixel and each read misses the CPU cache.
 */
internal class Preprocessor(val size: Int) {
  /** [1, size, size, 3] in [-1, 1], rewritten by every call. */
  val tensor = FloatArray(size * size * 3)

  private val normalized = FloatArray(256) { it / 127.5f - 1f }

  // For each tensor pixel that is not padding: its index in the tensor, and its column and row
  // in the sensor buffer. Sorted by row, then column, of the sensor buffer.
  private val target = IntArray(size * size)
  private val sourceX = IntArray(size * size)
  private val sourceY = IntArray(size * size)
  private var mapped = 0
  private var mappedWidth = 0
  private var mappedHeight = 0
  private var mappedRotation = -1
  private val mappedSquare = Square()

  // Scratch of map(): per tensor column / row, the upright pixel it reads (-1: outside the picture);
  // then per sensor row / column read, its position and what it adds to the tensor index.
  private val uprightX = IntArray(size)
  private val uprightY = IntArray(size)
  private val outerY = IntArray(size)
  private val outerTarget = IntArray(size)
  private val innerX = IntArray(size)
  private val innerTarget = IntArray(size)

  /** `rotation` is the clockwise rotation (0, 90, 180, 270) that makes the buffer upright; `square` is in upright pixels. */
  private fun map(width: Int, height: Int, rotation: Int, square: Square) {
    if (width == mappedWidth && height == mappedHeight && rotation == mappedRotation &&
      square.x == mappedSquare.x && square.y == mappedSquare.y && square.side == mappedSquare.side
    ) return
    val swapped = rotation == 90 || rotation == 270
    val uprightWidth = if (swapped) height else width
    val uprightHeight = if (swapped) width else height
    val step = square.side / size
    for (i in 0 until size) {
      // The middle of each tensor pixel, as the reference module samples.
      val ux = Math.floor(square.x + (i + 0.5) * step).toInt()
      val uy = Math.floor(square.y + (i + 0.5) * step).toInt()
      uprightX[i] = if (ux in 0 until uprightWidth) ux else -1
      uprightY[i] = if (uy in 0 until uprightHeight) uy else -1
    }
    // Sensor rows follow the tensor rows (0, 180) or its columns (90, 270), forwards or backwards.
    val rowsOuter = !swapped
    val outerBackwards = rotation == 90 || rotation == 180
    val innerBackwards = rotation == 180 || rotation == 270
    var outer = 0
    var inner = 0
    for (n in 0 until size) {
      val o = if (outerBackwards) size - 1 - n else n
      val uo = if (rowsOuter) uprightY[o] else uprightX[o]
      if (uo >= 0) {
        outerY[outer] = when (rotation) { 90 -> height - 1 - uo; 180 -> height - 1 - uo; else -> uo }
        outerTarget[outer++] = if (rowsOuter) o * size * 3 else o * 3
      }
      val i = if (innerBackwards) size - 1 - n else n
      val ui = if (rowsOuter) uprightX[i] else uprightY[i]
      if (ui >= 0) {
        innerX[inner] = when (rotation) { 180 -> width - 1 - ui; 270 -> width - 1 - ui; else -> ui }
        innerTarget[inner++] = if (rowsOuter) i * 3 else i * size * 3
      }
    }
    tensor.fill(-1f) // black
    var n = 0
    for (a in 0 until outer) {
      val row = outerY[a]
      val base = outerTarget[a]
      for (b in 0 until inner) {
        sourceX[n] = innerX[b]
        sourceY[n] = row
        target[n++] = base + innerTarget[b]
      }
    }
    mapped = n
    mappedWidth = width
    mappedHeight = height
    mappedRotation = rotation
    mappedSquare.x = square.x; mappedSquare.y = square.y; mappedSquare.side = square.side
  }

  /** `rgba`: 4 bytes per pixel, R first; its position is not used. */
  fun fromRgba(rgba: ByteBuffer, width: Int, height: Int, rowStride: Int, rotation: Int, square: Square) {
    map(width, height, rotation, square)
    rgba.order(ByteOrder.LITTLE_ENDIAN)
    val out = tensor
    val lut = normalized
    for (i in 0 until mapped) {
      val pixel = rgba.getInt(sourceY[i] * rowStride + sourceX[i] * 4) // one read: A B G R
      val j = target[i]
      out[j] = lut[pixel and 0xff]
      out[j + 1] = lut[pixel shr 8 and 0xff]
      out[j + 2] = lut[pixel shr 16 and 0xff]
    }
  }
}
