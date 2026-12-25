/// Whether the runner has been asked for their runs in Apple Health. It
/// never says what they answered, because iOS does not tell the app.
public enum HealthSetup: Sendable {
  /// This device has no Apple Health.
  case unavailable
  case notAsked
  case asked
}
