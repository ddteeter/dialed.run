public import Foundation

/// A run the phone noticed and the runner has not logged. It stays on the
/// phone until they open it to log.
public struct WaitingRun: Equatable, Sendable {
  /// The id it is sent under, the same on every retry.
  public let runID: RunID
  public fileprivate(set) var candidate: WorkoutCandidate

  public init(runID: RunID, candidate: WorkoutCandidate) {
    self.runID = runID
    self.candidate = candidate
  }
}

/// What the app remembers of Apple Health between one look and the next, and
/// the rules for which runs are ready to log.
public struct HealthIntake: Equatable, Sendable {
  /// Where to read from next.
  public private(set) var anchor = WorkoutAnchor.startingNow
  /// Whether Health has ever given the app a run (Q-04). iOS never says that
  /// reading was refused, so this is the only sign that it was allowed.
  public private(set) var hasReadARun = false

  private var waiting: [WaitingRun] = []
  private var justLogged: [RunInterval] = []

  public init() {}

  /// The runs that may still be logged from here, the latest first.
  public func ready(at now: Date) -> [WaitingRun] {
    waiting
      .filter { WorkoutCandidate.isRecent(endedAt: $0.candidate.interval.end, now: now) }
      .sorted { $0.candidate.interval.end > $1.candidate.interval.end }
  }

  /// Takes in what was read, and answers the runs to ask about: those not
  /// seen before. A run that two apps wrote to Health is one run, also when
  /// the second copy comes after the first was logged. `known` is the
  /// runner's recent runs from anywhere else.
  public mutating func take(
    _ batch: WorkoutBatch, now: Date, known: [RunInterval], newID: () -> RunID
  ) -> [WaitingRun] {
    anchor = batch.next
    hasReadARun = hasReadARun || batch.records.contains { $0.kind == .running }
    waiting = ready(at: now)
    justLogged = justLogged.filter { WorkoutCandidate.isRecent(endedAt: $0.end, now: now) }

    var found: [WaitingRun] = []
    for record in batch.records {
      let seen = known + justLogged + waiting.map(\.candidate.interval)
      guard let candidate = try? WorkoutCandidate(record, now: now, known: seen) else {
        continue
      }
      let run = WaitingRun(runID: newID(), candidate: candidate)
      waiting.append(run)
      found.append(run)
    }
    return found
  }

  /// Fills in what Health has learned of a waiting run since: its route and
  /// its effort can arrive after the run does. A reading that is no longer a
  /// run to ask about changes nothing.
  public mutating func reread(_ record: WorkoutRecord, now: Date) {
    guard let index = waiting.firstIndex(where: { $0.candidate.id == record.id }),
          let candidate = try? WorkoutCandidate(record, now: now, known: []) else { return }
    waiting[index].candidate = candidate
  }

  /// The runner logged it, so it is not waiting, and its copies are not
  /// asked about.
  public mutating func logged(_ workout: UUID) {
    justLogged += waiting.filter { $0.candidate.id == workout }.map(\.candidate.interval)
    waiting.removeAll { $0.candidate.id == workout }
  }
}
