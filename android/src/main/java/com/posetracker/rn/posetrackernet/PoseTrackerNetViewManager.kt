package com.posetracker.rn.posetrackernet

import com.facebook.react.bridge.ReadableMap
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

/**
 * `PoseTrackerNetNativeView`: the camera preview of the PoseTrackerNet core with the skeleton
 * drawn over it. Props:
 * - `config` `{ instanceId, apiKey, apiBase, variant: 'auto'|'lite'|'ultra', facing: 'front'|'back' }`:
 *   a change restarts the core (the model is fetched again, as a WebView reload does);
 * - `drawSkeleton` (default true) and `skeleton` (lines, points, colours: see [SkeletonSpec]);
 * - `paused`: releases the camera, keeps the model.
 */
internal class PoseTrackerNetViewManager : SimpleViewManager<PoseTrackerNetCameraView>() {
  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext) = PoseTrackerNetCameraView(context)

  @ReactProp(name = "config")
  fun setConfig(view: PoseTrackerNetCameraView, config: ReadableMap?) {
    view.setConfig(config?.let(CoreConfig::from))
  }

  @ReactProp(name = "drawSkeleton", defaultBoolean = true)
  fun setDrawSkeleton(view: PoseTrackerNetCameraView, draw: Boolean) {
    view.setDrawSkeleton(draw)
  }

  @ReactProp(name = "skeleton")
  fun setSkeleton(view: PoseTrackerNetCameraView, skeleton: ReadableMap?) {
    view.setSkeleton(skeleton?.let { SkeletonSpec.from(it, view.resources.displayMetrics.density) })
  }

  @ReactProp(name = "paused", defaultBoolean = false)
  fun setPaused(view: PoseTrackerNetCameraView, paused: Boolean) {
    view.setPaused(paused)
  }

  override fun onAfterUpdateTransaction(view: PoseTrackerNetCameraView) {
    super.onAfterUpdateTransaction(view)
    view.applyProps()
  }

  override fun onDropViewInstance(view: PoseTrackerNetCameraView) {
    super.onDropViewInstance(view)
    view.release()
  }

  companion object {
    const val NAME = "PoseTrackerNetNativeView"
  }
}
