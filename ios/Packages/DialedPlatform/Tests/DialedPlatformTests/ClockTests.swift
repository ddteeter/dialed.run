import DialedPlatform
import Foundation
import Testing

private struct At: Clock {
  let instant: Date
  func now() -> Date { instant }
}

struct ClockTests {
  @Test func elapsedCountsSecondsSinceAStart() {
    let clock = At(instant: Date(timeIntervalSince1970: 100))
    #expect(clock.elapsed(since: Date(timeIntervalSince1970: 40)) == 60)
  }

  @Test func elapsedIsNegativeForAStartStillAhead() {
    let clock = At(instant: Date(timeIntervalSince1970: 100))
    #expect(clock.elapsed(since: Date(timeIntervalSince1970: 130)) == -30)
  }
}
