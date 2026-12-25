/// Whether the app may show notifications. Unlike Health, iOS does say.
public enum NotificationPermission: Sendable {
  case notAsked
  case allowed
  /// Only iOS's own Settings can change this. Asking again shows nothing.
  case denied
}

/// The pages shown before Apple's two questions, Health first (round iOS-1,
/// item 10f).
public enum HealthSetupStep: Sendable {
  case health
  case notifications

  /// The next page, or nothing when there is no question left to ask.
  /// Without Health there is no finished run to notify about.
  public init?(health: HealthSetup, notifications: NotificationPermission) {
    switch (health, notifications) {
    case (.notAsked, _): self = .health
    case (.asked, .notAsked): self = .notifications
    case (.asked, _), (.unavailable, _): return nil
    }
  }
}
