import Foundation

/// The body of a run sent from Apple Health: exactly the fields of the
/// Health data rule (D-256, `03-platform.md`). A field more or fewer is the
/// owner's decision, and a test holds the list.
///
/// The run's own id is not here: it travels as the `Idempotency-Key`.
public struct HealthRunPayload: Equatable, Sendable {
  private let candidate: WorkoutCandidate
  private let distance: Distance

  /// `distance` is the candidate's, or what the runner typed when it had
  /// none.
  public init(_ candidate: WorkoutCandidate, distance: Distance) {
    self.candidate = candidate
    self.distance = distance
  }
}

extension HealthRunPayload: Encodable {
  private enum CodingKeys: CodingKey {
    case startedAt, durationS, distanceM, indoor, rpe, lat, lng, externalId
  }

  /// What is not known is left out, never `null`. The start is written here
  /// as text, so no encoder's date setting can change it.
  public func encode(to encoder: any Encoder) throws {
    var body = encoder.container(keyedBy: CodingKeys.self)
    try body.encode(candidate.interval.start.ISO8601Format(), forKey: .startedAt)
    try body.encode(candidate.interval.duration.seconds, forKey: .durationS)
    try body.encode(distance.metres, forKey: .distanceM)
    try body.encode(candidate.id.uuidString, forKey: .externalId)
    switch candidate.setting {
    case .indoors: try body.encode(true, forKey: .indoor)
    case .outdoors: try body.encode(false, forKey: .indoor)
    case .unknown: break
    }
    try body.encodeIfPresent(candidate.effort, forKey: .rpe)
    try body.encodeIfPresent(candidate.startPoint?.latitude, forKey: .lat)
    try body.encodeIfPresent(candidate.startPoint?.longitude, forKey: .lng)
  }
}
