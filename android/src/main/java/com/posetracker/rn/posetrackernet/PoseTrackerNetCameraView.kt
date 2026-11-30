package com.posetracker.rn.posetrackernet

import android.view.View
import android.widget.FrameLayout
import androidx.camera.view.PreviewView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ThemedReactContext
import com.posetracker.posetrackernet.Config
import com.posetracker.posetrackernet.Facing
import com.posetracker.posetrackernet.Listener
import com.posetracker.posetrackernet.Pose
import com.posetracker.posetrackernet.PoseTrackerNet
import com.posetracker.posetrackernet.PoseTrackerNetException
import com.posetracker.posetrackernet.Setup
import com.posetracker.posetrackernet.SetupInfo
import com.posetracker.posetrackernet.Stats
import com.posetracker.posetrackernet.Variant

/** The `config` prop. A change of any field restarts the core. */
internal data class CoreConfig(
  val instanceId: Int,
  val apiKey: String,
  val apiBase: String,
  val variant: Variant,
  val facing: Facing,
) {
  companion object {
    fun from(map: ReadableMap): CoreConfig {
      fun text(key: String) = if (map.hasKey(key) && !map.isNull(key)) map.getString(key).orEmpty() else ""
      return CoreConfig(
        instanceId = if (map.hasKey("instanceId")) map.getInt("instanceId") else 0,
        apiKey = text("apiKey"),
        apiBase = text("apiBase").ifBlank { PoseTrackerNet.DEFAULT_API_BASE },
        variant = when (text("variant").lowercase()) {
          "lite" -> Variant.LITE
          "ultra", "full" -> Variant.ULTRA
          else -> Variant.AUTO
        },
        facing = if (text("facing").lowercase() == "back") Facing.BACK else Facing.FRONT,
      )
    }
  }
}

/**
 * Hosts the PoseTrackerNet core: its camera preview (cropped to fill the view, like the WebView
 * page), the skeleton over it, and the forwarding of its events to JavaScript.
 *
 * The view is the core's lifecycle owner: the camera runs while the view is attached, the app is
 * in the foreground and `paused` is false; it is released otherwise, and the model with it when
 * React drops the view.
 */
