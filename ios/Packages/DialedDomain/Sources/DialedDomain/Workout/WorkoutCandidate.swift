public import Foundation

/// A finished run worth asking the runner about.
public struct WorkoutCandidate: Equatable, Sendable {
  /// How long after a run ends the app may still ask about it (S-16).
  static let askingWindow: TimeInterval = 12 * 60 * 60

  public let id: UUID
  public let interval: RunInterval
  /// Nothing when Health had none. The runner types it, and the rest is
  /// filled in.
  public let distance: Distance?
  public let setting: WorkoutSetting
  /// How hard it felt, a whole number from 1 to 10.
  public let effort: Int?
  public let startPoint: StartPoint?

  /// `known` is the runner's recent runs, whatever recorded them.
  public init(
    _ record: WorkoutRecord, now: Date, known: [RunInterval]
  ) throws(WorkoutRefusal) {
    switch record.kind {
    case .running: break
    case .multisport: throw .multisport
    case .other: throw .notRunning
    }
    guard Self.isRecent(endedAt: record.end, now: now) else { throw .tooOld }

    // Not HealthKit's own duration, which leaves pauses out: the server
    // reads the start plus this as the run's end.
    let elapsed = Rounding.whole(record.end.timeIntervalSince(record.start))
    guard elapsed > 0 else { throw .noLength }
    let interval = RunInterval(start: record.start, duration: RunDuration(seconds: elapsed))
    guard !known.contains(where: interval.isSameRun) else { throw .alreadyKnown }

    id = record.id
    self.interval = interval
    distance = record.distance.flatMap { $0.metres > 0 ? $0 : nil }
    setting = record.setting
    effort = record.effort.flatMap(Self.wholeEffort)
    startPoint = record.startPoint
  }

  /// Whether a run that ended then may still be asked about. Asked again
  /// when a prompt had to wait for the phone to be unlocked.
  public static func isRecent(endedAt end: Date, now: Date) -> Bool {
    now.timeIntervalSince(end) <= askingWindow
  }

  /// Nothing for a score that rounds off the scale: 0 is how "not rated"
  /// can look.
  private static func wholeEffort(_ score: Double) -> Int? {
    (0.5 ..< 10.5).contains(score) ? Rounding.whole(score) : nil
  }
}

/// Why a workout is not asked about.
public enum WorkoutRefusal: Error, CaseIterable {
  case notRunning
  case multisport
  case tooOld
  case noLength
  case alreadyKnown
}
