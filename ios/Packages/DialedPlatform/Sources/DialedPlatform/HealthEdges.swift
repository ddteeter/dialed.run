public import DialedDomain

/// The runner's permission to read their runs from Apple Health.
public protocol HealthAccess: Sendable {
  /// Whether the runner has been asked. Not what they said: iOS never tells.
  func setup() async throws -> HealthSetup
  /// Shows Apple's sheet, once. Asking again after that shows nothing.
  func ask() async throws
}

/// Apple Health's word that a workout was saved, also while the app is
/// closed. It comes with no workout: what is new is read from the source.
public protocol WorkoutAlerts: Sendable {
  /// Calls `changed` after each save, from now on. iOS stops waking an app
  /// that does not say it has finished, so the adapter says so once
  /// `changed` returns, whatever came of it. `RunWatch` starts it, once in
  /// every launch: it does nothing before the runner has been asked.
  func start(_ changed: @escaping @Sendable () async -> Void) async throws
}

/// Where the intake is kept between launches, for the signed-in runner.
public protocol RunIntakeStore: Sendable {
  /// A new `HealthIntake` when nothing was kept. Throws when it cannot be
  /// read now, so that nothing kept is taken for nothing there.
  func load() async throws -> HealthIntake
  func save(_ intake: HealthIntake) async throws
  /// Keeps nothing. It writes nothing either, so that a phone with no space
  /// left can forget.
  func forget() async throws
}

/// The runner's recent runs that did not come from this phone's Health, as
/// far as the app holds them.
public protocol KnownRuns: Sendable {
  func recent() async -> [RunInterval]
}
