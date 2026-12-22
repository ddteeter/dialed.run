/// Whether the runner has been asked for their runs in Apple Health. It
/// never says what they answered, because iOS does not tell the app.
public enum HealthSetup: Sendable {
  /// This device has no Apple Health.
  case unavailable
  case notAsked
  case asked
}

/// What Log a run shows (round iOS-1, item 10f). Entering a run by hand is
/// offered beside every one of them.
public enum RunsToLog: Equatable, Sendable {
  case byHandOnly
  /// "Get your runs from Apple Health".
  case offerHealth
  /// "No runs to log yet", and where to check the setting.
  case noneYet
  case ready([WaitingRun])

  public init(_ setup: HealthSetup, ready: [WaitingRun]) {
    self = switch setup {
    case .unavailable: .byHandOnly
    case .notAsked: .offerHealth
    case .asked: ready.isEmpty ? .noneYet : .ready(ready)
    }
  }
}
