public import Foundation

/// How far through the runner's workouts the app has read.
public enum WorkoutAnchor: Equatable, Sendable {
  /// Nothing read yet. Reading from here gives no workouts, only the next
  /// anchor, so a runner who has just said yes is not asked about old runs.
  case startingNow
  /// A place only the source that gave it can read.
  case after(Data)
}

/// The workouts since an anchor, and the anchor to read from next.
public struct WorkoutBatch: Equatable, Sendable {
  public let records: [WorkoutRecord]
  public let next: WorkoutAnchor

  public init(records: [WorkoutRecord], next: WorkoutAnchor) {
    self.records = records
    self.next = next
  }
}
