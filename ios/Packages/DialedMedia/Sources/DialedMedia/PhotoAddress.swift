import CryptoKit
import Foundation

/// Which photo, as the API names it.
public enum PhotoAddress: Hashable, Sendable {
  /// The sizes a closet piece's photo comes in.
  public enum Size: String, CaseIterable, Sendable {
    case thumb, card, full
  }

  /// A closet piece's photo. `version` changes when the photo is replaced; it
  /// is nil when the caller does not know it.
  case piece(id: String, size: Size, version: String?)
  case kit(id: String, photo: String)
}

extension PhotoAddress {
  /// How long a copy may be shown without asking again.
  enum Life: Equatable {
    /// The address names these exact bytes.
    case always
    case upTo(TimeInterval)
    case never
  }

  /// A kit's photo can stop being this runner's to see, so its copy is short
  /// lived. A piece's own photo only changes by being replaced.
  var life: Life {
    switch self {
    case .piece(_, _, .some): .always
    case .piece(_, _, .none): .never
    case .kit: .upTo(60 * 60)
    }
  }

  /// A file name that holds nothing the server sent, so no id can name a
  /// path.
  var fileName: String {
    let parts = switch self {
    case let .piece(id, size, version): ["piece", id, size.rawValue, version ?? ""]
    case let .kit(id, photo): ["kit", id, photo]
    }
    return SHA256.hash(data: Data(parts.joined(separator: "\n").utf8))
      .map { byte in
        let digits = String(byte, radix: 16)
        return digits.count == 1 ? "0" + digits : digits
      }
      .joined()
  }
}
