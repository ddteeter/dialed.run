public import DialedPlatform
public import Foundation
import DialedAPI

/// Where a photo's bytes come from. It throws an `APIFailure`, or a
/// `CancellationError` when its task was cancelled.
public protocol PhotoSource: Sendable {
  func bytes(of address: PhotoAddress) async throws -> Data
}

/// Why there is no photo to show.
public enum PhotoFailure: Error, Equatable, Sendable {
  /// There is none, or it is not this runner's to see. The server does not say
  /// which.
  case missing
  /// It could not be fetched now. Asking again may work.
  case unavailable
}

/// Loads photos for whoever is signed in, and keeps copies on disk.
///
/// Call `forgetAll()` on every `SessionState` change, before the next screen
/// shows: no runner is ever shown a copy another one fetched.
public actor PhotoLoader {
  private let source: any PhotoSource
  private let folder: PhotoFolder
  private let clock: any Clock
  /// Counts the times everything was forgotten, so a photo asked for before
  /// one is never kept or shown after it.
  private var era = 0

  /// Keeps its copies in `folder`, which holds nothing else.
  public init(source: any PhotoSource, folder: URL, clock: any Clock) {
    self.source = source
    self.folder = PhotoFolder(place: folder)
    self.clock = clock
  }

  /// The photo's bytes. With `again`, as when a screen is pulled to refresh,
  /// the server is asked even when a copy is kept.
  public func photo(_ address: PhotoAddress, again: Bool = false) async throws -> Data {
    let kept = folder.read(address, at: clock.now())
    if let kept, !again {
      return kept
    }
    let asked = era
    do {
      let bytes = try await source.bytes(of: address)
      try stillIn(asked)
      // A photo that cannot be kept, on a full phone, is still shown.
      try? folder.keep(bytes, for: address, at: clock.now())
      return bytes
    } catch let failure as APIFailure {
      try stillIn(asked)
      return try answer(to: failure, for: address, kept: kept)
    }
  }

  /// Removes every copy, and refuses the photos still on their way.
  public func forgetAll() throws {
    era += 1
    try folder.empty()
  }

  private func stillIn(_ asked: Int) throws {
    if asked != era {
      throw CancellationError()
    }
  }

  /// A refusal ends the copy at once. With no answer, a copy that is still
  /// current will do.
  private func answer(to failure: APIFailure, for address: PhotoAddress, kept: Data?) throws -> Data {
    switch failure.status {
    case 404, 410:
      folder.drop(address)
      throw PhotoFailure.missing
    case 403:
      folder.drop(address)
      throw PhotoFailure.unavailable
    default:
      guard let kept else { throw PhotoFailure.unavailable }
      return kept
    }
  }
}

private extension APIFailure {
  /// What the server answered with, if it did.
  var status: Int? {
    switch self {
    case let .refused(problem): problem.status
    case let .unreadable(status): status
    case .locked, .unreachable: nil
    }
  }
}
