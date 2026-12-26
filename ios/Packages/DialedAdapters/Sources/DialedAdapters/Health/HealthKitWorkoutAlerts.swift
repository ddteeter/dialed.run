public import DialedPlatform
public import HealthKit

/// HealthKit's observer and its background delivery, behind `WorkoutAlerts`.
public struct HealthKitWorkoutAlerts: WorkoutAlerts {
  private let store: HKHealthStore

  public init(store: HKHealthStore) {
    self.store = store
  }

  /// The observer is started before background delivery is asked for, so a
  /// refusal of the second still leaves alerts while the app is open.
  public func start(_ changed: @escaping @Sendable () async -> Void) async throws {
    let query = HKObserverQuery(
      sampleType: .workoutType(), predicate: HealthTypes.running
    ) { _, finished, _ in
      // Apple does not mark this callback as safe to pass on. It is called
      // once, by the task below, and by nothing else.
      nonisolated(unsafe) let finished = finished
      // Also after an error: the look it starts finds out for itself, and
      // three calls left unanswered stop the wakes for good.
      Task {
        await changed()
        unsafe finished()
      }
    }
    store.execute(query)
    try await store.enableBackgroundDelivery(for: .workoutType(), frequency: .immediate)
  }
}
