import DialedDomain
import Foundation
import Testing

struct WorkoutCandidateTests {
  private let halfDay: TimeInterval = 12 * 60 * 60

  @Test func `a finished run becomes a candidate with all it knew`() throws {
    let record = WorkoutRecord.run()
    let candidate = try WorkoutCandidate(record, now: noonish, known: [])
    #expect(candidate.id == record.id)
    #expect(candidate.interval == RunInterval(start: record.start, duration: RunDuration(seconds: 3600)))
    #expect(candidate.distance == Distance(metres: 10000))
    #expect(candidate.setting == .outdoors)
    #expect(candidate.effort == 6)
    #expect(candidate.startPoint == StartPoint(latitude: 41.88, longitude: -87.63))
  }

  @Test(arguments: [
    (WorkoutRecord.run(kind: .other), WorkoutRefusal.notRunning),
    (.run(kind: .multisport), .multisport),
    (.run(start: noonish), .noLength),
    (.run(start: noonish + 60), .noLength),
    (.run(start: noonish - 0.4), .noLength)
  ])
  func `what is not a whole run is refused, and says why`(record: WorkoutRecord, why: WorkoutRefusal) {
    #expect(throws: why) { try WorkoutCandidate(record, now: noonish, known: []) }
  }

  @Test func `a run is asked about for twelve hours after it ends`() throws {
    _ = try WorkoutCandidate(.run(), now: noonish + halfDay, known: [])
    #expect(throws: WorkoutRefusal.tooOld) {
      try WorkoutCandidate(.run(), now: noonish + halfDay + 1, known: [])
    }
    #expect(WorkoutCandidate.isRecent(endedAt: noonish, now: noonish + halfDay))
    #expect(!WorkoutCandidate.isRecent(endedAt: noonish, now: noonish + halfDay + 1))
  }

  @Test func `a run that is already logged is refused among others`() {
    let other = RunInterval(start: noonish - 80000, duration: RunDuration(seconds: 1800))
    let same = RunInterval(start: noonish - 3500, duration: RunDuration(seconds: 3500))
    #expect(throws: WorkoutRefusal.alreadyKnown) {
      try WorkoutCandidate(.run(), now: noonish, known: [other, same])
    }
    #expect(throws: Never.self) {
      try WorkoutCandidate(.run(), now: noonish, known: [other])
    }
  }

  @Test func `the length is the whole time, to the nearest second`() throws {
    let record = WorkoutRecord.run(start: noonish - 1800.5)
    let candidate = try WorkoutCandidate(record, now: noonish, known: [])
    #expect(candidate.interval.duration.seconds == 1801)
  }

  @Test(arguments: [nil, Distance(metres: 0), Distance(metres: -5)])
  func `a distance of nothing is no distance`(distance: Distance?) throws {
    let candidate = try WorkoutCandidate(.run(distance: distance), now: noonish, known: [])
    #expect(candidate.distance == nil)
  }

  @Test(arguments: [
    (nil, nil), (0, nil), (0.4, nil), (0.5, 1), (1, 1), (6.4, 6), (6.5, 7),
    (10, 10), (10.4, 10), (10.5, nil), (.nan, nil)
  ] as [(Double?, Int?)])
  func `an effort is a whole number from 1 to 10, or nothing`(score: Double?, whole: Int?) throws {
    let candidate = try WorkoutCandidate(.run(effort: score), now: noonish, known: [])
    #expect(candidate.effort == whole)
  }

  @Test func `nothing said about indoors stays unknown, route or none`() throws {
    let bare = WorkoutRecord.run(setting: .unknown, startPoint: nil)
    let candidate = try WorkoutCandidate(bare, now: noonish, known: [])
    #expect(candidate.setting == .unknown)
    #expect(candidate.startPoint == nil)
  }
}

struct StartPointTests {
  @Test func `a point is rounded to two decimals on both sides of zero`() throws {
    let chicago = try #require(StartPoint(latitude: 41.87811, longitude: -87.62979))
    #expect(chicago.latitude == 41.88)
    #expect(chicago.longitude == -87.63)
    let quito = try #require(StartPoint(latitude: -0.18065, longitude: -78.46784))
    #expect(quito.latitude == -0.18)
    #expect(quito.longitude == -78.47)
  }

  @Test func `the edges of the globe are on it, and past them is no point`() {
    #expect(StartPoint(latitude: 90, longitude: 180) != nil)
    #expect(StartPoint(latitude: -90, longitude: -180) != nil)
    #expect(StartPoint(latitude: 90.01, longitude: 0) == nil)
    #expect(StartPoint(latitude: 0, longitude: -180.01) == nil)
    #expect(StartPoint(latitude: .nan, longitude: 0) == nil)
  }
}
