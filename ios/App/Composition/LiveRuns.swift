import DialedAdapters
import DialedAPI
import DialedPlatform
import DialedRunStore
import Foundation

/// What notices finished runs and logs them, over this phone's Apple Health
/// and the server. Building it reads nothing and asks nothing: `watch.look()`
/// starts it.
struct LiveRuns {
  /// What Log a run needs.
  let edges: RunEdges
  let watch: RunWatch
  /// To be told who is signed in. Until it is, no run is read or shown.
  let ownership: any RunOwnership

  /// `folder` is where the runner's own files are kept. `notifications` is
  /// made before the app finishes launching, and kept. `looks` counts each look
  /// that has ended.
  init(
    server: DialedClient, notifications: SystemNotifications, folder: URL,
    clock: any DialedPlatform.Clock, telemetry: any Telemetry, looks: LookCount
  ) {
    let owner = RunOwnerFile(folder.appending(path: "runs.owner"))
    let access = RunnerHealth(
      HealthKitAccess(), owner: owner, file: folder.appending(path: "runs.health")
    )
    let intake = RunIntake(
      source: HealthKitWorkoutSource(), access: access,
      store: IntakeFile(folder.appending(path: "runs.intake"), owner: owner),
      prompts: notifications,
      known: RecentRuns { try await server.recentRuns() } sleep: { try await Task.sleep(for: $0) },
      clock: clock, telemetry: telemetry
    ) { await looks.add() }
    let store = PhoneRunStore(
      intake: intake, outbox: server, server: server, clock: clock,
      file: folder.appending(path: "runs"), owner: owner
    )
    edges = RunEdges(health: access, notifications: notifications, store: store)
    watch = RunWatch(access: access, alerts: HealthKitWorkoutAlerts(), intake: intake)
    ownership = store
  }
}
