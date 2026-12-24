public import Foundation

/// A run the phone noticed and the runner has not finished logging. Nothing
/// about it leaves the phone until they open it to log.
public struct WaitingRun: Equatable, Sendable {
  /// The id it is sent under, the same on every retry.
  public let runID: RunID
  public fileprivate(set) var candidate: WorkoutCandidate
  /// Whether the runner has attached a kit, so that only its verdict is missing.
  public fileprivate(set) var hasKit: Bool
  /// Whether the server refused it with the day's limit, and the runner was
  /// told to log it tomorrow.
  fileprivate(set) var isPastLimit: Bool

  public init(
    runID: RunID, candidate: WorkoutCandidate, hasKit: Bool = false, isPastLimit: Bool = false
  ) {
    self.runID = runID
    self.candidate = candidate
    self.hasKit = hasKit
    self.isPastLimit = isPastLimit
  }

  /// Whether it ended within 12 hours, which is as long as the Feed's line may
  /// name it (iOS-1 item 10g).
  public func isRecent(at now: Date) -> Bool {
    WorkoutCandidate.isRecent(endedAt: candidate.interval.end, now: now)
  }

  /// A run with a kit waits for its verdict however old it is (owner,
  /// 2026-12-22, #1972). So does one that was promised another day, also once
  /// it is sent: its kit is still to come.
  fileprivate func isReady(at now: Date) -> Bool {
    hasKit || isPastLimit || isRecent(at: now)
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

  /// The intake as it was kept. A run that no longer reads as one is left out.
  public init(_ kept: KeptIntake) {
    anchor = kept.anchor
    hasReadARun = kept.hasReadARun
    waiting = kept.waiting.compactMap(WaitingRun.init)
    justLogged = kept.justLogged
  }

  /// All of it, for a store to keep.
  public var kept: KeptIntake {
    KeptIntake(
      anchor: anchor, hasReadARun: hasReadARun, waiting: waiting.map(\.kept),
      justLogged: justLogged
    )
  }

  /// The runs that may still be logged from here, the latest first.
  public func ready(at now: Date) -> [WaitingRun] {
    waiting
      .filter { $0.isReady(at: now) }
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
  /// run to ask about changes nothing, nor does one of a run with a kit: it
  /// stays as it was logged.
  public mutating func reread(_ record: WorkoutRecord, now: Date) {
    guard let index = waiting.firstIndex(where: { $0.candidate.id == record.id && !$0.hasKit }),
          let candidate = try? WorkoutCandidate(record, now: now, known: []) else { return }
    waiting[index].candidate = candidate
  }

  /// The runner attached a kit, so it waits for its verdict.
  public mutating func attachedKit(to workout: UUID) {
    for index in waiting.indices where waiting[index].candidate.id == workout {
      waiting[index].hasKit = true
    }
  }

  /// The server takes no more runs today, so this one waits for another day.
  public mutating func pastLimit(_ workout: UUID) {
    for index in waiting.indices where waiting[index].candidate.id == workout {
      waiting[index].isPastLimit = true
    }
  }

  /// Its verdict is saved, so it is not waiting, and its copies are not asked
  /// about.
  public mutating func logged(_ workout: UUID) {
    justLogged += waiting.filter { $0.candidate.id == workout }.map(\.candidate.interval)
    waiting.removeAll { $0.candidate.id == workout }
  }
}
