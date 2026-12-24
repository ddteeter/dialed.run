public import Foundation

/// A run's id, made on the phone: a ULID, which is what the API takes as the
/// run's `Idempotency-Key`. It is made once for a run and sent on every
/// retry.
public struct RunID: Hashable, Sendable {
  private static let alphabet = Array("0123456789ABCDEFGHJKMNPQRSTVWXYZ")
  private static let timeLength = 10
  private static let randomLength = 16
  private static let bitsEach = 5

  public let text: String

  /// `time` is in the id's first ten characters, to the millisecond, and the
  /// other sixteen are random.
  public init(at time: Date, using generator: inout some RandomNumberGenerator) {
    let milliseconds = Int(time.timeIntervalSince1970 * 1000)
    let when = (1 ... Self.timeLength).map { place in
      let shift = (Self.timeLength - place) * Self.bitsEach
      return Self.alphabet[(milliseconds >> shift) % Self.alphabet.count]
    }
    let random = (1 ... Self.randomLength).map { _ in
      Self.alphabet[Int.random(in: Self.alphabet.indices, using: &generator)]
    }
    text = String(when + random)
  }

  /// An id the API answered, or nothing for text that is not one.
  public init?(_ text: String) {
    guard text.count == Self.timeLength + Self.randomLength,
          text.allSatisfy(Self.alphabet.contains) else { return nil }
    self.text = text
  }
}
