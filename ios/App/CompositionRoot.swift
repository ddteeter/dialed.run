import DialedAdapters
import DialedAPI
import DialedClosetStore
import DialedCrashReporting
import DialedDebugHooks
import DialedDesignCore
import DialedDomain
import DialedMedia
import DialedPlatform
import DialedRunStore
import Foundation
import Log

/// Builds the real dependencies once. The models screens bind to are made in
/// `Composition/`, in one file per feature. It calls
/// `DialedDebugHooks.configure(_:)` once, unconditionally: in Release that
/// reads nothing (docs/ios/workplan/05-testing.md, section 4).
struct CompositionRoot {
  let debug: DebugSettings
  /// Where crashes and errors go. Nowhere, in a build with no address.
  let telemetry: any Telemetry
  let clock = SystemClock()
  /// The website, whose pages the app opens.
  let website: URL
  /// The API, which is on a host of its own (D-252).
  let api: URL
  /// Shut until what the last runner left in the browser sheet is gone.
  let websiteDoor: WebsiteDoor
  let sessions: SessionStore
  let services: any AppServices
  let closet: any ClosetStore
  let photos: PhotoLoader
  /// The narrower audiences still to reach the server.
  let owed: OwedAudiences
  /// What is one runner's and is nowhere else, told who is signed in.
  let runs: any RunOwnership

  /// This build's own. Nothing where it is not one the server could name.
  let version = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String)
    .flatMap(AppVersion.init)
  let camera: any Camera
  /// Apple Health and the runs to log. None where a scenario plays the server
  /// and no runs: it must not read the simulator's own Health.
  let runEdges: RunEdges?
  /// Where a tapped notification waits for a screen.
  let inbox: RouteInbox
  /// The looks at Apple Health that have ended.
  let looks: LookCount
  private let watch: RunWatch?
  /// Where the last answer about what is unfinished is kept.
  let gateMemory: URL

  init(
    environment: [String: String], websiteData: any WebsiteData = SystemWebsiteData(),
    info: [String: Any] = Bundle.main.infoDictionary ?? [:]
  ) {
    // First, so a crash in what follows is reported.
    if let dsn = CrashRules.dsn(in: info) {
      telemetry = SentryTelemetry(dsn: dsn)
    } else {
      telemetry = NoTelemetry()
    }
    debug = DialedDebugHooks.configure(environment)
    // A lane's own Worker is both.
    website = debug.apiBaseURL ?? Self.production
    api = debug.apiBaseURL ?? DialedClient.contractServer ?? website
    sessions = SessionStore(keychain: debug.keychain() ?? InstalledKeychain(
      SystemKeychain(), mark: .applicationSupportDirectory.appending(path: "installed")
    ))
    let client = DialedClient(server: api, sessions: sessions)
    let stub = debug.services(sessions)
    services = stub ?? LiveServices(client: client)
    camera = debug.camera() ?? SystemCamera()
    let folder = debug.folder()
    let kept = folder ?? URL.applicationSupportDirectory.appending(path: "Runner")
    closet = PhoneClosetStore(source: services, file: kept.appending(path: "closet"), clock: clock)
    owed = OwedAudiences(file: kept.appending(path: "audiences"), service: services, clock: clock) {
      try await Task.sleep(for: $0)
    }
    inbox = RouteInbox()
    looks = LookCount()
    let live = stub == nil
      ? LiveRuns(
        server: client, notifications: SystemNotifications(inbox: inbox), folder: kept, clock: clock,
        telemetry: telemetry, looks: looks
      ) : nil
    runEdges = debug.runs() ?? live?.edges
    watch = live?.watch
    runs = RunOwners([owed, live?.ownership].compactMap(\.self)) { [sessions, watch] in
      // Runs finished before the phone knew whose they are were left unread.
      Task { await Self.look(watch, sessions) }
    }
    gateMemory = kept.appending(path: "gate")
    let browser = debug.websiteData() ?? websiteData
    websiteDoor = WebsiteDoor(
      note: kept.appending(path: "website"),
      sleep: debug.websitePatience() ?? { try await Task.sleep(for: $0) },
      clear: { await browser.clear() }
    )
    photos = PhotoLoader(
      source: services, folder: (folder ?? .cachesDirectory).appending(path: "Photos"),
      clock: clock
    )
  }

  /// Reads what is new in Apple Health, and keeps watch from then on. Call it
  /// at launch, when the phone is unlocked, when the app comes to the front, and
  /// right after Health's question. It does nothing while nobody is signed in.
  func lookForRuns() async {
    await Self.look(watch, sessions)
  }

  private static func look(_ watch: RunWatch?, _ sessions: SessionStore) async {
    guard let watch, await (try? sessions.token()) != nil else { return }
    _ = await watch.look()
  }

  /// `dialed.run` itself is the marketing site (D-99).
  private static let production = URL(string: "https://app.dialed.run") ?? URL(filePath: "/")
}
