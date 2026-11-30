import Foundation

/// An offset of 0..1 covers 6 cells, centred on its own cell.
private let offsetReach = 6.0

public enum Decoder {
  /// The model's two outputs (in any order: they are told apart by their length) -> one keypoint
  /// per name of `PoseTrackerNetSpec.modelKeypoints`, in pixels of the picture `square` was taken
  /// from. Every keypoint is returned with its score; the score rule comes later.
  ///
  /// Per keypoint: the best cell of its score map, then the place is read from that cell and its
  /// eight neighbours. Each cell says where the keypoint is (its own position + its offset); the
  /// answers are averaged with the cells' scores as weights (this steadies the 8-bit files).
  /// The grid size is read from the output's length, so 192 and 224 px inputs both work.
  public static func decode(_ a: [Float], _ b: [Float], square: Square) -> [Keypoint] {
    let names = PoseTrackerNetSpec.modelKeypoints
    let n = names.count
    let (scores, offsets) = a.count < b.count ? (a, b) : (b, a)
    let grid = Int((Double(scores.count) / Double(n)).squareRoot().rounded())
    precondition(grid > 0 && scores.count == grid * grid * n && offsets.count == 2 * scores.count, "PoseTrackerNet: unexpected output sizes")
    let cell = square.side / Double(grid)
    var pose: [Keypoint] = []
    pose.reserveCapacity(n)
    scores.withUnsafeBufferPointer { scores in
      offsets.withUnsafeBufferPointer { offsets in
        for k in 0..<n {
          var best: Float = -1
          var at = 0
          var i = k
          for c in 0..<(grid * grid) {
            if scores[i] > best {
              best = scores[i]
              at = c
            }
            i += n
          }
          let row = at / grid, col = at % grid
          var sx = 0.0, sy = 0.0, sw = 0.0
          for r in max(row - 1, 0)...min(row + 1, grid - 1) {
            for c in max(col - 1, 0)...min(col + 1, grid - 1) {
              let j = r * grid + c, o = j * 2 * n + 2 * k
              var w = Double(scores[j * n + k])
              if r == row && c == col { w = max(w, 1e-6) }   // never a division by zero
              sx += w * (Double(c) + (Double(offsets[o + 1]) - 0.5) * offsetReach)   // channel 2k + 1: horizontal
              sy += w * (Double(r) + (Double(offsets[o]) - 0.5) * offsetReach)       // channel 2k: vertical
              sw += w
            }
          }
          pose.append(Keypoint(name: names[k], x: sx / sw * cell + square.x, y: sy / sw * cell + square.y, score: Double(best)))
        }
      }
    }
    return pose
  }
}
