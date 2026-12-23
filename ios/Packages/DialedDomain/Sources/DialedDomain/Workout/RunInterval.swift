public import Foundation

/// When a run was under way, pauses included.
public struct RunInterval: Equatable, Sendable {
  /// How much of the shorter of two runs they share when they are one run
  /// recorded twice. The server's rule (`02-api.md`), and its answer is the
  /// one that counts: here it only saves asking about a run already logged.
  static let sharedPart = 0.5

  public let start: Date
  public let duration: RunDuration

  public init(start: Date, duration: RunDuration) {
    self.start = start
    self.duration = duration
  }

  /// Whether the two are one run. They need some time in common, so a run
  /// of no length matches nothing, nor do two that only touch.
  public func isSameRun(as other: RunInterval) -> Bool {
    let shared = min(end, other.end).timeIntervalSince(max(start, other.start))
    let shorter = Double(min(duration.seconds, other.duration.seconds))
    return shared > 0 && shared >= shorter * Self.sharedPart
  }

  private var end: Date {
    start.addingTimeInterval(Double(duration.seconds))
  }
}
