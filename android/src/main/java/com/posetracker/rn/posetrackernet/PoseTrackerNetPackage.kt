package com.posetracker.rn.posetrackernet

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

/**
 * The PoseTrackerNet native backend of the PoseTracker React Native SDK: one module
 * (`PoseTrackerNetNative`) and one view (`PoseTrackerNetNativeView`). Autolinked.
 */
class PoseTrackerNetPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(PoseTrackerNetModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    listOf(PoseTrackerNetViewManager())
}
