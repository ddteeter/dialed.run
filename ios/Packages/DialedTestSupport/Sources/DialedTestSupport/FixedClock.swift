public import DialedPlatform
public import Foundation

/// A clock stopped at one instant, for tests and debug scenarios.
public struct FixedClock: Clock {
  public let instant: Date

  public init(_ instant: Date) {
    self.instant = instant
  }

  public func now() -> Date {
    instant
  }
}
