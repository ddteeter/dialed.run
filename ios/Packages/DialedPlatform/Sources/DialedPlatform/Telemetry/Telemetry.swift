/// Where crashes, hangs and errors go. What a report may hold is
/// `CrashRules`' to say.
public protocol Telemetry: Sendable {
  /// Reports an error the app handled: its type and code, never its text.
  func report(_ error: any Error)

  /// Runs work that handles a runner's Health data or photos. Nothing that
  /// goes wrong while it runs is reported, a crash included.
  func privately<Success>(
    _ path: PrivatePath, _ work: () async throws -> Success
  ) async rethrows -> Success
}

/// A part of the app nothing is reported from (D-256).
public enum PrivatePath: String, CaseIterable, Sendable {
  case health
  case photos
}
