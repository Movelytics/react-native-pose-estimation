#if os(iOS)
@preconcurrency import AVFoundation
import Foundation
#if canImport(PoseTrackerNetCore)
import PoseTrackerNetCore
#endif

/// One picture's result.
public struct Pose: Sendable {
  /// 39 keypoints, always in the order of `PoseTrackerNetSpec.keypointNames` (the 17 usual body
  /// points first, then the 22 others). `x`, `y` are pixels of the upright camera picture
  /// (`imageWidth` x `imageHeight`), origin top left, as the camera sees the scene: NOT mirrored,
  /// also with the front camera (a raised left hand is `left_wrist`, on the right of the picture).
  /// `score` is 0 for a keypoint that is not shown; a shown keypoint never has a score under 0.7.
  public let keypoints: [Keypoint]
  /// Mean score of the shown keypoints; 0 when nobody is seen.
  public let score: Double
  /// Time of the picture on the camera's clock, in seconds.
  public let timestamp: TimeInterval
  /// Time the model took on this picture, in milliseconds.
  public let inferenceMs: Double
  public let imageWidth: Double
  public let imageHeight: Double

  /// The same keypoints with `x` and `y` in 0...1 of the picture's width and height.
  public var normalizedKeypoints: [Keypoint] {
    keypoints.map { Keypoint(name: $0.name, x: $0.x / imageWidth, y: $0.y / imageHeight, score: $0.score) }
  }
}

/// The model in use and how it runs.
public struct ModelInfo: Sendable {
  public let name: String
  public let version: String
  public let variant: ModelVariant
  public let inputSize: Int
  public let threads: Int
  /// Why this set-up was taken (measured, remembered, forced, stepped down or up).
  public let reason: SetupReason
  /// To show where your app credits its parts.
  public let licenseNotice: String
  public let attribution: String
  public let licenseURL: String?
}

/// Called on the main thread. Every method is optional.
public protocol PoseTrackerNetDelegate: AnyObject {
  func poseTrackerNet(_ tracker: PoseTrackerNet, didOutput pose: Pose)
  /// At start, and each time the SDK steps the set-up down or up.
  func poseTrackerNet(_ tracker: PoseTrackerNet, didChange modelInfo: ModelInfo)
  /// An error while running; the camera is stopped.
  func poseTrackerNet(_ tracker: PoseTrackerNet, didFailWith error: PoseTrackerNetError)
}

public extension PoseTrackerNetDelegate {
  func poseTrackerNet(_ tracker: PoseTrackerNet, didOutput pose: Pose) {}
  func poseTrackerNet(_ tracker: PoseTrackerNet, didChange modelInfo: ModelInfo) {}
  func poseTrackerNet(_ tracker: PoseTrackerNet, didFailWith error: PoseTrackerNetError) {}
}

/// PoseTrackerNet on the camera: one person's 39 keypoints for every picture, on the phone's CPU.
///
///   let tracker = PoseTrackerNet(config: .init(apiKey: "..."))
///   try await tracker.start(in: previewView)
///   for await pose in tracker.poses { ... }
///   tracker.stop()
///
/// The model is fetched from the PoseTracker API at each start (an API key and an internet
/// connection are required; there is no offline mode) and lives in memory only.
public final class PoseTrackerNet: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, @unchecked Sendable {
  public enum Variant { case auto, lite, ultra }
  public enum Camera { case front, back }

  public enum Threads: ExpressibleByIntegerLiteral, Equatable {
    case auto
    case count(Int)
    public init(integerLiteral value: Int) { self = .count(max(1, value)) }
  }

  public enum InputSize: ExpressibleByIntegerLiteral, Equatable {
    case auto, px192, px224
    public init(integerLiteral value: Int) { self = value == 224 ? .px224 : .px192 }
  }

