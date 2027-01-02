import DialedDomain
import DialedPlatform
import DialedRunStore
import Foundation

struct Failed: Error {}

/// 2025-12-21 14:00:00 UTC.
let noonish = Date(timeIntervalSince1970: 1_766_325_600)

/// Apple Health and the lock screen, as far as `RunIntake` needs them.
actor Phone {
  var records: [WorkoutRecord] = []
  private(set) var shown: [LocalNotification] = []
  /// What iOS says of the app, whoever is signed in.
  private(set) var permission = HealthSetup.asked
  private(set) var timesAsked = 0
  private(set) var timesRead = 0
  private var canAsk = true

  func isNow(_ permission: HealthSetup, canAsk: Bool = true) {
    self.permission = permission
    self.canAsk = canAsk
  }

  func finish(_ runs: WorkoutRecord...) {
    records += runs
  }

  /// What Health says of a run it already gave.
  func correct(_ run: WorkoutRecord) {
    records = records.map { $0.id == run.id ? run : $0 }
  }
}

extension Phone: HealthAccess, WorkoutSource, NotificationScheduler, KnownRuns {
  func setup() async throws -> HealthSetup {
    permission
  }

  func ask() async throws {
    timesAsked += 1
    guard canAsk else { throw Failed() }
    permission = .asked
  }

  /// As the real one, it gives no run that was there before the first look,
  /// and each of the others once.
  func workouts(after anchor: WorkoutAnchor) async throws -> WorkoutBatch {
    timesRead += 1
    let new = switch anchor {
    case .startingNow: [WorkoutRecord]()
    case let .after(place): Array(records.dropFirst(Int(place.first ?? 0)))
    }
    return WorkoutBatch(records: new, next: .after(Data([UInt8(records.count)])))
  }

  func workout(_ id: UUID) async throws -> WorkoutRecord? {
    timesRead += 1
    return records.first { $0.id == id }
  }

  func post(_ notification: LocalNotification) async {
    shown.append(notification)
  }

  func withdraw(_ notification: LocalNotification) async {
    shown.removeAll { $0 == notification }
  }

  func withdrawAll() async {
    shown = []
  }

  func recent() async -> [RunInterval] {
    []
  }
}

/// The server: it takes runs, and says what it has.
actor Server: Outbox, RunSource {
  private(set) var sent: [(run: HealthRunPayload, id: RunID)] = []
  private(set) var asked = 0
  /// What each run answers.
  private var runs: [RunID: ServerRun] = [:]
  /// The id a run is found under, when it was already there.
  private var found: RunID?
  private var refusal: (any Error)?
  private var isDown = false
  private var during: (@Sendable () async -> Void)?

  func has(_ run: ServerRun?, as id: RunID) {
    runs[id] = run
  }

  func alreadyHas(_ run: ServerRun, as id: RunID) {
    found = id
    runs[id] = run
  }

  func refuse(with error: (any Error)?) {
    refusal = error
  }

  func goDown() {
    isDown = true
  }

  /// Runs while an answer is on its way.
  func during(_ work: @escaping @Sendable () async -> Void) {
    during = work
  }

  func createRun(_ run: HealthRunPayload, id: RunID) async throws -> RunID {
    await during?()
    if let refusal {
      throw refusal
    }
    sent.append((run, id))
    return found ?? id
  }

  func run(_ id: RunID) async throws -> ServerRun? {
    asked += 1
    await during?()
    guard !isDown else { throw Failed() }
    return runs[id]
  }
}

struct StoppedClock: DialedPlatform.Clock {
  let instant: Date

  func now() -> Date {
    instant
  }
}

/// An hour's run that ended that long before `noonish`.
func run(
  endedAgo: TimeInterval = 0, id: UUID = UUID(), metres: Double? = 10000,
  setting: WorkoutSetting = .unknown
) -> WorkoutRecord {
  let end = noonish - endedAgo
  return WorkoutRecord(
    id: id, kind: .running, start: end - 3600, end: end,
    distance: metres.map(Distance.init), setting: setting, effort: nil, startPoint: nil
  )
}

/// The app as it is after a launch at that time: only the files are the same
/// from one to the next.
struct Launch {
  let intake: RunIntake
  let store: PhoneRunStore
  let health: RunnerHealth

  init(_ folder: URL, _ phone: Phone, _ server: Server, at now: Date = noonish) {
    let clock = StoppedClock(instant: now)
    let owner = RunOwnerFile(folder.appending(path: "owner"))
    health = RunnerHealth(phone, owner: owner, file: folder.appending(path: "health"))
    intake = RunIntake(
      source: phone, access: health,
      store: IntakeFile(folder.appending(path: "intake"), owner: owner),
      prompts: phone, known: phone, clock: clock, telemetry: NoTelemetry()
    ) {}
    store = PhoneRunStore(
      intake: intake, outbox: server, server: server, clock: clock,
      file: folder.appending(path: "runs"), owner: owner
    )
  }
}

/// Signs "dana" in over the files in that folder, who says yes to Health.
func signIn(_ folder: URL) async throws {
  let app = Launch(folder, Phone(), Server())
  try await app.store.signedIn(as: "dana")
  try await app.health.ask()
}
