public import DialedPlatform
public import Foundation
import Synchronization

/// A clock that moves on by `step` each time it is read, starting at
/// `start`, so a test can tell a first read from a later one.
public final class TickingClock: Clock {
  private let reads = Mutex(0)
  private let start: Date
  private let step: TimeInterval

  public init(from start: Date, step: TimeInterval) {
    self.start = start
    self.step = step
  }

  public func now() -> Date {
    let count = reads.withLock { reads in
      defer { reads += 1 }
      return reads
    }
    return start.addingTimeInterval(step * TimeInterval(count))
  }
}
