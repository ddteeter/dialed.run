public import Foundation

/// The current time, as a dependency. Every rule that reads the time takes a
/// `Clock` through `init`, so a test fixes the time instead of waiting for it.
public protocol Clock: Sendable {
  func now() -> Date
}

extension Clock {
  /// Seconds from `start` to now; negative when `start` is in the future.
  public func elapsed(since start: Date) -> TimeInterval {
    now().timeIntervalSince(start)
  }
}
