public import DialedDomain
public import Foundation

/// Where the closet is read from.
public protocol ClosetSource: Sendable {
  /// Every piece, the retired ones too.
  func closet() async throws -> [ClosetPiece]
  func units() async throws -> Units
}

/// The closet as it was at one time.
public struct SavedCloset: Codable, Equatable, Sendable {
  public let pieces: [ClosetPiece]
  public let units: Units
  public let readAt: Date

  public init(pieces: [ClosetPiece], units: Units, readAt: Date) {
    self.pieces = pieces
    self.units = units
    self.readAt = readAt
  }
}

/// The signed-in runner's closet: what the server says, and a copy of the
/// last answer for when there is no signal.
///
/// Call `forgetAll()` on every `SessionState` change, before the next screen
/// shows.
public protocol ClosetStore: Sendable {
  /// The last answer, or nothing when there is no copy to show.
  func saved() async -> SavedCloset?

  /// Asks the server, and keeps its answer. Throws what the source throws, and
  /// `CancellationError` when everything was forgotten while it was asked.
  func read() async throws -> SavedCloset

  func forgetAll() async throws
}
