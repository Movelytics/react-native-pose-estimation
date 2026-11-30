package com.posetracker.posetrackernet

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.TotalCaptureResult
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import android.util.Range
import android.util.Size
import androidx.annotation.MainThread
import androidx.annotation.OptIn
import androidx.camera.camera2.interop.Camera2Interop
import androidx.camera.camera2.interop.ExperimentalCamera2Interop
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import com.posetracker.posetrackernet.core.Chooser
import com.posetracker.posetrackernet.core.DeliveredModel
import com.posetracker.posetrackernet.core.Governor
import com.posetracker.posetrackernet.core.Model
import com.posetracker.posetrackernet.core.ModelClient
import com.posetracker.posetrackernet.core.PoseReader
import com.posetracker.posetrackernet.core.SetupCodec
import com.posetracker.posetrackernet.internal.PoseEngine
import com.posetracker.posetrackernet.internal.Preprocessor
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * PoseTrackerNet on the phone's CPU, at the camera's rate: camera, model, and the 39 keypoints of
 * one person for every camera picture.
 *
 * ```
 * val net = PoseTrackerNet.create(context, Config(apiKey = "..."))
 * net.listener = object : Listener {
 *   override fun onPose(pose: Pose) { ... }                       // SDK thread
 *   override fun onError(error: PoseTrackerNetException) { ... }  // main thread
 * }
 * net.start(lifecycleOwner, previewView.surfaceProvider)          // needs the CAMERA permission
 * ```
 *
 * The model is fetched from the PoseTracker API with your API key at every start and lives in
 * memory only: the internet is required, there is no offline mode.
 */
class PoseTrackerNet private constructor(private val context: Context, private val config: Config) {
  /** Set it before [start]. */
  @Volatile var listener: Listener? = null

  /** The model in use; null until it is loaded. */
  @Volatile var modelInfo: ModelInfo? = null
    private set

  /** The set-up in use and why; null until the model is loaded. */
  @Volatile var setupInfo: SetupInfo? = null
    private set

  private val main = Handler(Looper.getMainLooper())
  private var run: Run? = null

  /**
   * Fetches the model, chooses the set-up, then opens the camera and reads every picture until
   * [stop] or until `owner` is destroyed. The camera follows the owner's lifecycle (it is released
   * while the owner is stopped).
   *
   * @param preview where to show the camera, usually `PreviewView.surfaceProvider`; null for none.
   */
  @MainThread
  fun start(owner: LifecycleOwner, preview: Preview.SurfaceProvider? = null) {
    stop()
    run = Run(owner, preview).also { it.start() }
  }

  /** Releases the camera and the model. */
  @MainThread
  fun stop() {
    run?.stop()
    run = null
  }

