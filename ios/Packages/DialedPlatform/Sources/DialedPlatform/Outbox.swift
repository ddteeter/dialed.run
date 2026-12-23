public import DialedDomain

/// Every write the app makes goes through here, so that a queue can be put
/// behind it later without a change to any screen (`03-platform.md`, "The
/// write path"). In the friends build it sends at once and throws what the
/// API answers.
public protocol Outbox: Sendable {
  /// Sends a run the runner opened to log. `id` is its idempotency key, so a
  /// retry with the same one makes no second run. Answers the id the run has
  /// on the server, which is another's when it was already there. Throws
  /// `RunRefusal` for a run the API would not take.
  func createRun(_ run: HealthRunPayload, id: RunID) async throws -> RunID
}

/// Why the API would not take a run, where the app has its own words for it
/// (round iOS-2, item 28). Any other failure is thrown as it came.
public enum RunRefusal: Error, Equatable {
  /// `CONFLICT`: the runner deleted this run, or its id is another runner's.
  /// It does not say which. The run can never be logged.
  case conflict
  /// `DAILY_LIMIT`: the runner has logged this many Health runs today, which is
  /// all a day may have. The run can be sent tomorrow.
  case dailyLimit(Int)
}
