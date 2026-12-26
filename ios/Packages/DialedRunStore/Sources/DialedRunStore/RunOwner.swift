public import Foundation
import Synchronization

/// Whose runs the phone holds. The app says what happened to the session, and
/// the store decides what becomes of the runs, so that nobody ever sees
/// another runner's.
public protocol RunOwnership: Sendable {
  /// This runner is signed in. Another runner's runs are forgotten first, and
  /// their own are kept. Call it after a sign-in and at each start, as soon as
  /// the server has said who it is.
  func signedIn(as runner: String) async throws

  /// Nobody is signed in, and the runner did not ask for that: the session
  /// ended, or a start found none. The runs are kept but not shown, also after
  /// a restart, until `signedIn(as:)`. Runs that are nobody's are forgotten.
  func hide() async throws

  /// The runner signed out: nothing of theirs is left. Call it before the
  /// session is given up, so that one cut short is still signed in. One that
  /// throws has to be called again.
  func forgetAll() async throws
}

/// Nobody is known to be signed in, so no run is read or shown.
public struct RunsHidden: Error {
  public init() {}
}

/// Whose runs these are, in a file the intake and the store both read.
public struct RunOwnerFile: Sendable {
  private struct Owner: Codable {
    let runner: String
    var isHidden: Bool
  }

  /// Hidden until the app next starts, which hides them again.
  private final class Memory: Sendable {
    let isHidden = Mutex(false)
  }

  private let file: KeptFile<Owner>
  /// Shared by every copy, as the file is.
  private let memory = Memory()

  public init(_ url: URL) {
    file = KeptFile(url: url)
  }

  func check() throws {
    guard let owner = try file.read(), !owner.isHidden, !memory.isHidden.withLock(\.self) else {
      throw RunsHidden()
    }
  }

  func isOwned(by runner: String) throws -> Bool {
    try file.read()?.runner == runner
  }

  func show(to runner: String) throws {
    let owner = try file.read()
    // The same runner is let back in on a phone too full to write anything.
    if owner?.runner != runner || owner?.isHidden == true {
      try file.write(Owner(runner: runner, isHidden: false))
    }
    memory.isHidden.withLock { $0 = false }
  }

  /// Whether there is a runner to hide the runs for. Throws only where that
  /// may not be read now. A phone with no space left hides them in memory.
  func hide() throws -> Bool {
    guard var owner = try file.read() else { return false }
    owner.isHidden = true
    memory.isHidden.withLock { $0 = true }
    try? file.write(owner)
    return true
  }

  func remove() throws {
    try file.remove()
  }
}
