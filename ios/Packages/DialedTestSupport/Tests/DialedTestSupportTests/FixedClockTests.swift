import DialedTestSupport
import Foundation
import Testing

struct FixedClockTests {
  @Test func `it always reads the instant it was given`() {
    let instant = Date(timeIntervalSince1970: 1_766_275_200)
    let clock = FixedClock(instant)
    #expect(clock.now() == instant)
    #expect(clock.now() == clock.now())
  }
}

struct TickingClockTests {
  @Test func `each read is one step later than the last`() {
    let start = Date(timeIntervalSince1970: 1_766_275_200)
    let clock = TickingClock(from: start, step: 60)
    #expect(clock.now() == start)
    #expect(clock.now() == start.addingTimeInterval(60))
    #expect(clock.now() == start.addingTimeInterval(120))
  }
}
