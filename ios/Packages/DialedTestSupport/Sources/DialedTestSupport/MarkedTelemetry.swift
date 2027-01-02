public import DialedPlatform
import Synchronization

/// Says which private paths are running, for a test to ask from inside the
/// work.
public final class MarkedTelemetry: Telemetry {
  private let paths = Mutex<[PrivatePath]>([])

  public init() {}

  public var running: [PrivatePath] {
    paths.withLock { $0 }
  }

  public func report(_: any Error) {}

  public func privately<Success>(
    _ path: PrivatePath, _ work: () async throws -> Success
  ) async rethrows -> Success {
    paths.withLock { $0.append(path) }
    defer { paths.withLock { _ = $0.popLast() } }
    return try await work()
  }
}
