import Foundation

/// Camera picture -> model input, in one pass: turn upright, take the square asked for (black where
/// it leaves the picture), nearest-neighbour resize to `size` x `size`, RGB, value / 127.5 - 1.
/// The model must see the true picture, upright and not mirrored.
///
/// Only the source pixels that end up in the tensor are read, straight from the camera's buffer.
/// Their positions depend only on the picture's geometry and the square, so they are computed when
/// one of them changes and reused otherwise; the black padding is written at the same time.
public final class Preprocessor {
  /// Side of the model input (192 or 224).
  public let size: Int
  /// [1, size, size, 3] in -1...1, rewritten by every call.
  public let tensor: UnsafeMutableBufferPointer<Float>

  /// Size of the upright picture (after rotation): the space keypoints are given in.
  public private(set) var sourceWidth = 0
  public private(set) var sourceHeight = 0

  private let normalized = UnsafeMutableBufferPointer<Float>.allocate(capacity: 256)
  // For each tensor pixel that is not padding: its index in the tensor, and its column and row
  // in the camera's buffer. Sorted by row, then column, of that buffer (it is read in order).
  private let target: UnsafeMutableBufferPointer<Int32>
  private let sourceX: UnsafeMutableBufferPointer<Int32>
  private let sourceY: UnsafeMutableBufferPointer<Int32>
  private var mapped = 0
  private var mappedWidth = 0
  private var mappedHeight = 0
  private var mappedRotation = -1
  private var mappedSquare: Square?

  public init(size: Int = 192) {
    self.size = size
    tensor = .allocate(capacity: size * size * 3)
    target = .allocate(capacity: size * size)
    sourceX = .allocate(capacity: size * size)
    sourceY = .allocate(capacity: size * size)
    tensor.initialize(repeating: -1)
    for i in 0..<256 { normalized[i] = Float(i) / 127.5 - 1 }
  }

  deinit {
    tensor.deallocate()
    normalized.deallocate()
    target.deallocate()
    sourceX.deallocate()
    sourceY.deallocate()
  }

  /// Size of the upright picture for a buffer of `width` x `height` turned by `rotation`.
  public static func uprightSize(width: Int, height: Int, rotation: Int) -> (width: Int, height: Int) {
    rotation == 90 || rotation == 270 ? (height, width) : (width, height)
  }

  private func map(width: Int, height: Int, rotation: Int, square: Square) {
    if width == mappedWidth && height == mappedHeight && rotation == mappedRotation && square == mappedSquare { return }
    let swapped = rotation == 90 || rotation == 270
    (sourceWidth, sourceHeight) = Self.uprightSize(width: width, height: height, rotation: rotation)

    // The source pixel under the centre of each tensor pixel, as in the reference module.
    var uprightX = [Int](repeating: -1, count: size)
    var uprightY = [Int](repeating: -1, count: size)
    let step = square.side / Double(size)
    for i in 0..<size {
      let ux = Int((square.x + (Double(i) + 0.5) * step).rounded(.down))
      let uy = Int((square.y + (Double(i) + 0.5) * step).rounded(.down))
      uprightX[i] = ux >= 0 && ux < sourceWidth ? ux : -1
      uprightY[i] = uy >= 0 && uy < sourceHeight ? uy : -1
    }
    // Buffer rows follow the tensor rows (0, 180) or its columns (90, 270), forwards or backwards.
    let rowsOuter = !swapped
    let outerBackwards = rotation == 90 || rotation == 180
    let innerBackwards = rotation == 180 || rotation == 270
    var outerY: [Int] = [], outerTarget: [Int] = [], innerX: [Int] = [], innerTarget: [Int] = []
    for s in 0..<size {
      let o = outerBackwards ? size - 1 - s : s
      let uo = rowsOuter ? uprightY[o] : uprightX[o]
      if uo >= 0 {
        outerY.append(outerBackwards ? height - 1 - uo : uo)
        outerTarget.append(rowsOuter ? o * size * 3 : o * 3)
      }
      let i = innerBackwards ? size - 1 - s : s
      let ui = rowsOuter ? uprightX[i] : uprightY[i]
      if ui >= 0 {
        innerX.append(innerBackwards ? width - 1 - ui : ui)
        innerTarget.append(rowsOuter ? i * 3 : i * size * 3)
      }
    }
    tensor.update(repeating: -1)   // black
    var n = 0
    for a in 0..<outerY.count {
      for b in 0..<innerX.count {
        sourceX[n] = Int32(innerX[b])
        sourceY[n] = Int32(outerY[a])
        target[n] = Int32(outerTarget[a] + innerTarget[b])
        n += 1
      }
    }
    mapped = n
    mappedWidth = width
    mappedHeight = height
    mappedRotation = rotation
    mappedSquare = square
  }

  /// `pixels`: 4 bytes per pixel, R first (`bgra` false) or B first (`bgra` true, what the camera
  /// delivers). `rotation`: the clockwise turn (0, 90, 180, 270) that makes the buffer upright.
  /// `square`: in pixels of the upright picture (see `uprightSize`).
  public func fill(from pixels: UnsafeRawPointer, width: Int, height: Int, rowStride: Int, rotation: Int, bgra: Bool, square: Square) {
    map(width: width, height: height, rotation: rotation, square: square)
    let bytes = pixels.assumingMemoryBound(to: UInt8.self)
    let red = bgra ? 2 : 0, blue = bgra ? 0 : 2
    let out = tensor.baseAddress!, lut = normalized.baseAddress!
    for i in 0..<mapped {
      let p = bytes + Int(sourceY[i]) * rowStride + Int(sourceX[i]) * 4
      let j = Int(target[i])
      out[j] = lut[Int(p[red])]
      out[j + 1] = lut[Int(p[1])]
      out[j + 2] = lut[Int(p[blue])]
    }
  }
}