  public struct Config {
    /// Your PoseTracker API key.
    public var apiKey: String
    public var apiBase: URL
    /// `.auto` (default): the SDK measures the phone at start and picks; `.lite` / `.ultra` force one.
    public var variant: Variant
    /// `.auto` (2 or 4, measured) or a number.
    public var threads: Threads
    /// Side of the picture given to the model: `.auto`, 192 or 224.
    public var inputSize: InputSize
    public var camera: Camera
    /// Keep the chosen set-up for the next launch (the choice only, never the model).
    public var rememberSetup = true
    /// Another interpreter than the one that comes with the CocoaPods install (see the README).
    public var engineFactory: InferenceEngineFactory?

    public init(apiKey: String, apiBase: URL = ModelDelivery.defaultAPIBase, variant: Variant = .auto, threads: Threads = .auto,
                inputSize: InputSize = .auto, camera: Camera = .front) {
      self.apiKey = apiKey
      self.apiBase = apiBase
      self.variant = variant
      self.threads = threads
      self.inputSize = inputSize
      self.camera = camera
    }
  }

  public let config: Config
  public weak var delegate: PoseTrackerNetDelegate?
  /// Every pose, as an async sequence (the newest one is kept when the reader is slower).
  public let poses: AsyncStream<Pose>

  /// The model and set-up in use; nil before `start` has finished.
  public var modelInfo: ModelInfo? { locked { info } }
  /// Model time of each set-up measured at start, in ms (empty when the set-up was forced or remembered).
  public var measuredTimings: [Setup: Double] { locked { timings } }

  /// Forgets the set-up kept from earlier launches: the next start measures the phone again.
  public static func forgetRememberedSetup() { SetupMemory().clear() }

  // The camera's rate. The rules of the tracker and the filter follow the real time of each picture.
  private let cameraFps = 30.0
  private let memory = SetupMemory()
  private let continuation: AsyncStream<Pose>.Continuation
  // One queue builds the interpreter and runs it; camera pictures are delivered on it too.
  private let worker = DispatchQueue(label: "com.posetracker.posetrackernet.worker", qos: .userInitiated)
  private let sessionQueue = DispatchQueue(label: "com.posetracker.posetrackernet.session")

  private let stateLock = NSLock()
  private var info: ModelInfo?
  private var timings: [Setup: Double] = [:]
  private var generation = 0
  private var active = false
  private weak var view: PoseTrackerNetPreviewView?
  private var session: AVCaptureSession?

  // Touched on the worker queue only.
  private var models: [ModelVariant: DeliveredModel] = [:]
  private var factory: InferenceEngineFactory?
  private var engine: InferenceEngine?
  private var preprocessor = Preprocessor(size: 192)
  private var chain = PoseChain()
  private var governor: SetupGovernor?

  public init(config: Config) {
    self.config = config
    (poses, continuation) = AsyncStream.makeStream(of: Pose.self, bufferingPolicy: .bufferingNewest(1))
    super.init()
  }

  deinit { continuation.finish() }

  private func locked<T>(_ body: () -> T) -> T {
    stateLock.lock()
    defer { stateLock.unlock() }
    return body()
  }

  // ---- start and stop

  /// Shows the camera and the skeleton in `view` (main thread). `start(in:)` does it for you.
  public func attach(_ view: PoseTrackerNetPreviewView) {
    let session = locked { () -> AVCaptureSession? in
      self.view = view
      return self.session
    }
    if let session { connect(view, to: session) }
  }

  /// Asks for the camera, fetches the model, picks the set-up and starts. Returns once pictures
  /// are being processed; throws a `PoseTrackerNetError` otherwise. Call from the main actor.
  @MainActor
  public func start(in view: PoseTrackerNetPreviewView? = nil) async throws {
    if let view { attach(view) }
    let run: Int? = locked {
      if active { return nil }
      active = true
      generation += 1
      return generation
    }
    guard let run else { return }   // already started
    do {
      try await prepare(run)
    } catch {
      if locked({ generation == run }) { stop() }
      throw (error as? PoseTrackerNetError) ?? .engine(error.localizedDescription)
    }
  }

