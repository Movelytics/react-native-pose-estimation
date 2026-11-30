// The interpreter: TensorFlow Lite on the CPU through XNNPACK, with the thread count asked for.
// Compiled only where the TensorFlowLite module exists (the CocoaPods install).
#if canImport(TensorFlowLite)
import Foundation
import TensorFlowLite
#if canImport(PoseTrackerNetCore)
import PoseTrackerNetCore
#endif

final class TFLiteEngine: InferenceEngine {
  private(set) var outputA: [Float]
  private(set) var outputB: [Float]
  private let interpreter: Interpreter
  private let inputBytes: Int

  /// `model`: the decrypted file, in memory.
  init(model: Data, setup: Setup) throws {
    do {
      var options = Interpreter.Options()
      options.threadCount = setup.threads
      options.isXNNPackEnabled = true
      interpreter = try Interpreter(modelData: model, options: options)
      guard interpreter.inputTensorCount == 1, interpreter.outputTensorCount == 2 else {
        throw PoseTrackerNetError.engine("expected 1 input and 2 outputs, got \(interpreter.inputTensorCount) and \(interpreter.outputTensorCount)")
      }
      // Another picture size than the file's own: the input is resized and the output grids
      // follow, when the file allows it (the 1.0.0 files are fixed at 192 px and refuse).
      let wanted = [1, setup.inputSize, setup.inputSize, 3]
      do {
        try interpreter.allocateTensors()
        if try interpreter.input(at: 0).shape.dimensions != wanted {
          try interpreter.resizeInput(at: 0, to: Tensor.Shape(wanted))
          try interpreter.allocateTensors()
        }
      } catch {
        throw PoseTrackerNetError.engine("this model file does not run with a \(setup.inputSize) px input")
      }
      let input = try interpreter.input(at: 0)
      guard input.dataType == .float32 else { throw PoseTrackerNetError.engine("unexpected input type") }
      inputBytes = input.data.count
      guard inputBytes == setup.inputSize * setup.inputSize * 3 * MemoryLayout<Float>.size else {
        throw PoseTrackerNetError.engine("unexpected input size")
      }
      outputA = [Float](repeating: 0, count: try interpreter.output(at: 0).shape.dimensions.reduce(1, *))
      outputB = [Float](repeating: 0, count: try interpreter.output(at: 1).shape.dimensions.reduce(1, *))
      // A score map and an offset map twice its size, for the 39 keypoints: what the decoder reads.
      let small = min(outputA.count, outputB.count), n = PoseTrackerNetSpec.modelKeypoints.count
      let grid = Int((Double(small) / Double(n)).squareRoot().rounded())
      guard grid > 0, grid * grid * n == small, max(outputA.count, outputB.count) == 2 * small else {
        throw PoseTrackerNetError.engine("unexpected output sizes")
      }
    } catch let error as PoseTrackerNetError {
      throw error
    } catch {
      throw PoseTrackerNetError.engine(error.localizedDescription)
    }
  }

  func run(_ input: UnsafeMutableBufferPointer<Float>) throws {
    do {
      // No copy on our side: the interpreter copies these bytes into its tensor.
      let data = Data(bytesNoCopy: UnsafeMutableRawPointer(input.baseAddress!), count: inputBytes, deallocator: .none)
      try interpreter.copy(data, toInputAt: 0)
      try interpreter.invoke()
      try read(0, into: &outputA)
      try read(1, into: &outputB)
    } catch let error as PoseTrackerNetError {
      throw error
    } catch {
      throw PoseTrackerNetError.engine(error.localizedDescription)
    }
  }

  private func read(_ index: Int, into values: inout [Float]) throws {
    let data = try interpreter.output(at: index).data
    guard data.count == values.count * MemoryLayout<Float>.size else { throw PoseTrackerNetError.engine("unexpected output size") }
    values.withUnsafeMutableBytes { _ = data.copyBytes(to: $0) }
  }
}
#endif
