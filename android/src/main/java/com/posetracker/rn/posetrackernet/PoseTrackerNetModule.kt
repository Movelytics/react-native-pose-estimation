package com.posetracker.rn.posetrackernet

import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.posetracker.posetrackernet.PoseTrackerNet

/**
 * `NativeModules.PoseTrackerNetNative`. Its presence in the app binary is what the JavaScript
 * side tests to choose the native backend. The camera and the model live in the view
 * ([PoseTrackerNetCameraView]); events are sent on the device event emitter under the names of
 * [PoseTrackerNetEvents].
 */
internal class PoseTrackerNetModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = NAME

  override fun getConstants(): Map<String, Any> = mapOf(
    "platform" to "android",
    // The order of the keypoints in every pose event: checked against the SDK's own list in JavaScript.
    "keypointNames" to PoseTrackerNet.KEYPOINTS,
    "licenseNotice" to PoseTrackerNet.LICENSE_NOTICE,
    "attribution" to PoseTrackerNet.ATTRIBUTION,
    "events" to PoseTrackerNetEvents.ALL,
  )

  /** Forgets the set-up remembered on this phone: the next start measures the phone again. */
  @ReactMethod
  fun forgetSetup() {
    PoseTrackerNet.forgetSetup(reactApplicationContext)
  }

  // NativeEventEmitter calls these two; the events themselves need no bookkeeping here.
  @ReactMethod
  fun addListener(@Suppress("UNUSED_PARAMETER") eventName: String) = Unit

  @ReactMethod
  fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Double) = Unit

  companion object {
    const val NAME = "PoseTrackerNetNative"
  }
}

internal object PoseTrackerNetEvents {
  const val POSE = "PoseTrackerNetPose"
  const val SETUP = "PoseTrackerNetSetup"
  const val STATS = "PoseTrackerNetStats"
  const val ERROR = "PoseTrackerNetError"
  val ALL = listOf(POSE, SETUP, STATS, ERROR)
}
