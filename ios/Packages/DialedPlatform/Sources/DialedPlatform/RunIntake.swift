public import DialedDomain
public import Foundation

/// Notices finished runs: reads what is new in Apple Health, keeps it, and
/// asks about it. It sends nothing. A run leaves the phone only through
/// `Outbox`, when the runner logs it. Nothing that goes wrong in here is
/// reported either: it all handles what Health said.
public actor RunIntake {
  /// What came of a look at Apple Health.
  public enum Check: Sendable {
    case done
    /// The runner has not been asked for their runs, so nothing was read.
    case notSetUp
    /// Health or the store could not be read or written, as when the phone
    /// is locked. Nothing is lost: the next look starts from the same place.
    case tryAgain
  }

  private let source: any WorkoutSource
  private let access: any HealthAccess
  private let store: any RunIntakeStore
  private let prompts: any NotificationScheduler
  private let known: any KnownRuns
  private let clock: any Clock
  private let telemetry: any Telemetry
  private let looked: @Sendable () async -> Void
  private var last: Task<Void, Never>?

  /// `looked` is told each time a look has ended, whatever came of it.
  public init(
    source: any WorkoutSource, access: any HealthAccess, store: any RunIntakeStore,
    prompts: any NotificationScheduler, known: any KnownRuns, clock: any Clock,
    telemetry: any Telemetry, looked: @escaping @Sendable () async -> Void
  ) {
    self.source = source
    self.access = access
    self.store = store
    self.prompts = prompts
    self.known = known
    self.clock = clock
    self.telemetry = telemetry
    self.looked = looked
  }

  /// Looks for new runs and asks about each. The app calls `RunWatch.look()`,
  /// which says when, and an alert calls this.
  public func check() async -> Check {
    let check = await inTurn { await $0.readNew() }
    await looked()
    return check
  }

  /// The runs ready to log, the latest first.
  public func ready() async throws -> [WaitingRun] {
    try await telemetry.privately(.health) { try await store.load().ready(at: clock.now()) }
  }

  /// Those, and the ones out of sight that a runner may still have open.
  public func held() async throws -> [WaitingRun] {
    try await store.load().held(at: clock.now())
  }

  /// The run the runner opened, with what Health has learned of it since; or
  /// nothing when it is no longer waiting. When Health cannot be read, the
  /// run is as it was first read.
  public func open(_ workout: UUID) async throws -> WaitingRun? {
    try await inTurn { try await $0.reread(workout) }
  }

  /// The runner attached a kit. It waits on for its verdict, and its
  /// notification has done its work.
  public func attachedKit(to workout: UUID) async throws {
    try await inTurn { try await $0.settle(workout) { $0.attachedKit(to: workout) } }
  }

  /// The server takes no more runs today, so it waits for another day. The
  /// runner has opened it, so its notification has done its work.
  public func pastLimit(_ workout: UUID) async throws {
    try await inTurn { try await $0.settle(workout) { $0.pastLimit(workout) } }
  }

  /// Its verdict is saved, here or on the web.
  public func logged(_ workout: UUID) async throws {
    try await inTurn { try await $0.settle(workout) { $0.logged(workout) } }
  }

  /// Forgets this runner's runs, so that the next one to sign in is neither
  /// shown them nor asked about any from before. Not for a launch that only
  /// finds the same runner still signed in: it would lose their runs.
  public func forgetAll() async throws {
    try await inTurn { try await $0.startOver() }
  }

  private func readNew() async -> Check {
    do {
      guard try await access.setup() == .asked else { return .notSetUp }
      var intake = try await store.load()
      let batch = try await source.workouts(after: intake.anchor)
      let recent = batch.records.isEmpty ? [] : await known.recent()
      let now = clock.now()
      var generator = SystemRandomNumberGenerator()
      let found = intake.take(batch, now: now, known: recent) {
        RunID(at: now, using: &generator)
      }
      // Kept before it is asked about, so a notification never opens on a
      // run the list does not have.
      try await store.save(intake)
      for run in found {
        await prompts.post(.finishedRun(run.candidate.id))
      }
      return .done
    } catch {
      return .tryAgain
    }
  }

  private func reread(_ workout: UUID) async throws -> WaitingRun? {
    var intake = try await store.load()
    // Health is asked only about a run it already gave this runner.
    let isWaiting = intake.ready(at: clock.now()).contains { $0.candidate.id == workout }
    if isWaiting, let record = try? await source.workout(workout) {
      intake.reread(record, now: clock.now())
      try await store.save(intake)
    }
    return intake.ready(at: clock.now()).first { $0.candidate.id == workout }
  }

  private func settle(
    _ workout: UUID, _ change: (inout HealthIntake) -> Void
  ) async throws {
    var intake = try await store.load()
    change(&intake)
    try await store.save(intake)
    await prompts.withdraw(.finishedRun(workout))
  }

  private func startOver() async throws {
    // First, so that a store that cannot be emptied leaves no run on show.
    await prompts.withdrawAll()
    try await store.forget()
  }

  /// Runs `work` after whatever was asked before it. An actor lets another
  /// call in at every `await`, and two that loaded the same intake would each
  /// save over the other.
  private func inTurn<Answer: Sendable, Failure: Error>(
    _ work: @escaping @Sendable (isolated RunIntake) async throws(Failure) -> Answer
  ) async throws(Failure) -> Answer {
    let before = last
    let mine = Task { () async -> Result<Answer, Failure> in
      await before?.value
      return await telemetry.privately(.health) {
        do throws(Failure) {
          return try await .success(work(self))
        } catch {
          return .failure(error)
        }
      }
    }
    last = Task { _ = await mine.value }
    return try await mine.value.get()
  }
}
