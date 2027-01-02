import DialedPlatform
import Synchronization

/// Says which private paths are running, for a test to ask from inside the
/// work.
final class MarkedTelemetry: Telemetry {
  private let paths = Mutex<[PrivatePath]>([])

  var running: [PrivatePath] {
    paths.withLock { $0 }
  }

  func report(_: any Error) {}

  func privately<Success>(
    _ path: PrivatePath, _ work: () async throws -> Success
  ) async rethrows -> Success {
    paths.withLock { $0.append(path) }
    defer { paths.withLock { _ = $0.popLast() } }
    return try await work()
  }
}
