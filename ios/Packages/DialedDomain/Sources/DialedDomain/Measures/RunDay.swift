public import Foundation

/// When a run happened, read where it happened: in the zone its weather was
/// observed in, else its runner's own, else UTC. The words come from fixed
/// English tables, so the phone's language and its 24-hour setting change
/// nothing here.
public struct RunDay: Equatable, Sendable {
  private static let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
  private static let months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
  ]

  public let startedAt: Date
  public let zone: TimeZone

  /// A zone's name is a third party's answer, so one this phone does not
  /// know counts as missing.
  public init(startedAt: Date, observedZone: String?, runnerZone: String?) {
    self.startedAt = startedAt
    zone =
      observedZone.flatMap(TimeZone.init(identifier:))
        ?? runnerZone.flatMap(TimeZone.init(identifier:))
        ?? .gmt
  }

  /// "Sat Aug 29", for a row of cells in mono.
  public var label: String {
    "\(weekday) \(monthDay)"
  }

  /// "Sat, Aug 29", as a sentence has it.
  public var prose: String {
    "\(weekday), \(monthDay)"
  }

  /// "6:04 AM".
  public var clock: String {
    let hour = calendar.component(.hour, from: startedAt)
    let minute = calendar.component(.minute, from: startedAt)
    let half = hour < 12 ? "AM" : "PM"
    return "\((hour + 11) % 12 + 1):\(Wording.padded(minute)) \(half)"
  }

  private var weekday: String {
    Self.weekdays[calendar.component(.weekday, from: startedAt) - 1]
  }

  private var monthDay: String {
    let month = Self.months[calendar.component(.month, from: startedAt) - 1]
    return "\(month) \(calendar.component(.day, from: startedAt))"
  }

  private var calendar: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    return calendar
  }
}
