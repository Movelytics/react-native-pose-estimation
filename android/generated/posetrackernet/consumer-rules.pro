# The interpreter API finds its implementation by reflection and calls it from native code.
-keep class org.tensorflow.lite.** { *; }
# Called from native code by name.
-keep class com.posetracker.posetrackernet.internal.XnnpackShim { *; }
