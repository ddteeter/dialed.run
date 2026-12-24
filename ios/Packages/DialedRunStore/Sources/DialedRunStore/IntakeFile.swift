public import DialedDomain
public import DialedPlatform
public import Foundation

/// Keeps what the app remembers of Apple Health in a file.
public struct IntakeFile: RunIntakeStore {
  private let file: KeptFile<IntakeRecord>
  private let owner: RunOwnerFile

  public init(_ url: URL, owner: RunOwnerFile) {
    file = KeptFile(url: url)
    self.owner = owner
  }

  /// Throws `RunsHidden` while nobody is known to be signed in, so a run
  /// finished then is not taken for the last runner's, or shown to the next.
  /// The next look finds it.
  public func load() async throws -> HealthIntake {
    try owner.check()
    return try file.read().map { HealthIntake($0.intake) } ?? HealthIntake()
  }

  public func save(_ intake: HealthIntake) async throws {
    try file.write(IntakeRecord(intake.kept))
  }

  public func forget() async throws {
    try file.remove()
  }
}

/// The file's format. Dates are written as numbers, whole, so that a run
/// comes back equal to the one kept.
private struct IntakeRecord: Codable {
  struct Run: Codable {
    let runID: String
    let workout: UUID
    let start: Date
    let end: Date
    let metres: Double?
    let setting: Setting
    let effort: Double?
    let place: Place?
    let hasKit: Bool
    let isPastLimit: Bool
  }

  enum Setting: String, Codable {
    case indoors
    case outdoors
    case unknown
  }

  struct Place: Codable {
    let latitude: Double
    let longitude: Double
  }

  struct Interval: Codable {
    let start: Date
    let seconds: Int
  }

  /// Nothing before the first look.
  let anchor: Data?
  let hasReadARun: Bool
  let waiting: [Run]
  let justLogged: [Interval]
}

private extension IntakeRecord {
  init(_ kept: KeptIntake) {
    anchor = switch kept.anchor {
    case .startingNow: nil
    case let .after(place): place
    }
    hasReadARun = kept.hasReadARun
    waiting = kept.waiting.map(Run.init)
    justLogged = kept.justLogged.map { Interval(start: $0.start, seconds: $0.duration.seconds) }
  }

  var intake: KeptIntake {
    KeptIntake(
      anchor: anchor.map(WorkoutAnchor.after) ?? .startingNow, hasReadARun: hasReadARun,
      waiting: waiting.compactMap(\.run),
      justLogged: justLogged.map {
        RunInterval(start: $0.start, duration: RunDuration(seconds: $0.seconds))
      }
    )
  }
}

private extension IntakeRecord.Run {
  init(_ run: KeptIntake.Run) {
    let record = run.record
    runID = run.runID.text
    workout = record.id
    start = record.start
    end = record.end
    metres = record.distance?.metres
    setting = IntakeRecord.Setting(record.setting)
    effort = record.effort
    place = record.startPoint.map {
      IntakeRecord.Place(latitude: $0.latitude, longitude: $0.longitude)
    }
    hasKit = run.hasKit
    isPastLimit = run.isPastLimit
  }

  /// Nothing without an id to send it under.
  var run: KeptIntake.Run? {
    RunID(runID).map { runID in
      KeptIntake.Run(
        runID: runID,
        record: WorkoutRecord(
          id: workout, kind: .running, start: start, end: end,
          distance: metres.map(Distance.init), setting: setting.workout, effort: effort,
          startPoint: place.flatMap {
            StartPoint(latitude: $0.latitude, longitude: $0.longitude)
          }
        ),
        hasKit: hasKit, isPastLimit: isPastLimit
      )
    }
  }
}

private extension IntakeRecord.Setting {
  init(_ setting: WorkoutSetting) {
    self = switch setting {
    case .indoors: .indoors
    case .outdoors: .outdoors
    case .unknown: .unknown
    }
  }

  var workout: WorkoutSetting {
    switch self {
    case .indoors: .indoors
    case .outdoors: .outdoors
    case .unknown: .unknown
    }
  }
}