  /// Stops the camera and drops the model from memory.
  public func stop() {
    let session: AVCaptureSession? = locked {
      active = false
      generation += 1
      info = nil
      defer { self.session = nil }
      return self.session
    }
    // Not from the queue the pictures arrive on: stopping waits for the picture in flight.
    if let session { sessionQueue.async { session.stopRunning() } }
    worker.async {
      self.engine = nil
      self.governor = nil
      self.models = [:]
      self.chain = PoseChain()
    }
    DispatchQueue.main.async {
      guard let view = self.locked({ self.view }) else { return }
      if view.previewLayer.session === session { view.previewLayer.session = nil }
      view.overlay.clear()
    }
  }

  private func isCurrent(_ run: Int) -> Bool { locked { generation == run } }

  private static var defaultFactory: InferenceEngineFactory? {
    #if canImport(TensorFlowLite)
    return { model, setup in try TFLiteEngine(model: model, setup: setup) }
    #else
    return nil
    #endif
  }

  private func prepare(_ run: Int) async throws {
    guard !config.apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw PoseTrackerNetError.missingAPIKey }
    guard let factory = config.engineFactory ?? Self.defaultFactory else { throw PoseTrackerNetError.engineUnavailable }
    guard await AVCaptureDevice.requestAccess(for: .video) else { throw PoseTrackerNetError.cameraDenied }

    var threads: [Int] = []
    if case let .count(n) = config.threads { threads = [n] }
    let candidates = SetupChooser.candidates(
      variants: config.variant == .auto ? [] : [config.variant == .ultra ? .ultra : .lite],
      inputSizes: config.inputSize == .auto ? [] : [config.inputSize == .px224 ? 224 : 192],
      threads: threads)

    // Forced, remembered, or to measure.
    var first: (setup: Setup, reason: SetupReason)?
    if candidates.count == 1 {
      first = (candidates[0], .forced)
    } else if config.rememberSetup, let kept = memory.load(candidates: candidates, cameraFps: cameraFps) {
      first = (kept, .remembered)
    }

    // The networks this session can need: all the allowed ones to measure them, else the one to
    // start with and those a step down can lead to.
    var needed = Set(candidates.map(\.variant))
    if let first {
      needed = [first.setup.variant]
      var at = first.setup
      while let lower = SetupChooser.stepDown(from: at, candidates: candidates) {
        needed.insert(lower.variant)
        at = lower
      }
    }
    let fetched = await fetch(needed)
    var models: [ModelVariant: DeliveredModel] = [:]
    var failure: Error?
    for (variant, result) in fetched {
      switch result {
      case let .success(model): models[variant] = model
      case let .failure(error): failure = failure ?? error
      }
    }
    // Without the network to start with (or without any), the API's answer is the error.
    if let failure, models.isEmpty || (first != nil && models[first!.setup.variant] == nil) { throw failure }
    let usable = candidates.filter { models[$0.variant] != nil }
    guard isCurrent(run) else { return }

