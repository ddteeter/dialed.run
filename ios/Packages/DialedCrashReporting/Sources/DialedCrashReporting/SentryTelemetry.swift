public import DialedPlatform
import SentrySwift
import Synchronization

/// Sentry, behind `Telemetry`. `CrashRules` decides what it may send.
public final class SentryTelemetry: Telemetry {
  private let marks = Mutex(PrivateMarks())

  /// Starts Sentry. A crash can come at any moment, so make this first.
  public init(dsn: String) {
    SentrySDK.start(options: .dialed(dsn: dsn))
  }

  public func report(_ error: any Error) {
    SentrySDK.capture(error: error)
  }

  public func privately<Success>(
    _ path: PrivatePath, _ work: () async throws -> Success
  ) async rethrows -> Success {
    mark { $0.enter(path) }
    defer { mark { $0.leave(path) } }
    return try await work()
  }

  /// Sets the tag under the lock, so two paths cannot write it out of order.
  /// Sentry saves tags with a crash as they change.
  private func mark(_ change: (inout PrivateMarks) -> Void) {
    marks.withLock { marks in
      change(&marks)
      let value = marks.value
      SentrySDK.configureScope { scope in
        guard let value else { return scope.removeTag(key: PrivateMarks.tag) }
        scope.setTag(value: value, key: PrivateMarks.tag)
      }
    }
  }
}
