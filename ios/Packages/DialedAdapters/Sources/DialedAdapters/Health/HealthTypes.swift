import HealthKit

/// The types the app reads, and nothing else (D-256). It asks to write none.
/// Distance is asked for by itself: Apple does not say that a workout's total
/// can be read without it (owner, 2026-12-22).
enum HealthTypes {
  static let effort = HKQuantityType(.workoutEffortScore)
  static let distance = HKQuantityType(.distanceWalkingRunning)
  static let read: Set<HKObjectType> = [
    .workoutType(), HKSeriesType.workoutRoute(), effort, distance
  ]

  /// Whole running workouts. One made of several sports is not among them.
  static var running: NSPredicate {
    HKQuery.predicateForWorkouts(with: .running)
  }
}
