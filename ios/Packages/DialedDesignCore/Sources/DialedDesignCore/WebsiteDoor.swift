public import Foundation
public import Observation

/// Whether the website's pages may open. The browser sheet keeps what the
/// website stored for the last runner, so after a sign-out no page opens until
/// that is gone. The system says neither when it will be nor that it ever is,
/// so nothing but a page waits for it.
@MainActor
@Observable
public final class WebsiteDoor {
  public enum State: Equatable, Sendable {
    case open
    case waiting
    /// It has waited for so long that the runner is told.
    case late
  }

  /// How long a page waits before it says so.
  public static let patience = Duration.seconds(10)

  public private(set) var state = State.open
  /// Counts the waits that ran long, so that a second one is said too.
  public private(set) var lateWaits = 0

  /// The file that is there from a sign-out until the data is gone, so that a
  /// start after the app was closed in between clears it again.
  @ObservationIgnored private let note: URL
  @ObservationIgnored private let clear: @MainActor () async -> Void
  @ObservationIgnored private let sleep: @MainActor (Duration) async throws -> Void
  @ObservationIgnored private var openPages = 0
  /// Numbers the sign-outs. A clearing that began before the last one says
  /// nothing about it.
  @ObservationIgnored private var signOuts = 0
  @ObservationIgnored private var waits = 0

  public init(
    note: URL,
    sleep: @escaping @MainActor (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
    clear: @escaping @MainActor () async -> Void
  ) {
    self.note = note
    self.sleep = sleep
    self.clear = clear
    if FileManager.default.fileExists(atPath: note.path) {
      wait()
    }
  }

  /// Someone else may use the phone now. It returns at once.
  public func forget() {
    signOuts += 1
    try? FileManager.default.createDirectory(
      at: note.deletingLastPathComponent(), withIntermediateDirectories: true
    )
    try? Data().write(to: note)
    wait()
  }

  public func tryAgain() {
    wait()
  }

  public func pageOpened() {
    openPages += 1
  }

  /// A page could store something for as long as it was open, so what a
  /// sign-out has to clear is cleared after it.
  public func pageClosed() {
    openPages -= 1
    if state != .open {
      wait()
    }
  }

  private func wait() {
    state = .waiting
    waits += 1
    let wait = waits
    Task {
      try? await sleep(Self.patience)
      guard wait == waits, state == .waiting else { return }
      lateWaits += 1
      state = .late
    }
    guard openPages == 0 else { return }
    let signOut = signOuts
    Task {
      await clear()
      guard signOut == signOuts else { return }
      try? FileManager.default.removeItem(at: note)
      state = .open
    }
  }
}
