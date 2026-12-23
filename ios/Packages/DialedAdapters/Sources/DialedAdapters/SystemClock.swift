public import DialedPlatform
public import Foundation

/// The device's clock, behind `Clock`.
public struct SystemClock: Clock {
  public init() {}

  public func now() -> Date {
    Date.now
  }
}
