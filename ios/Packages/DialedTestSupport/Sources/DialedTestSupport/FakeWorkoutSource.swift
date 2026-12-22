public import DialedDomain
public import DialedPlatform
public import Foundation

/// What a pretend Apple Health holds. The raw value is what `-FakeHealth`
/// takes.
public enum HealthFixture: String, CaseIterable, Sendable {
  case empty
  /// Everything Health can give.
  case outdoorRun = "outdoor-run"
  case treadmill
  /// As an app that writes neither a route nor the indoor flag leaves it.
  case bareRun = "bare-run"
  case noDistance = "no-distance"
  case multisport
  /// Ended the day before.
  case yesterday
}

/// A `WorkoutSource` that hands one fixture over, once.
public struct FakeWorkoutSource: WorkoutSource {
  private static let ready = WorkoutAnchor.after(Data("ready".utf8))
  /// The same each time it is read, as a real workout's is.
  private static let id = UUID(uuid: (0, 0, 0, 0, 0, 0, 64, 0, 128, 0, 0, 0, 0, 0, 0, 1))
  private static let done = WorkoutAnchor.after(Data("done".utf8))

  private let fixture: HealthFixture
  private let clock: any Clock

  /// The fixture's run ended ten minutes before `clock`'s time.
  public init(_ fixture: HealthFixture, clock: any Clock) {
    self.fixture = fixture
    self.clock = clock
  }

  public func workouts(after anchor: WorkoutAnchor) async -> WorkoutBatch {
    switch anchor {
    case .startingNow: WorkoutBatch(records: [], next: Self.ready)
    case Self.ready: WorkoutBatch(records: records, next: Self.done)
    case .after: WorkoutBatch(records: [], next: Self.done)
    }
  }

  public func workout(_ id: UUID) async -> WorkoutRecord? {
    records.first { $0.id == id }
  }

  private var records: [WorkoutRecord] {
    let chicago = StartPoint(latitude: 41.88, longitude: -87.63)
    return switch fixture {
    case .empty: []
    case .outdoorRun: [run(setting: .outdoors, effort: 6, startPoint: chicago)]
    case .treadmill: [run(setting: .indoors, effort: 4)]
    case .bareRun: [run()]
    case .noDistance: [run(distance: nil, setting: .indoors)]
    case .multisport: [run(kind: .multisport, setting: .outdoors, startPoint: chicago)]
    case .yesterday: [run(endedAgo: 24 * 60 * 60, setting: .outdoors, startPoint: chicago)]
    }
  }

  private func run(
    kind: WorkoutRecord.Kind = .running, endedAgo: TimeInterval = 10 * 60,
    distance: Distance? = Distance(metres: 8046.7), setting: WorkoutSetting = .unknown,
    effort: Double? = nil, startPoint: StartPoint? = nil
  ) -> WorkoutRecord {
    let end = clock.now().addingTimeInterval(-endedAgo)
    return WorkoutRecord(
      id: Self.id, kind: kind, start: end.addingTimeInterval(-45 * 60), end: end,
      distance: distance, setting: setting, effort: effort, startPoint: startPoint
    )
  }
}