internal class PoseTrackerNetCameraView(private val reactContext: ThemedReactContext) :
  FrameLayout(reactContext), LifecycleOwner, LifecycleEventListener {

  private val registry = LifecycleRegistry(this)
  override val lifecycle: Lifecycle get() = registry

  private val preview = PreviewView(reactContext).apply { scaleType = PreviewView.ScaleType.FILL_CENTER }
  private val overlay = SkeletonOverlayView(reactContext)

  private var config: CoreConfig? = null
  private var paused = false
  private var hostResumed = true
  private var attached = false
  private var released = false
  private var session: Session? = null

  init {
    setBackgroundColor(0xFF000000.toInt())
    addView(preview, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    addView(overlay, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    registry.currentState = Lifecycle.State.CREATED
    reactContext.addLifecycleEventListener(this)
  }

  // ---- props (main thread; applyProps runs once after each batch)

  fun setConfig(next: CoreConfig?) { config = next }
  fun setPaused(next: Boolean) { paused = next }
  fun setDrawSkeleton(draw: Boolean) = overlay.setDraws(draw)
  fun setSkeleton(spec: SkeletonSpec?) = overlay.setSpec(spec)

  fun applyProps() = sync()

  /** React dropped the view: the camera and the model are released for good. */
  fun release() {
    if (released) return
    released = true
    reactContext.removeLifecycleEventListener(this)
    stopCore()
    registry.currentState = Lifecycle.State.DESTROYED
  }

  // ---- when the camera runs

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    attached = true
    sync()
  }

  override fun onDetachedFromWindow() {
    attached = false
    sync()
    super.onDetachedFromWindow()
  }

  override fun onHostResume() { hostResumed = true; sync() }
  override fun onHostPause() { hostResumed = false; sync() }
  override fun onHostDestroy() = release()

  private fun sync() {
    if (released) return
    registry.currentState = if (attached && hostResumed && !paused) Lifecycle.State.RESUMED else Lifecycle.State.CREATED
    val wanted = config
    val running = session
    if (wanted == null) {
      stopCore()
    } else if (attached && (running == null || running.config != wanted)) {
      stopCore()
      session = Session(wanted).also { it.start() }
    }
  }

  private fun stopCore() {
    session?.stop()
    session = null
    overlay.clear()
  }

  /** One start of the core, for one value of the `config` prop. */
  private inner class Session(val config: CoreConfig) : Listener {
    private val net = PoseTrackerNet.create(
      reactContext.applicationContext,
      Config(apiKey = config.apiKey, apiBase = config.apiBase, variant = config.variant, facing = config.facing),
    )
    @Volatile private var live = true

    fun start() {
      net.listener = this
      net.start(this@PoseTrackerNetCameraView, preview.surfaceProvider)
    }

    fun stop() {
      live = false
      net.listener = null
      net.stop()
    }

    private fun event() = Arguments.createMap().apply { putInt("id", config.instanceId) }

    // The core's own thread, for every camera picture.
    override fun onPose(pose: Pose) {
      if (!live) return
      overlay.show(pose)
      val k = Arguments.createArray()
      for (p in pose.keypoints) {
        k.pushDouble(p.x.toDouble())
        k.pushDouble(p.y.toDouble())
        k.pushDouble(p.score.toDouble())
      }
      emit(PoseTrackerNetEvents.POSE, event().apply {
        putArray("k", k)                               // x, y, score of the 39 keypoints, in picture pixels
        putInt("w", pose.width)
        putInt("h", pose.height)
        putBoolean("mirrored", pose.mirrored)
        putDouble("inferenceMs", pose.inferenceMs.toDouble())
        putDouble("timestampMs", System.currentTimeMillis().toDouble())
        putInt("viewWidth", width)                     // the preview is cropped to fill this size
        putInt("viewHeight", height)
      })
    }

    override fun onSetup(info: SetupInfo) {
      if (!live) return
      val timings = Arguments.createMap()
      for ((setup, ms) in info.timingsMs) if (ms.isFinite()) timings.putDouble(setup.toString(), ms)
      val body = event().apply {
        putMap("setup", setupMap(info.setup))
        putString("reason", info.reason)
        putMap("timingsMs", timings)
      }
      net.modelInfo?.let { model ->
        body.putMap("model", Arguments.createMap().apply {
          putString("name", model.name)
          putString("version", model.version)
          putString("variant", model.variant.name.lowercase())
          putInt("inputSize", model.inputSize)
          putInt("threads", model.threads)
          putString("licenseNotice", model.licenseNotice)
          putString("attribution", model.attribution)
          putString("licenseUrl", model.licenseUrl)
        })
      }
      emit(PoseTrackerNetEvents.SETUP, body)
    }

    override fun onStats(stats: Stats) {
      if (!live) return
      emit(PoseTrackerNetEvents.STATS, event().apply {
        putDouble("picturesPerSecond", stats.picturesPerSecond.toDouble())
        putDouble("cameraPicturesPerSecond", stats.cameraPicturesPerSecond.toDouble())
        putDouble("modelMs", stats.modelMs.toDouble())
        putMap("setup", setupMap(stats.setup))
      })
    }

    // The core has stopped by itself.
    override fun onError(error: PoseTrackerNetException) {
      if (!live) return
      live = false
      overlay.clear()
      emit(PoseTrackerNetEvents.ERROR, event().apply {
        putString("kind", when (error) {
          is PoseTrackerNetException.ApiKeyMissing -> "ApiKeyMissing"
          is PoseTrackerNetException.ApiKeyRefused -> "ApiKeyRefused"
          is PoseTrackerNetException.Network -> "Network"
          is PoseTrackerNetException.Server -> "Server"
          is PoseTrackerNetException.ModelFile -> "ModelFile"
          is PoseTrackerNetException.Engine -> "Engine"
          is PoseTrackerNetException.Camera -> "Camera"
        })
        putString("message", error.message ?: error.javaClass.simpleName)
        if (error is PoseTrackerNetException.Server) putInt("status", error.status)
      })
    }

    private fun setupMap(setup: Setup): WritableMap = Arguments.createMap().apply {
      putString("variant", setup.variant.name.lowercase())
      putInt("inputSize", setup.inputSize)
      putInt("threads", setup.threads)
    }
  }

  private fun emit(name: String, body: WritableMap) {
    if (!reactContext.hasActiveReactInstance()) return
    reactContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(name, body)
  }

  // ---- layout: React Native lays this view out but does not run Android's layout pass for
  // children added natively (the preview adds its surface after the camera opens).

  private val measureAndLayout = Runnable {
    measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY))
    layout(left, top, right, bottom)
  }

  override fun requestLayout() {
    super.requestLayout()
    @Suppress("UNNECESSARY_SAFE_CALL") // called by the super constructor, before the field exists
    measureAndLayout?.let { post(it) }
  }

  override fun onViewAdded(child: View?) {
    super.onViewAdded(child)
    requestLayout()
  }
}
