/// A `HealthIntake` in plain values, for a store to write and read. A run is
/// kept as the workout it was read from, so that it comes back through the
/// same rules.
public struct KeptIntake: Equatable, Sendable {
  public struct Run: Equatable, Sendable {
    public let runID: RunID
    public let record: WorkoutRecord
    public let hasKit: Bool
    public let isPastLimit: Bool

    public init(runID: RunID, record: WorkoutRecord, hasKit: Bool, isPastLimit: Bool) {
      self.runID = runID
      self.record = record
      self.hasKit = hasKit
      self.isPastLimit = isPastLimit
    }
  }

  public let anchor: WorkoutAnchor
  public let hasReadARun: Bool
  public let waiting: [Run]
  public let justLogged: [RunInterval]

  public init(
    anchor: WorkoutAnchor, hasReadARun: Bool, waiting: [Run], justLogged: [RunInterval]
  ) {
    self.anchor = anchor
    self.hasReadARun = hasReadARun
    self.waiting = waiting
    self.justLogged = justLogged
  }
}

extension WaitingRun {
  var kept: KeptIntake.Run {
    KeptIntake.Run(
      runID: runID, record: WorkoutRecord(candidate), hasKit: hasKit, isPastLimit: isPastLimit
    )
  }

  /// Nothing for a workout that is not a run.
  init?(_ kept: KeptIntake.Run) {
    let record = kept.record
    // Its age was judged when it was read, and is again by `ready(at:)`.
    guard let candidate = try? WorkoutCandidate(record, now: record.end, known: []) else {
      return nil
    }
    self.init(
      runID: kept.runID, candidate: candidate, hasKit: kept.hasKit, isPastLimit: kept.isPastLimit
    )
  }
}

private extension WorkoutRecord {
  init(_ candidate: WorkoutCandidate) {
    self.init(
      id: candidate.id, kind: .running, start: candidate.interval.start,
      end: candidate.interval.end, distance: candidate.distance, setting: candidate.setting,
      effort: candidate.effort.map(Double.init), startPoint: candidate.startPoint
    )
  }
}
