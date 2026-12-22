import DialedDomain
import Foundation
import Testing

/// Ids in the order they are asked for.
private func ids() -> () -> RunID {
  var generator = SystemRandomNumberGenerator()
  return { RunID(at: noonish, using: &generator) }
}

private func batch(_ records: WorkoutRecord...) -> WorkoutBatch {
  WorkoutBatch(records: records, next: .after(Data([1])))
}

/// A run of `minutes` that ended that long before `noonish`.
private func run(endedAgo: TimeInterval = 0, minutes: Double = 60, id: UUID = UUID()) -> WorkoutRecord {
  let end = noonish - endedAgo
  return WorkoutRecord(
    id: id, kind: .running, start: end - minutes * 60, end: end,
    distance: nil, setting: .unknown, effort: nil, startPoint: nil
  )
}

private let twelveHours: TimeInterval = 12 * 60 * 60

private extension HealthIntake {
  /// Takes `batch` in at `now`, with nothing known from elsewhere.
  @discardableResult
  mutating func take(_ batch: WorkoutBatch, now: Date = noonish) -> [WaitingRun] {
    take(batch, now: now, known: [], newID: ids())
  }
}

struct HealthIntakeTests {
  @Test func `it starts with nothing read and nothing waiting`() {
    let intake = HealthIntake()
    #expect(intake.anchor == .startingNow)
    #expect(!intake.hasReadARun)
    #expect(intake.ready(at: noonish).isEmpty)
  }

  @Test func `a new run is asked about, and waits under the id it was given`() throws {
    var intake = HealthIntake()
    var generator = SystemRandomNumberGenerator()
    let id = RunID(at: noonish, using: &generator)
    let found = intake.take(batch(.run()), now: noonish, known: []) { id }
    let candidate = try WorkoutCandidate(.run(), now: noonish, known: [])
    #expect(found == [WaitingRun(runID: id, candidate: candidate)])
    #expect(intake.ready(at: noonish) == found)
    #expect(intake.anchor == .after(Data([1])))
    #expect(intake.hasReadARun)
  }

  @Test func `a run read a second time is not asked about again, and keeps its id`() {
    var intake = HealthIntake()
    let first = intake.take(batch(.run()))
    let found = intake.take(batch(.run()))
    #expect(found.isEmpty)
    #expect(intake.ready(at: noonish) == first)
  }

  @Test func `one run that two apps saved is asked about once`() {
    var intake = HealthIntake()
    let found = intake.take(batch(run(), run(endedAgo: 20)))
    #expect(found.count == 1)
    let again = intake.take(batch(run(endedAgo: 40)))
    #expect(again.isEmpty)
  }

  @Test func `a run known from elsewhere is not asked about`() {
    var intake = HealthIntake()
    let known = RunInterval(start: noonish - 3600, duration: RunDuration(seconds: 3600))
    let found = intake.take(batch(run()), now: noonish, known: [known], newID: ids())
    #expect(found.isEmpty)
    #expect(intake.ready(at: noonish).isEmpty)
  }

  @Test func `other workouts are passed over, and are no sign that runs can be read`() {
    var intake = HealthIntake()
    let found = intake.take(batch(.run(kind: .other), .run(kind: .multisport)))
    #expect(found.isEmpty)
    #expect(!intake.hasReadARun)
  }

  @Test func `an old run is not asked about, but shows that runs can be read, for good`() {
    var intake = HealthIntake()
    let found = intake.take(batch(run(endedAgo: twelveHours + 1)))
    #expect(found.isEmpty)
    #expect(intake.hasReadARun)
    intake.take(batch())
    #expect(intake.hasReadARun)
  }

  @Test func `the latest run is first, whatever order they were read in`() {
    var intake = HealthIntake()
    let runs = [run(endedAgo: 20000), run(endedAgo: 0), run(endedAgo: 10000)]
    intake.take(WorkoutBatch(records: runs, next: .startingNow))
    let ends = intake.ready(at: noonish).map(\.candidate.id)
    #expect(ends == [runs[1].id, runs[2].id, runs[0].id])
  }

  @Test func `a run waits twelve hours and no longer`() {
    var intake = HealthIntake()
    intake.take(batch(run()))
    #expect(intake.ready(at: noonish + twelveHours).count == 1)
    #expect(intake.ready(at: noonish + twelveHours + 1).isEmpty)
  }

  @Test func `a run that has waited too long is forgotten at the next look`() {
    var intake = HealthIntake()
    intake.take(batch(run()))
    intake.take(batch(), now: noonish + twelveHours + 1)
    // Asked at the earlier time, so only a run dropped for good is missing.
    #expect(intake.ready(at: noonish).isEmpty)
  }

  @Test func `a logged run stops waiting, and the others go on`() {
    var intake = HealthIntake()
    let early = run(endedAgo: 10000), late = run()
    intake.take(batch(early, late))
    intake.logged(late.id)
    #expect(intake.ready(at: noonish).map(\.candidate.id) == [early.id])
  }

  @Test func `a copy that arrives after its run was logged is not asked about`() {
    var intake = HealthIntake()
    let logged = run()
    intake.take(batch(logged))
    intake.logged(logged.id)
    let found = intake.take(batch(run(endedAgo: 30)), now: noonish + 600)
    #expect(found.isEmpty)
  }

  @Test func `logged runs are remembered no longer than a run may be asked about`() {
    var intake = HealthIntake()
    let first = run()
    intake.take(batch(first))
    intake.logged(first.id)
    intake.take(batch(), now: noonish + twelveHours + 1)
    // The clock is put back, so that only what was remembered can refuse it.
    let found = intake.take(batch(run()))
    #expect(found.count == 1)
  }

  @Test func `logging a run that is not waiting changes nothing`() {
    var intake = HealthIntake()
    intake.take(batch(run()))
    let before = intake
    intake.logged(UUID())
    #expect(intake == before)
  }

  @Test func `reading a run again fills in what came late, under the same id`() throws {
    var intake = HealthIntake()
    let bare = run(), other = run(endedAgo: 10000)
    let found = intake.take(batch(other, bare))
    let whole = WorkoutRecord(
      id: bare.id, kind: .running, start: bare.start, end: bare.end,
      distance: Distance(metres: 10000), setting: .outdoors, effort: 7,
      startPoint: StartPoint(latitude: 41.88, longitude: -87.63)
    )
    intake.reread(whole, now: noonish)
    let ready = intake.ready(at: noonish)
    #expect(ready.map(\.runID) == [found[1].runID, found[0].runID])
    #expect(try ready[0].candidate == WorkoutCandidate(whole, now: noonish, known: []))
    #expect(ready[1] == found[0])
  }

  @Test func `a reading that is no run to ask about, or not waiting, changes nothing`() {
    var intake = HealthIntake()
    let waiting = run()
    intake.take(batch(waiting))
    let before = intake
    intake.reread(waiting, now: noonish + twelveHours + 1)
    intake.reread(run(), now: noonish)
    #expect(intake == before)
  }
}

struct RunsToLogTests {
  @Test func `what Log a run shows follows from what was asked and what is ready`() {
    var intake = HealthIntake()
    let runs = intake.take(batch(run()))
    #expect(RunsToLog(.unavailable, ready: runs) == .byHandOnly)
    #expect(RunsToLog(.notAsked, ready: []) == .offerHealth)
    #expect(RunsToLog(.asked, ready: []) == .noneYet)
    #expect(RunsToLog(.asked, ready: runs) == .ready(runs))
  }
}
