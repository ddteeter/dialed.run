import DialedDomain
import DialedPlatform
import Foundation

struct Failed: Error {}

/// 2025-12-21 14:00:00 UTC.
let noonish = Date(timeIntervalSince1970: 1_766_325_600)

/// Everything `RunIntake` leans on, in one place, so that a test can see the
/// order it was asked in.
actor FakePhone {
  enum Event: Equatable {
    case read(WorkoutAnchor)
    case saved
    case forgot
    case posted(LocalNotification)
    case withdrew(LocalNotification)
    case withdrewAll
  }

  var permission = HealthSetup.asked
  var isLocked = false
  var canSave = true
  var batches: [WorkoutBatch] = []
  var records: [WorkoutRecord] = []
  var recentRuns: [RunInterval] = []
  private(set) var kept = HealthIntake()
  private(set) var events: [Event] = []

  func set(_ change: @Sendable (isolated FakePhone) -> Void) {
    change(self)
  }
}

extension FakePhone: HealthAccess, WorkoutSource, RunIntakeStore, NotificationScheduler, KnownRuns {
  func setup() async throws -> HealthSetup {
    permission
  }

  func ask() async throws {
    permission = .asked
  }

  /// Lets every other call in first, as a real query does.
  func workouts(after anchor: WorkoutAnchor) async throws -> WorkoutBatch {
    events.append(.read(anchor))
    await Task.yield()
    guard !isLocked else { throw Failed() }
    return batches.isEmpty ? WorkoutBatch(records: [], next: anchor) : batches.removeFirst()
  }

  func workout(_ id: UUID) async throws -> WorkoutRecord? {
    guard !isLocked else { throw Failed() }
    return records.first { $0.id == id }
  }

  func load() async throws -> HealthIntake {
    kept
  }

  func save(_ intake: HealthIntake) async throws {
    guard canSave else { throw Failed() }
    events.append(.saved)
    kept = intake
  }

  func forget() async throws {
    guard canSave else { throw Failed() }
    events.append(.forgot)
    kept = HealthIntake()
  }

  func post(_ notification: LocalNotification) async {
    events.append(.posted(notification))
  }

  func withdraw(_ notification: LocalNotification) async {
    events.append(.withdrew(notification))
  }

  func withdrawAll() async {
    events.append(.withdrewAll)
  }

  func recent() async -> [RunInterval] {
    recentRuns
  }
}

/// An hour's run that ended that long before `noonish`.
func run(
  endedAgo: TimeInterval = 0, id: UUID = UUID(), effort: Double? = nil
) -> WorkoutRecord {
  let end = noonish - endedAgo
  return WorkoutRecord(
    id: id, kind: .running, start: end - 3600, end: end,
    distance: nil, setting: .unknown, effort: effort, startPoint: nil
  )
}

func place(_ number: UInt8) -> WorkoutAnchor {
  .after(Data([number]))
}
