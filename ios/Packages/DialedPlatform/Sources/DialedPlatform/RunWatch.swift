import DialedDomain

/// Keeps watch for finished runs: a look at what is new now, and Apple
/// Health's alerts from then on.
///
/// Apple refuses an observer until the runner has been asked for their runs,
/// and says nothing more to it once they have. So the alerts start with the
/// first look after the question, not at a launch before it.
public actor RunWatch {
  private let access: any HealthAccess
  private let alerts: any WorkoutAlerts
  private let intake: RunIntake
  private var isWatching = false

  public init(access: any HealthAccess, alerts: any WorkoutAlerts, intake: RunIntake) {
    self.access = access
    self.alerts = alerts
    self.intake = intake
  }

  /// Call it at launch, when the phone is unlocked, when the app comes to the
  /// front, and as soon as `HealthAccess.ask()` returns: "from now on" starts
  /// at the first look, and a run finished before that is taken for an old
  /// one. Not while nobody is signed in.
  public func look() async -> RunIntake.Check {
    let isAsked = await (try? access.setup()) == .asked
    let check = await intake.check()
    if isAsked, !isWatching {
      // Also where it throws: alerts then come while the app is open, and a
      // second observer would only repeat them.
      isWatching = true
      try? await alerts.start { [intake] in _ = await intake.check() }
    }
    return check
  }
}
