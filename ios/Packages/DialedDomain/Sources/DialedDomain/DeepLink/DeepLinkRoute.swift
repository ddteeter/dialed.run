public import Foundation

/// Where something outside the app's own screens asks it to go. Bell kinds,
/// kits and profiles are cases to add.
public enum DeepLinkRoute: Equatable, Sendable {
  /// A run to log, from the notification that asked about it.
  case finishedRun(UUID)
  /// The app's notification switches, from iOS's own Settings.
  case notificationSettings

  private static let finishedRunKey = "finishedRun"

  /// Reads what a notification carries. Nothing for a payload that is not
  /// one of ours, or that an older build left behind: the app then just
  /// opens.
  public init?(payload: [String: String]) {
    guard let workout = payload[Self.finishedRunKey].flatMap(UUID.init(uuidString:)) else {
      return nil
    }
    self = .finishedRun(workout)
  }

  static func payload(finishedRun workout: UUID) -> [String: String] {
    [finishedRunKey: workout.uuidString]
  }
}

/// The step a run is logged from.
public enum LogStep: Sendable {
  case attachKit
  case verdict

  /// A run that has a kit already goes straight to its verdict (S-15).
  public init(hasKit: Bool) {
    self = hasKit ? .verdict : .attachKit
  }
}
