public import DialedDomain
public import DialedPlatform
public import Foundation
public import HealthKit
import CoreLocation

/// Finished workouts from Apple Health, behind `WorkoutSource`.
public struct HealthKitWorkoutSource: WorkoutSource {
  private let store: HKHealthStore

  public init(store: HKHealthStore) {
    self.store = store
  }

  public func workouts(after anchor: WorkoutAnchor) async throws -> WorkoutBatch {
    let query = HKAnchoredObjectQueryDescriptor(
      predicates: [.workout(HealthTypes.running)], anchor: Self.place(anchor)
    )
    let read = try await query.result(for: store)
    let next = try WorkoutAnchor.after(
      NSKeyedArchiver.archivedData(withRootObject: read.newAnchor, requiringSecureCoding: true)
    )
    guard anchor != .startingNow else { return WorkoutBatch(records: [], next: next) }
    var records: [WorkoutRecord] = []
    for workout in read.addedSamples {
      await records.append(record(workout))
    }
    return WorkoutBatch(records: records, next: next)
  }

  public func workout(_ id: UUID) async throws -> WorkoutRecord? {
    let query = HKSampleQueryDescriptor(
      predicates: [.workout(HKQuery.predicateForObject(with: id))], sortDescriptors: [], limit: 1
    )
    guard let workout = try await query.result(for: store).first else { return nil }
    return await record(workout)
  }

  /// Bytes that cannot be read back give no place, and so every workout. The
  /// asking window still leaves only the recent ones.
  private static func place(_ anchor: WorkoutAnchor) -> HKQueryAnchor? {
    guard case let .after(data) = anchor else { return nil }
    return try? NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: data)
  }

  /// A route or an effort that cannot be read is one Health does not have.
  private func record(_ workout: HKWorkout) async -> WorkoutRecord {
    await WorkoutRecord(
      id: workout.uuid, kind: Self.kind(workout.workoutActivityType),
      start: workout.startDate, end: workout.endDate,
      distance: Self.distance(workout), setting: Self.setting(workout),
      effort: try? effort(workout), startPoint: try? startPoint(workout)
    )
  }

  private static func kind(_ activity: HKWorkoutActivityType) -> WorkoutRecord.Kind {
    switch activity {
    case .running: .running
    case .swimBikeRun: .multisport
    default: .other
    }
  }

  private static func distance(_ workout: HKWorkout) -> Distance? {
    workout.statistics(for: HealthTypes.distance)?.sumQuantity()
      .map { Distance(metres: $0.doubleValue(for: .meter())) }
  }

  private static func setting(_ workout: HKWorkout) -> WorkoutSetting {
    switch workout.metadata?[HKMetadataKeyIndoorWorkout] as? Bool {
    case true?: .indoors
    case false?: .outdoors
    case nil: .unknown
    }
  }

  private func effort(_ workout: HKWorkout) async throws -> Double? {
    let related = HKQuery.predicateForWorkoutEffortSamplesRelated(workout: workout, activity: nil)
    let query = HKSampleQueryDescriptor(
      predicates: [.quantitySample(type: HealthTypes.effort, predicate: related)],
      sortDescriptors: [SortDescriptor(\.endDate, order: .reverse)], limit: 1
    )
    return try await query.result(for: store).first?.quantity.doubleValue(for: .appleEffortScore())
  }

  /// The route's first point, which `StartPoint` rounds as it is made. The
  /// rest of the route is not read.
  private func startPoint(_ workout: HKWorkout) async throws -> StartPoint? {
    let query = HKSampleQueryDescriptor(
      predicates: [.workoutRoute(HKQuery.predicateForObjects(from: workout))],
      sortDescriptors: [SortDescriptor(\.startDate)], limit: 1
    )
    guard let route = try await query.result(for: store).first else { return nil }
    for try await place in HKWorkoutRouteQueryDescriptor(route).results(for: store) {
      return StartPoint(latitude: place.coordinate.latitude, longitude: place.coordinate.longitude)
    }
    return nil
  }
}
