import DialedDomain
import Foundation

/// 2025-12-21 14:00:00 UTC.
let noonish = Date(timeIntervalSince1970: 1_766_325_600)

extension WorkoutRecord {
  /// An hour's run that ended at `noonish`, with everything known.
  static func run(
    kind: Kind = .running, start: Date = noonish - 3600, end: Date = noonish,
    distance: Distance? = Distance(metres: 10000), setting: WorkoutSetting = .outdoors,
    effort: Double? = 6, startPoint: StartPoint? = StartPoint(latitude: 41.88, longitude: -87.63)
  ) -> WorkoutRecord {
    WorkoutRecord(
      id: UUID(uuid: (0, 0, 0, 0, 0, 0, 64, 0, 128, 0, 0, 0, 0, 0, 0, 7)),
      kind: kind, start: start, end: end, distance: distance,
      setting: setting, effort: effort, startPoint: startPoint
    )
  }
}
