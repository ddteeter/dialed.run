/// Reports nothing: for a Debug build, and one with nowhere to report to.
public struct NoTelemetry: Telemetry {
  public init() {}

  public func report(_: any Error) {}

  public func privately<Success>(
    _: PrivatePath, _ work: () async throws -> Success
  ) async rethrows -> Success {
    try await work()
  }
}
