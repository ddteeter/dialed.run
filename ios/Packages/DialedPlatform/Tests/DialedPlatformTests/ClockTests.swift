import DialedPlatform
import Foundation
import Testing

private struct StoppedClock: Clock {
  let instant: Date
  func now() -> Date {
    instant
  }
}

struct ClockTests {
  @Test func `elapsed counts seconds since A start`() {
    let clock = StoppedClock(instant: Date(timeIntervalSince1970: 100))
    #expect(clock.elapsed(since: Date(timeIntervalSince1970: 40)) == 60)
  }

  @Test func `elapsed is negative for A start still ahead`() {
    let clock = StoppedClock(instant: Date(timeIntervalSince1970: 100))
    #expect(clock.elapsed(since: Date(timeIntervalSince1970: 130)) == -30)
  }
}
