package com.posetracker.posetrackernet.internal

import org.tensorflow.lite.Delegate

/** The runtime's XNNPACK delegate with an explicit thread count (src/main/cpp/xnnpack_shim.c says why). */
internal class XnnpackShim(threads: Int) : Delegate, AutoCloseable {
  private var handle = create(threads)

  init {
    check(handle != 0L) { "The runtime library does not export the XNNPACK delegate functions" }
  }

  override fun getNativeHandle() = handle

  override fun close() {
    if (handle != 0L) delete(handle)
    handle = 0
  }

  private companion object {
    init {
      System.loadLibrary("tensorflowlite_jni")
      System.loadLibrary("posetrackernet_xnnpack_shim")
    }

    @JvmStatic external fun create(threads: Int): Long
    @JvmStatic external fun delete(handle: Long)
  }
}
