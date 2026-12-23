public import DialedDomain

/// Where finished workouts come from: Apple Health on a phone, fixtures in
/// a test or a simulator.
public protocol WorkoutSource: Sendable {
  /// The workouts saved since `anchor`. Throws when they cannot be read
  /// now, as when the phone is locked; the same anchor can be asked again.
  func workouts(after anchor: WorkoutAnchor) async throws -> WorkoutBatch
}