    let camera = try await withCheckedThrowingContinuation { (done: CheckedContinuation<AVCaptureSession, Error>) in
      worker.async {
        do {
          self.models = models
          self.factory = factory
          var start = first
          var usable = usable
          if start == nil {
            let timings = self.measure(usable, factory)
            // A set-up the interpreter refused (a picture size the file does not accept) is out for good.
            usable = usable.filter { timings[$0] != nil }
            guard let pick = SetupChooser.pick(timings: timings, candidates: usable, cameraFps: self.cameraFps) else {
              throw PoseTrackerNetError.engine("no set-up could be run")
            }
            start = pick
            self.locked { self.timings = timings }
          }
          try self.install(start!.setup, start!.reason)
          self.governor = SetupGovernor(start: start!.setup, candidates: usable, cameraFps: self.cameraFps)
          self.chain = PoseChain()
          done.resume(returning: try self.makeSession())
        } catch {
          done.resume(throwing: error)
        }
      }
    }
    let stillWanted: Bool = locked {
      guard generation == run else { return false }
      session = camera
      return true
    }
    guard stillWanted else { return }
    if let view = locked({ self.view }) { connect(view, to: camera) }
    sessionQueue.async { camera.startRunning() }
  }

  private func fetch(_ variants: Set<ModelVariant>) async -> [(ModelVariant, Result<DeliveredModel, Error>)] {
    let base = config.apiBase, key = config.apiKey
    return await withTaskGroup(of: (ModelVariant, Result<DeliveredModel, Error>).self) { group in
      for variant in variants {
        group.addTask {
          do {
            return (variant, .success(try await ModelDelivery.fetch(apiBase: base, apiKey: key, variant: variant)))
          } catch {
            return (variant, .failure(error))
          }
        }
      }
      var all: [(ModelVariant, Result<DeliveredModel, Error>)] = []
      for await one in group { all.append(one) }
      return all
    }
  }

  // ---- the set-up (worker queue)

  /// The model alone on a blank picture, a few runs for each candidate: about two seconds in all.
  private func measure(_ candidates: [Setup], _ factory: InferenceEngineFactory) -> [Setup: Double] {
    var built: (setup: Setup, engine: InferenceEngine)?
    var blank: [Int: UnsafeMutableBufferPointer<Float>] = [:]
    defer { blank.values.forEach { $0.deallocate() } }
    return SetupChooser.measure(candidates, clock: { Double(DispatchTime.now().uptimeNanoseconds) / 1e6 }) { setup in
      if built?.setup != setup {
        built = nil   // one interpreter in memory at a time
        built = (setup, try factory(self.models[setup.variant]!.bytes, setup))
      }
      if blank[setup.inputSize] == nil {
        let picture = UnsafeMutableBufferPointer<Float>.allocate(capacity: setup.inputSize * setup.inputSize * 3)
        picture.initialize(repeating: 0)
        blank[setup.inputSize] = picture
      }
      try built!.engine.run(blank[setup.inputSize]!)
    }
  }

  /// Builds the interpreter for `setup` and makes it the one in use.
  private func install(_ setup: Setup, _ reason: SetupReason) throws {
    guard let model = models[setup.variant], let factory else { throw PoseTrackerNetError.engine("no model for \(setup)") }
    let next = try factory(model.bytes, setup)
    engine = next
    if preprocessor.size != setup.inputSize { preprocessor = Preprocessor(size: setup.inputSize) }
    let info = ModelInfo(
      name: model.name, version: model.version, variant: setup.variant, inputSize: setup.inputSize, threads: setup.threads, reason: reason,
      licenseNotice: model.license?.notice ?? PoseTrackerNetSpec.licenseNotice,
      attribution: model.license?.attribution ?? PoseTrackerNetSpec.attribution,
      licenseURL: model.license?.url)
    locked { self.info = info }
    // A remembered set-up keeps its date, so that the phone is measured again when it gets old.
    if config.rememberSetup && reason != .forced && reason != .remembered {
      memory.save(RememberedSetup(setup: setup, cameraFps: cameraFps, savedAt: Date().timeIntervalSince1970))
    }
    DispatchQueue.main.async { self.delegate?.poseTrackerNet(self, didChange: info) }
  }

  // ---- the camera

  private func makeSession() throws -> AVCaptureSession {
    let front = config.camera == .front
    guard let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: front ? .front : .back) else {
      throw PoseTrackerNetError.cameraUnavailable("no \(front ? "front" : "back") camera")
    }
    let session = AVCaptureSession()
    session.beginConfiguration()
    session.sessionPreset = .vga640x480
    guard let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input) else {
      throw PoseTrackerNetError.cameraUnavailable("camera input refused")
    }
    session.addInput(input)
    let output = AVCaptureVideoDataOutput()
    output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    // Pictures that arrive while one is being processed are dropped: the newest one is always used.
    output.alwaysDiscardsLateVideoFrames = true
    output.setSampleBufferDelegate(self, queue: worker)
    guard session.canAddOutput(output) else { throw PoseTrackerNetError.cameraUnavailable("camera output refused") }
    session.addOutput(output)
    // The model gets the scene as it is, never a mirror image, whatever the system's default.
    if let link = output.connection(with: .video), link.isVideoMirroringSupported {
      link.automaticallyAdjustsVideoMirroring = false
      link.isVideoMirrored = false
    }
    session.commitConfiguration()
    // A fixed 30 per second, so the rate does not follow the room's light.
    if (try? camera.lockForConfiguration()) != nil {
      camera.activeVideoMinFrameDuration = CMTime(value: 1, timescale: CMTimeScale(cameraFps))
      camera.activeVideoMaxFrameDuration = CMTime(value: 1, timescale: CMTimeScale(cameraFps))
      camera.unlockForConfiguration()
    }
    return session
  }

  private func connect(_ view: PoseTrackerNetPreviewView, to session: AVCaptureSession) {
    let front = config.camera == .front
    DispatchQueue.main.async {
      view.previewLayer.session = session
      // The front camera is shown as a mirror, and the overlay flips its keypoints the same way.
      if let link = view.previewLayer.connection, link.isVideoMirroringSupported {
        link.automaticallyAdjustsVideoMirroring = false
        link.isVideoMirrored = front
      }
    }
  }

  public func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    guard let engine, let image = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    let seconds = CMSampleBufferGetPresentationTimeStamp(sampleBuffer).seconds
    let nowMs = seconds * 1000
    do {
      CVPixelBufferLockBaseAddress(image, .readOnly)
      guard let base = CVPixelBufferGetBaseAddress(image) else {
        CVPixelBufferUnlockBaseAddress(image, .readOnly)
        return
      }
      let width = CVPixelBufferGetWidth(image), height = CVPixelBufferGetHeight(image)
      // Landscape = straight from the sensor, which sits a quarter turn from the upright phone.
      let rotation = width > height ? 90 : 0
      let upright = Preprocessor.uprightSize(width: width, height: height, rotation: rotation)
      let w = Double(upright.width), h = Double(upright.height)
      let square = chain.square(width: w, height: h)
      preprocessor.fill(from: base, width: width, height: height, rowStride: CVPixelBufferGetBytesPerRow(image), rotation: rotation, bgra: true, square: square)
      CVPixelBufferUnlockBaseAddress(image, .readOnly)

      let t0 = DispatchTime.now().uptimeNanoseconds
      try engine.run(preprocessor.tensor)
      let inferenceMs = Double(DispatchTime.now().uptimeNanoseconds - t0) / 1e6

      let keypoints = chain.keypoints(engine.outputA, engine.outputB, square: square, width: w, height: h, nowMs: nowMs)
      let shown = keypoints.filter { $0.score > 0 }
      let pose = Pose(
        keypoints: keypoints, score: shown.isEmpty ? 0 : shown.reduce(0) { $0 + $1.score } / Double(shown.count),
        timestamp: seconds, inferenceMs: inferenceMs, imageWidth: w, imageHeight: h)
      locked { view }?.overlay.show(keypoints, width: w, height: h, mirror: config.camera == .front)
      continuation.yield(pose)
      DispatchQueue.main.async { self.delegate?.poseTrackerNet(self, didOutput: pose) }

      // Pictures missed for a few seconds: one step down; a long steady spell: one step back up.
      // A set-up that cannot be built is not a reason to stop: the one in use goes on.
      if let change = governor?.frame(nowMs: nowMs) { try? install(change.setup, change.reason) }
    } catch {
      let failure = (error as? PoseTrackerNetError) ?? .engine(error.localizedDescription)
      stop()
      DispatchQueue.main.async { self.delegate?.poseTrackerNet(self, didFailWith: failure) }
    }
  }
}
#endif
