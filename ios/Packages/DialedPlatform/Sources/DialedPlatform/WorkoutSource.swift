public import DialedDomain
public import Foundation

/// Where finished workouts come from: Apple Health on a phone, fixtures in
/// a test or a simulator.
public protocol WorkoutSource: Sendable {
  /// The workouts saved since `anchor`. Throws when they cannot be read
  /// now, as when the phone is locked; the same anchor can be asked again.
  func workouts(after anchor: WorkoutAnchor) async throws -> WorkoutBatch

  /// One workout as it stands now, or nothing when it is gone. Its route and
  /// effort may have arrived since it was first read.
  func workout(_ id: UUID) async throws -> WorkoutRecord?
}
