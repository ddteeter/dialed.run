import DialedDomain
import Foundation
import Testing

struct RunIntervalTests {
  private let hour = RunInterval.at(0, for: 3600)

  @Test func `two runs that share half of the shorter are one run`() {
    #expect(hour.isSameRun(as: .at(3600 - 900, for: 1800)))
    #expect(!hour.isSameRun(as: .at(3600 - 899, for: 1800)))
    #expect(hour.isSameRun(as: .at(-900, for: 1800)))
    #expect(!hour.isSameRun(as: .at(-901, for: 1800)))
  }

  @Test func `a run inside another is the same run, however short`() {
    #expect(hour.isSameRun(as: .at(1200, for: 60)))
    #expect(hour.isSameRun(as: hour))
  }

  @Test func `runs that only touch, or have no length, match nothing`() {
    #expect(!hour.isSameRun(as: .at(3600, for: 3600)))
    #expect(!hour.isSameRun(as: .at(4000, for: 60)))
    #expect(!hour.isSameRun(as: .at(1200, for: 0)))
    #expect(!RunInterval.at(1200, for: 0).isSameRun(as: .at(1200, for: 0)))
  }

  @Test func `the answer does not depend on which run is asked`() {
    let starts = stride(from: -4000.0, through: 4000, by: 250)
    let lengths = [0, 1, 250, 500, 1800, 3600, 7200]
    for start in starts {
      for length in lengths {
        let other = RunInterval.at(start, for: length)
        #expect(hour.isSameRun(as: other) == other.isSameRun(as: hour))
      }
    }
  }
}

private extension RunInterval {
  static func at(_ seconds: TimeInterval, for length: Int) -> RunInterval {
    RunInterval(start: noonish + seconds, duration: RunDuration(seconds: length))
  }
}