  /** One start-to-stop session. The worker thread loads the model, runs it and closes it. */
  private inner class Run(private val owner: LifecycleOwner, private val surface: Preview.SurfaceProvider?) {
    private val worker = Executors.newSingleThreadExecutor { Thread(it, "posetrackernet") }
    private val stopped = AtomicBoolean(false)
    private val cameraFrames = AtomicInteger(0)
    private val models = HashMap<Variant, DeliveredModel>()
    private val reader = PoseReader()
    private var engine: PoseEngine? = null
    private var preprocessor = Preprocessor(192)
    private var candidates = emptyList<Setup>()
    private var timings: Map<Setup, Double> = emptyMap()
    private var governor: Governor? = null
    private var provider: ProcessCameraProvider? = null
    private var useCases = emptyArray<androidx.camera.core.UseCase>()
    private val onDestroy = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_DESTROY) this@PoseTrackerNet.stop() }

    // the current second
    private var windowStart = 0L
    private var cameraAtStart = 0
    private var read = 0
    private val times = FloatArray(128)

    fun start() {
      owner.lifecycle.addObserver(onDestroy)
      worker.execute {
        try {
          load()
          if (context.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            throw PoseTrackerNetException.Camera(SecurityException("the CAMERA permission is not granted"))
          }
          val p = try { ProcessCameraProvider.getInstance(context).get() } catch (e: Exception) { throw PoseTrackerNetException.Camera(e) }
          main.post { bindCamera(p) }
        } catch (e: Throwable) {
          fail(e)
        }
      }
    }

    fun stop() {
      if (!stopped.compareAndSet(false, true)) return
      owner.lifecycle.removeObserver(onDestroy)
      (useCases.getOrNull(1) as? ImageAnalysis)?.clearAnalyzer()
      provider?.unbind(*useCases) // ours only: the app may have its own use cases
      worker.execute {
        engine?.close()
        engine = null
        models.clear() // the decrypted model goes with the session
      }
      worker.shutdown()
    }

    private fun fail(error: Throwable) {
      if (stopped.get()) return
      val typed = error as? PoseTrackerNetException ?: PoseTrackerNetException.Engine(error)
      main.post {
        if (run === this) this@PoseTrackerNet.stop() else stop()
        listener?.onError(typed)
      }
    }

    // ---- the model and its set-up (worker thread)

    private fun load() {
      candidates = Chooser.candidates(
        config.variant.takeIf { it != Variant.AUTO }, config.inputSize.takeIf { it != Config.AUTO }, config.threads.takeIf { it != Config.AUTO },
      )
      for (variant in candidates.map { it.variant }.distinct()) {
        models[variant] = ModelClient.fetch(config.apiBase, config.apiKey, variant.name.lowercase()) { Base64.decode(it, Base64.DEFAULT) }
      }
      val budget = Model.FRAME_MS * Chooser.MARGIN
      val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val version = models.values.first().version
      val kept = if (config.rememberSetup && prefs.getString("version", null) == version) SetupCodec.decode(prefs.getString("setup", null)) else null
      val reason: String
      val setup: Setup
      if (candidates.size == 1) {
        setup = candidates[0]
        reason = "set by the app"
      } else if (kept != null && kept in candidates) {
        setup = kept
        timings = SetupCodec.decodeTimings(prefs.getString("timings", null))
        reason = "remembered from an earlier start on this phone"
      } else {
        timings = Chooser.measure(candidates, budget, MEASURE_LIMIT_MS, { System.nanoTime() / 1e6 }, ::timeOf)
        val choice = Chooser.pick(candidates, timings, budget)
        setup = choice.setup
        reason = choice.reason
      }
      if (candidates.size > 1) governor = Governor(candidates, timings, budget, setup)
      open(setup, reason)
    }

    /** The model alone on a blank picture: the median of a few runs, in milliseconds. A set-up that does not load never fits. */
    private fun timeOf(setup: Setup): Double = try {
      PoseEngine(models.getValue(setup.variant).bytes, setup.threads, setup.inputSize).use { e ->
        val blank = FloatArray(setup.inputSize * setup.inputSize * 3)
        repeat(MEASURE_WARMUP) { e.run(blank) }
        DoubleArray(MEASURE_RUNS) { val t = System.nanoTime(); e.run(blank); (System.nanoTime() - t) / 1e6 }.sorted()[MEASURE_RUNS / 2]
      }
    } catch (e: Throwable) {
      Log.w(TAG, "$setup does not load on this phone: $e")
      Double.POSITIVE_INFINITY
    }

    private fun open(setup: Setup, reason: String) {
      engine?.close()
      engine = null
      val model = models.getValue(setup.variant)
      val opened = PoseEngine(model.bytes, setup.threads, setup.inputSize)
      preprocessor = Preprocessor(setup.inputSize)
      repeat(3) { opened.run(preprocessor.tensor) } // the first runs are slow: not on a camera picture
      engine = opened
      windowStart = 0
      val info = SetupInfo(setup, reason, timings)
      modelInfo = ModelInfo(model.name, model.version, setup.variant, setup.inputSize, setup.threads, model.licenseNotice, model.attribution, model.licenseUrl)
      setupInfo = info
      if (config.rememberSetup && candidates.size > 1) {
        // The choice and the timings only. Never the model, never the key.
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
          .putString("version", model.version).putString("setup", SetupCodec.encode(setup)).putString("timings", SetupCodec.encodeTimings(timings)).apply()
      }
      main.post { if (!stopped.get()) listener?.onSetup(info) }
    }

    // ---- the camera

    @OptIn(ExperimentalCamera2Interop::class)
    private fun bindCamera(p: ProcessCameraProvider) {
      if (stopped.get()) return
      try {
        val vga = ResolutionSelector.Builder()
          .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
          .setResolutionStrategy(ResolutionStrategy(Size(640, 480), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
          .build()
        val builder = ImageAnalysis.Builder()
          .setResolutionSelector(vga)
          // Pictures that arrive while one is being read are dropped (and counted as missed).
          .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
          .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
        Camera2Interop.Extender(builder)
          // A fixed 30 pictures per second, so the rate does not follow the room's light.
          .setCaptureRequestOption(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, Range(30, 30))
          // Counts every picture the camera delivers, read or not.
          .setSessionCaptureCallback(object : CameraCaptureSession.CaptureCallback() {
            override fun onCaptureCompleted(session: CameraCaptureSession, request: CaptureRequest, result: TotalCaptureResult) {
              cameraFrames.incrementAndGet()
            }
          })
        val analysis = builder.build()
        analysis.setAnalyzer(worker) { image ->
          try {
            analyze(image)
          } catch (e: Throwable) {
            image.close()
            fail(e)
          }
        }
        val preview = Preview.Builder()
          .setResolutionSelector(ResolutionSelector.Builder().setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY).build())
          .build()
        surface?.let { preview.surfaceProvider = it }
        val selector = if (config.facing == Facing.FRONT) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA
        provider = p
        useCases = arrayOf(preview, analysis)
        p.bindToLifecycle(owner, selector, preview, analysis)
      } catch (e: Throwable) {
        fail(PoseTrackerNetException.Camera(e))
      }
    }

    // ---- one camera picture (worker thread)

    private fun analyze(image: ImageProxy) {
      val engine = engine
      if (stopped.get() || engine == null) return image.close()
      val now = System.nanoTime()
      val rotation = image.imageInfo.rotationDegrees
      val swapped = rotation == 90 || rotation == 270
      val width = if (swapped) image.height else image.width
      val height = if (swapped) image.width else image.height
      val square = reader.nextSquare(width, height)
      val plane = image.planes[0]
      preprocessor.fromRgba(plane.buffer, image.width, image.height, plane.rowStride, rotation, square)
      val timestamp = image.imageInfo.timestamp
      image.close() // gives the buffer back to the camera before the model runs
      val t = System.nanoTime()
      engine.run(preprocessor.tensor)
      val modelMs = (System.nanoTime() - t) / 1e6f
      val k = reader.read(engine.outputA, engine.outputB, width, height, now / 1e6)

      var sum = 0f
      var shown = 0
      val keypoints = ArrayList<Keypoint>(Model.N)
      for (i in 0 until Model.N) {
        val score = k[3 * i + 2].toFloat()
        if (score > 0f) { sum += score; shown++ }
        keypoints.add(Keypoint(KEYPOINTS[i], k[3 * i].toFloat(), k[3 * i + 1].toFloat(), score))
      }
      listener?.onPose(Pose(keypoints, if (shown > 0) sum / shown else 0f, timestamp, modelMs, width, height, config.facing == Facing.FRONT))
      second(now, modelMs)
    }

    /** Once a second: the real rate, to the app and to the governor. */
    private fun second(now: Long, modelMs: Float) {
      if (windowStart == 0L) { // the first picture, or the first after a change: it opens the second
        windowStart = now; cameraAtStart = cameraFrames.get(); read = 0
        return
      }
      times[read % times.size] = modelMs
      read++
      val elapsed = (now - windowStart) / 1e9f
      if (elapsed < 1f) return
      val camera = cameraFrames.get() - cameraAtStart
      val got = read
      windowStart = now; cameraAtStart += camera; read = 0
      if (elapsed > 2f) return // the app was paused: this second says nothing
      val median = times.copyOf(minOf(got, times.size)).also { it.sort() }.let { it[it.size / 2] }
      val setup = setupInfo?.setup ?: return
      val stats = Stats(got / elapsed, camera / elapsed, median, setup)
      main.post { if (!stopped.get()) listener?.onStats(stats) }
      val next = governor?.onSecond(camera, got, median.toDouble()) ?: return
      val down = Chooser.down(setup, candidates, timings) == next
      open(next, if (down) "pictures were missed for a few seconds on $setup: one step down" else "steady on $setup: one step up")
    }
  }

  companion object {
    /** The PoseTracker API. */
    const val DEFAULT_API_BASE = "https://movelytics-strapi-c78a339b7070.herokuapp.com"

    /** Under this score a keypoint is not shown: its score is given as 0. */
    const val MIN_SCORE = 0.7f

    /** The 39 keypoint names, in the order of [Pose.keypoints]: the 17 usual points, then the 22 this model adds. */
    @JvmField val KEYPOINTS: List<String> = Contract.KEYPOINTS

    /** The body's lines as pairs of positions in [Pose.keypoints]: trunk, arms, legs and feet (19 lines). */
    @JvmField val EDGES: List<Pair<Int, Int>> = Contract.EDGES

    /** PoseTracker's skeleton for this model, as pairs of positions in [Pose.keypoints]: shoulders, arms, hips, legs, feet, neck, trunk (front and back) and shoulder line (34 lines). */
    @JvmField val SKELETON: List<Pair<Int, Int>> = Contract.SKELETON

    const val LICENSE_NOTICE = Model.LICENSE_NOTICE

    /** The credit to show in your app. */
    const val ATTRIBUTION = Model.ATTRIBUTION

    private const val TAG = "PoseTrackerNet"
    private const val PREFS = "posetrackernet"
    private const val MEASURE_LIMIT_MS = 2000.0
    private const val MEASURE_WARMUP = 2
    private const val MEASURE_RUNS = 5

    @JvmStatic
    fun create(context: Context, config: Config) = PoseTrackerNet(context.applicationContext, config)

    /** Forgets the set-up remembered on this phone: the next start measures again. */
    @JvmStatic
    fun forgetSetup(context: Context) {
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
    }
  }
}
