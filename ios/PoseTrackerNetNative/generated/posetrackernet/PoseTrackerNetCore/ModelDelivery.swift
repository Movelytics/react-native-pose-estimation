import CryptoKit
import Foundation

/// What can go wrong, by kind. `errorDescription` gives a sentence for a log or an alert.
public enum PoseTrackerNetError: Error, Equatable, LocalizedError {
  /// No API key was given.
  case missingAPIKey
  /// The PoseTracker API refused the request (unknown key, plan, quota): its status and message.
  case apiRefused(status: Int, message: String)
  /// The API or the model file could not be reached (no internet, timeout): there is no offline mode.
  case network(String)
  /// The file received is not the model announced (wrong header, size or checksum).
  case invalidModelFile(String)
  /// The file could not be decrypted with the key received.
  case decryptionFailed
  /// The user refused the camera.
  case cameraDenied
  /// No camera on the side asked for, or it could not be set up.
  case cameraUnavailable(String)
  /// The package was built without an interpreter (see the README: CocoaPods, or `engineFactory`).
  case engineUnavailable
  /// The interpreter refused the model or failed on a picture.
  case engine(String)

  public var errorDescription: String? {
    switch self {
    case .missingAPIKey: return "PoseTrackerNet: an API key is required."
    case let .apiRefused(status, message): return "PoseTrackerNet: the API refused the request (\(status)): \(message)"
    case let .network(message): return "PoseTrackerNet: the model could not be fetched (\(message)). An internet connection is required."
    case let .invalidModelFile(message): return "PoseTrackerNet: not a model file (\(message))."
    case .decryptionFailed: return "PoseTrackerNet: the model file could not be decrypted."
    case .cameraDenied: return "PoseTrackerNet: camera permission denied."
    case let .cameraUnavailable(message): return "PoseTrackerNet: camera unavailable (\(message))."
    case .engineUnavailable: return "PoseTrackerNet: no interpreter in this build (install with CocoaPods or give an engineFactory)."
    case let .engine(message): return "PoseTrackerNet: interpreter error (\(message))."
    }
  }
}

/// The two networks: `lite` holds the camera's rate on low-end phones, `ultra` is more precise.
public enum ModelVariant: String, Codable, CaseIterable, Sendable {
  case lite, ultra
}

/// The licence as the API sends it with the model: show it where your app credits its parts.
public struct ModelLicense: Decodable, Equatable, Sendable {
  public let name: String
  public let notice: String
  public let attribution: String
  public let url: String
}

/// A model in memory, ready for the interpreter. It is never written anywhere.
public struct DeliveredModel: Sendable {
  public let bytes: Data
  public let name: String
  public let version: String
  public let variant: ModelVariant
  public let license: ModelLicense?
}

public enum ModelDelivery {
  /// The production API, the same as PoseTracker's other SDKs.
  public static let defaultAPIBase = URL(string: "https://movelytics-strapi-c78a339b7070.herokuapp.com")!

  private struct Grant: Decodable {
    let name: String?
    let version: String?
    let url: String
    let key: String
    let aad: String
    let bytes: Int?
    let sha256: String?
    let license: ModelLicense?
  }

  private struct Refusal: Decodable { let message: String? }

  /// A session that keeps nothing: no cache on disk for the answer that carries the key, nor for the file.
  public static func makeSession() -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.timeoutIntervalForRequest = 20
    return URLSession(configuration: configuration)
  }

  /// Asks the PoseTracker API for a model and returns it decrypted, in memory.
  public static func fetch(apiBase: URL = defaultAPIBase, apiKey: String, variant: ModelVariant, session: URLSession? = nil) async throws -> DeliveredModel {
    guard !apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw PoseTrackerNetError.missingAPIKey }
    let session = session ?? makeSession()
    var request = URLRequest(url: apiBase.appendingPathComponent("api/sdk/pose-model"))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONSerialization.data(withJSONObject: ["apiToken": apiKey, "model": variant.rawValue, "precision": "int8"])

    let (answer, status) = try await load(request, session)
    guard status == 200 else {
      let message = (try? JSONDecoder().decode(Refusal.self, from: answer))?.message ?? "no message"
      throw PoseTrackerNetError.apiRefused(status: status, message: message)
    }
    guard let grant = try? JSONDecoder().decode(Grant.self, from: answer), let address = URL(string: grant.url) else {
      throw PoseTrackerNetError.network("unexpected answer from the API")
    }
    let (sealed, fileStatus) = try await load(URLRequest(url: address), session)   // short-lived signed address
    guard fileStatus == 200 else { throw PoseTrackerNetError.network("the model file answered \(fileStatus)") }
    if let bytes = grant.bytes, bytes != sealed.count {
      throw PoseTrackerNetError.invalidModelFile("\(sealed.count) bytes received, \(bytes) announced")
    }
    if let sha = grant.sha256, sha.lowercased() != SHA256.hash(data: sealed).map({ String(format: "%02x", $0) }).joined() {
      throw PoseTrackerNetError.invalidModelFile("checksum mismatch")
    }
    let plain = try decrypt(sealed: sealed, keyBase64: grant.key, aad: grant.aad)
    return DeliveredModel(bytes: plain, name: grant.name ?? "PoseTrackerNet", version: grant.version ?? "", variant: variant, license: grant.license)
  }

  private static func load(_ request: URLRequest, _ session: URLSession) async throws -> (Data, Int) {
    do {
      let (data, response) = try await session.data(for: request)
      return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    } catch {
      throw PoseTrackerNetError.network(error.localizedDescription)
    }
  }

  /// "PTN1" + 12-byte nonce + AES-256-GCM ciphertext + 16-byte tag -> the model's bytes.
  /// `keyBase64`: the 32-byte key; `aad`: the additional authenticated data, as UTF-8.
  public static func decrypt(sealed: Data, keyBase64: String, aad: String) throws -> Data {
    let sealed = Data(sealed)   // indices from 0, whatever slice was given
    guard sealed.count > 4 + 12 + 16, sealed.prefix(4) == Data("PTN1".utf8) else {
      throw PoseTrackerNetError.invalidModelFile("missing PTN1 header")
    }
    guard let key = Data(base64Encoded: keyBase64), key.count == 32 else { throw PoseTrackerNetError.decryptionFailed }
    do {
      let box = try AES.GCM.SealedBox(
        nonce: AES.GCM.Nonce(data: sealed[4..<16]),
        ciphertext: sealed[16..<(sealed.count - 16)],
        tag: sealed.suffix(16))
      return try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: Data(aad.utf8))
    } catch {
      throw PoseTrackerNetError.decryptionFailed
    }
  }
}
