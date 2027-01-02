import DialedDomain
import DialedPlatform
import Foundation
import Testing

struct RunIntakeTests {
  private let phone = FakePhone()
  private let intake: RunIntake
  private let looks: LookCount

  @MainActor
  init() {
    let looks = LookCount()
    self.looks = looks
    intake = RunIntake(
      source: phone, access: phone, store: phone,
      prompts: phone, known: phone, clock: StoppedClock(instant: noonish),
      telemetry: NoTelemetry()
    ) { await looks.add() }
  }

  @Test func `a new run is kept, then asked about`() async throws {
    let new = run()
    await phone.set { $0.batches = [WorkoutBatch(records: [new], next: place(1))] }
    #expect(await intake.check() == .done)
    #expect(await phone.events == [.read(.startingNow), .saved, .posted(.finishedRun(new.id))])
    #expect(try await intake.ready().map(\.candidate.id) == [new.id])
  }

  @Test func `a look that ended is told, whatever came of it`() async {
    await phone.set { $0.permission = .notAsked }
    #expect(await intake.check() == .notSetUp)
    #expect(await looks.ended == 1)
    await phone.set { $0.permission = .asked }
    _ = await intake.check()
    #expect(await looks.ended == 2)
  }

  @Test func `each look starts where the last one ended`() async {
    await phone.set {
      $0.batches = [WorkoutBatch(records: [], next: place(1)), WorkoutBatch(records: [], next: place(2))]
    }
    _ = await intake.check()
    _ = await intake.check()
    _ = await intake.check()
    #expect(await phone.events.filter { $0 != .saved } == [
      .read(.startingNow), .read(place(1)), .read(place(2))
    ])
  }

  @Test(arguments: [HealthSetup.notAsked, .unavailable])
  func `nothing is read before the runner has been asked`(permission: HealthSetup) async {
    await phone.set { $0.permission = permission }
    #expect(await intake.check() == .notSetUp)
    #expect(await phone.events.isEmpty)
  }

  @Test func `a locked phone loses nothing: the next look finds the run`() async {
    let new = run()
    await phone.set {
      $0.batches = [WorkoutBatch(records: [new], next: place(1))]
      $0.isLocked = true
    }
    #expect(await intake.check() == .tryAgain)
    #expect(await phone.events == [.read(.startingNow)])
    await phone.set { $0.isLocked = false }
    #expect(await intake.check() == .done)
    #expect(await phone.events.last == .posted(.finishedRun(new.id)))
  }

  @Test func `a run that could not be kept is not asked about`() async {
    await phone.set {
      $0.batches = [WorkoutBatch(records: [run()], next: place(1))]
      $0.canSave = false
    }
    #expect(await intake.check() == .tryAgain)
    #expect(await phone.events == [.read(.startingNow)])
  }

  @Test func `a run known from elsewhere is not asked about`() async {
    await phone.set {
      $0.batches = [WorkoutBatch(records: [run()], next: place(1))]
      $0.recentRuns = [RunInterval(start: noonish - 3600, duration: RunDuration(seconds: 3600))]
    }
    #expect(await intake.check() == .done)
    #expect(await phone.events == [.read(.startingNow), .saved])
  }

  /// As Garmin Connect writes one: hours late, with no route, effort or
  /// setting.
  @Test(arguments: [(11.0, true), (13.0, false)])
  func `a run that reaches Health late is asked about within 12 hours of its end`(
    hours: Double, isAsked: Bool
  ) async throws {
    let late = run(endedAgo: hours * 3600)
    await phone.set { $0.batches = [WorkoutBatch(records: [late], next: place(1))] }
    #expect(await intake.check() == .done)
    #expect(await phone.events.contains(.posted(.finishedRun(late.id))) == isAsked)
    #expect(try await intake.ready().map(\.candidate.id) == (isAsked ? [late.id] : []))
  }

  @Test func `the recent runs are asked for only when there is a new one`() async {
    await phone.set {
      $0.batches = [WorkoutBatch(records: [], next: place(1)), WorkoutBatch(records: [run()], next: place(2))]
    }
    #expect(await intake.check() == .done)
    #expect(await phone.timesAskedForRecent == 0)
    #expect(await intake.check() == .done)
    #expect(await phone.timesAskedForRecent == 1)
  }

  @Test func `looks asked for at once take turns, so none saves over another`() async throws {
    let first = run(endedAgo: 10000), second = run()
    await phone.set {
      $0.batches = [
        WorkoutBatch(records: [first], next: place(1)), WorkoutBatch(records: [second], next: place(2))
      ]
    }
    async let one = intake.check()
    async let other = intake.check()
    _ = await (one, other)
    #expect(try await intake.ready().map(\.candidate.id) == [second.id, first.id])
    #expect(await phone.events == [
      .read(.startingNow), .saved, .posted(.finishedRun(first.id)),
      .read(place(1)), .saved, .posted(.finishedRun(second.id))
    ])
  }

  @Test func `opening a run reads it again, and keeps what came late`() async throws {
    let new = run()
    let rated = run(id: new.id, effort: 7)
    await phone.set {
      $0.batches = [WorkoutBatch(records: [new], next: place(1))]
      $0.records = [rated]
    }
    _ = await intake.check()
    #expect(try await intake.open(new.id)?.candidate.effort == 7)
    #expect(try await intake.ready().first?.candidate.effort == 7)
  }

  @Test func `a run still opens when Health cannot be read, or no longer has it`() async throws {
    let new = run()
    await phone.set { $0.batches = [WorkoutBatch(records: [new], next: place(1))] }
    _ = await intake.check()
    #expect(try await intake.open(new.id)?.candidate.id == new.id)
    await phone.set { $0.isLocked = true }
    #expect(try await intake.open(new.id)?.candidate.id == new.id)
  }

  @Test func `a run that is not waiting does not open`() async throws {
    let new = run()
    await phone.set {
      $0.batches = [WorkoutBatch(records: [new], next: place(1))]
      $0.records = [run()]
    }
    _ = await intake.check()
    #expect(try await intake.open(UUID()) == nil)
  }

  @Test func `a run past its 12 hours is held, and does not open`() async throws {
    let late = run()
    await phone.set { $0.batches = [WorkoutBatch(records: [late], next: place(1))] }
    _ = await intake.check()
    let later = RunIntake(
      source: phone, access: phone, store: phone, prompts: phone, known: phone,
      clock: StoppedClock(instant: noonish + 13 * 3600), telemetry: NoTelemetry()
    ) {}
    #expect(try await later.ready().isEmpty)
    #expect(try await later.open(late.id) == nil)
    #expect(try await later.held().map(\.candidate.id) == [late.id])
  }

  @Test func `a logged run leaves the list, and its notification is taken back`() async throws {
    let new = run()
    await phone.set { $0.batches = [WorkoutBatch(records: [new], next: place(1))] }
    _ = await intake.check()
    try await intake.logged(new.id)
    #expect(try await intake.ready().isEmpty)
    #expect(await phone.events.suffix(2) == [.saved, .withdrew(.finishedRun(new.id))])
  }

  @Test func `a run given a kit stays in the list, and its notification is taken back`() async throws {
    let new = run()
    await phone.set { $0.batches = [WorkoutBatch(records: [new], next: place(1))] }
    _ = await intake.check()
    try await intake.attachedKit(to: new.id)
    #expect(try await intake.ready().map(\.hasKit) == [true])
    #expect(await phone.events.suffix(2) == [.saved, .withdrew(.finishedRun(new.id))])
  }

  @Test func `a run past the day's limit waits for another day`() async throws {
    let new = run(endedAgo: 11 * 3600)
    await phone.set { $0.batches = [WorkoutBatch(records: [new], next: place(1))] }
    _ = await intake.check()
    try await intake.pastLimit(new.id)
    #expect(await phone.kept.ready(at: noonish + 24 * 3600).map(\.candidate.id) == [new.id])
    #expect(await phone.events.suffix(2) == [.saved, .withdrew(.finishedRun(new.id))])
  }

  @Test func `forgetting a runner leaves nothing for the next one`() async throws {
    await phone.set { $0.batches = [WorkoutBatch(records: [run()], next: place(1))] }
    _ = await intake.check()
    try await intake.forgetAll()
    #expect(await phone.kept == HealthIntake())
    #expect(await phone.events.suffix(2) == [.withdrewAll, .forgot])
  }

  @Test func `a look under way when a runner is forgotten does not bring their runs back`() async throws {
    await phone.set { $0.batches = [WorkoutBatch(records: [run()], next: place(1))] }
    let check = Task { await intake.check() }
    while await phone.events.isEmpty {
      await Task.yield()
    }
    try await intake.forgetAll()
    _ = await check.value
    #expect(await phone.kept == HealthIntake())
  }

  @Test func `runs that could not be forgotten are said so, and none is left on show`() async {
    await phone.set { $0.canSave = false }
    await #expect(throws: Failed.self) { try await intake.forgetAll() }
    #expect(await phone.events == [.withdrewAll])
  }

  @Test func `a log that could not be kept says so, and the notification stays`() async {
    await phone.set { $0.canSave = false }
    await #expect(throws: Failed.self) { try await intake.logged(UUID()) }
    #expect(await phone.events.isEmpty)
  }
}
