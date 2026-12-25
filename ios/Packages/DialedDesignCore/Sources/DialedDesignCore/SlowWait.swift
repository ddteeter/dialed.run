/// When a wait is long enough to show (X3). A shorter one shows nothing.
public enum SlowWait {
  public static let threshold = Duration.milliseconds(300)

  /// True once the threshold has gone by, and false if the wait ended first.
  public static func passed(
    sleep: (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
  ) async -> Bool {
    do {
      try await sleep(threshold)
      return true
    } catch {
      return false
    }
  }
}
