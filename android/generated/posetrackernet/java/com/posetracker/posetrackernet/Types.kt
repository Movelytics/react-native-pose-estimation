package com.posetracker.posetrackernet

import com.posetracker.posetrackernet.core.Model

/** The two networks: [LITE] holds the camera's rate on low-end phones, [ULTRA] is more precise and heavier. */
enum class Variant { AUTO, LITE, ULTRA }

enum class Facing { FRONT, BACK }

/**
 * What the SDK needs to start.
 *
 * @param apiKey your PoseTracker API key. Required: the model is delivered by the PoseTracker API
 *   at every start, to a valid key. There is no offline mode and no embedded model.
 * @param apiBase address of the PoseTracker API.
 * @param variant the network. [Variant.AUTO]: the SDK measures the phone and chooses.
 * @param threads CPU threads given to the model: 2 or 4, or [AUTO].
 * @param inputSize side of the picture given to the model: 192 or 224 px, or [AUTO]. 224 places
 *   small joints better and costs about a third more time.
 * @param facing which camera.
 * @param rememberSetup keep the set-up chosen on this phone for the next start (the choice and the
 *   timings only, never the model). False: measure again at every start.
 */
class Config(
  val apiKey: String,
  val apiBase: String = PoseTrackerNet.DEFAULT_API_BASE,
  val variant: Variant = Variant.AUTO,
  val threads: Int = AUTO,
  val inputSize: Int = AUTO,
  val facing: Facing = Facing.FRONT,
  val rememberSetup: Boolean = true,
) {
  init {
    require(threads == AUTO || threads in 1..8) { "threads: AUTO or 1 to 8" }
    require(inputSize == AUTO || inputSize == 192 || inputSize == 224) { "inputSize: AUTO, 192 or 224" }
  }

  companion object {
    /** For [threads] and [inputSize]: let the SDK choose. */
    const val AUTO = 0
  }
}

/** How the model runs: which network, the side of its input picture in pixels, and on how many threads. */
data class Setup(val variant: Variant, val inputSize: Int, val threads: Int) {
  override fun toString() = "${variant.name.lowercase()}/$inputSize/$threads"
}

/**
 * The set-up in use and why.
 *
 * @param reason one sentence, for logs and bug reports.
 * @param timingsMs the model's time alone on this phone for each set-up measured, in milliseconds
 *   (empty when the set-up was forced).
 */
class SetupInfo(val setup: Setup, val reason: String, val timingsMs: Map<Setup, Double>)

/**
 * One keypoint. [x] and [y] are in pixels of the upright camera picture ([Pose.width] x
 * [Pose.height]), not mirrored: x grows to the right of the picture, y downwards. [score] is the
 * model's confidence, 0.7 to 1 for a keypoint to show, and exactly 0 for a keypoint that is not
 * shown (its x and y then mean nothing). Nothing is given under 0.7.
 */
data class Keypoint(val name: String, val x: Float, val y: Float, val score: Float)

/**
 * The pose read on one camera picture.
 *
 * @param keypoints always 39 entries, in the order of [PoseTrackerNet.KEYPOINTS]: the 17 usual
 *   points first, then the 22 points this model adds.
 * @param score mean score of the keypoints shown, 0 when none is.
 * @param timestampNs the camera's time of the picture, in nanoseconds.
 * @param inferenceMs time the model took on this picture.
 * @param width width of the upright camera picture, in pixels.
 * @param height height of the upright camera picture, in pixels.
 * @param mirrored true with the front camera, whose preview is shown mirrored: draw at
 *   `width - x` over such a preview.
 */
class Pose(
  val keypoints: List<Keypoint>,
  val score: Float,
  val timestampNs: Long,
  val inferenceMs: Float,
  val width: Int,
  val height: Int,
  val mirrored: Boolean,
) {
  /** The same keypoints with x and y in 0..1 of the picture (x / width, y / height). */
  fun normalized(): List<Keypoint> = keypoints.map { Keypoint(it.name, it.x / width, it.y / height, it.score) }
}

/** The model in use. Show [attribution] where your app credits its parts. */
class ModelInfo(
  val name: String,
  val version: String,
  val variant: Variant,
  val inputSize: Int,
  val threads: Int,
  val licenseNotice: String,
  val attribution: String,
  val licenseUrl: String,
)

/** Once a second while running. */
class Stats(
  /** Pictures read per second. */
  val picturesPerSecond: Float,
  /** Pictures the camera gave per second. */
  val cameraPicturesPerSecond: Float,
  /** Median time of the model on a picture, in milliseconds. */
  val modelMs: Float,
  val setup: Setup,
)

interface Listener {
  /** Every camera picture read. Called on the SDK's own thread: return quickly, post to your UI thread to draw. */
  fun onPose(pose: Pose)
  /** The model is loaded, or the set-up has changed. Main thread. */
  fun onSetup(info: SetupInfo) {}
  /** Main thread. */
  fun onStats(stats: Stats) {}
  /** The SDK has stopped. Main thread. */
  fun onError(error: PoseTrackerNetException)
}

/** Everything the SDK reports through [Listener.onError]. */
sealed class PoseTrackerNetException(message: String, cause: Throwable? = null) : Exception(message, cause) {
  /** [Config.apiKey] is empty. */
  class ApiKeyMissing : PoseTrackerNetException("PoseTrackerNet needs a PoseTracker API key")
  /** The API refused the key (unknown or blocked). */
  class ApiKeyRefused(message: String) : PoseTrackerNetException("The PoseTracker API refused the API key: $message")
  /** The API or the model file could not be reached: the SDK needs the internet at every start. */
  class Network(cause: Throwable) : PoseTrackerNetException("The PoseTracker API could not be reached: ${cause.message}", cause)
  /** The API answered with an error other than a refused key. */
  class Server(val status: Int, message: String) : PoseTrackerNetException("The PoseTracker API answered $status: $message")
  /** The file received is not the model expected (damaged, or not for this key). */
  class ModelFile(message: String, cause: Throwable? = null) : PoseTrackerNetException(message, cause)
  /** The model could not be loaded or run on this phone. */
  class Engine(cause: Throwable) : PoseTrackerNetException("The model could not be run: ${cause.message}", cause)
  /** The camera could not be opened (permission not granted, no such camera). */
  class Camera(cause: Throwable) : PoseTrackerNetException("The camera could not be started: ${cause.message}", cause)
}

/** The public keypoint contract, fixed in code. */
internal object Contract {
  val KEYPOINTS: List<String> = Model.ORDER.map { Model.KEYPOINTS[it] }
  private val publicIndex = IntArray(Model.N).also { for ((to, from) in Model.ORDER.withIndex()) it[from] = to }
  val EDGES: List<Pair<Int, Int>> = Model.EDGES.map { (a, b) -> publicIndex[a] to publicIndex[b] }
  val SKELETON: List<Pair<Int, Int>> = Model.SKELETON_LINES.map { (a, b) -> KEYPOINTS.indexOf(a) to KEYPOINTS.indexOf(b) }
}
