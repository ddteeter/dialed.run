import DialedDomain
import DialedTestSupport
import Foundation
import Testing

struct FakeWorkoutSourceTests {
  private let clock = FixedClock(Date(timeIntervalSince1970: 1_766_325_600))

  @Test func `a first reading gives no old runs, then the fixture's, then none`() async {
    let source = FakeWorkoutSource(.outdoorRun, clock: clock)
    let first = await source.workouts(after: .startingNow)
    #expect(first.records.isEmpty)
    let second = await source.workouts(after: first.next)
    #expect(second.records.count == 1)
    #expect(await source.workouts(after: first.next) == second)
    let third = await source.workouts(after: second.next)
    #expect(third.records.isEmpty)
    #expect(await source.workouts(after: third.next).records.isEmpty)
  }

  @Test(arguments: [
    (HealthFixture.outdoorRun, nil), (.treadmill, nil), (.bareRun, nil), (.noDistance, nil),
    (.multisport, .multisport), (.yesterday, .tooOld)
  ] as [(HealthFixture, WorkoutRefusal?)])
  func `each fixture is asked about, or refused, for its own reason`(
    fixture: HealthFixture, why: WorkoutRefusal?
  ) async throws {
    let record = try #require(await records(of: fixture).first)
    let outcome = Result { () throws(WorkoutRefusal) in
      try WorkoutCandidate(record, now: clock.now(), known: [])
    }
    switch outcome {
    case let .success(candidate):
      #expect(why == nil)
      #expect((candidate.distance == nil) == (fixture == .noDistance))
      #expect((candidate.startPoint != nil) == (fixture == .outdoorRun))
      #expect((candidate.setting == .unknown) == (fixture == .bareRun))
    case let .failure(refusal):
      #expect(refusal == why)
    }
  }

  @Test func `an empty Health has nothing`() async {
    #expect(await records(of: .empty).isEmpty)
  }

  @Test func `a workout can be read again by its id, and another's is not there`() async throws {
    let record = try #require(await records(of: .outdoorRun).first)
    let source = FakeWorkoutSource(.outdoorRun, clock: clock)
    #expect(await source.workout(record.id) == record)
    #expect(await source.workout(UUID()) == nil)
  }

  private func records(of fixture: HealthFixture) async -> [WorkoutRecord] {
    let source = FakeWorkoutSource(fixture, clock: clock)
    return await source.workouts(after: source.workouts(after: .startingNow).next).records
  }
}
