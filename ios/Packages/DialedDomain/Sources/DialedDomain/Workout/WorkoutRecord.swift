public import Foundation

/// A workout as an adapter read it, in plain values. It is only what the
/// app may know of one: there is no heart rate, energy or writing app here
/// to be sent by mistake.
public struct WorkoutRecord: Equatable, Sendable {
  /// What the workout was. One made of several sports is `multisport`,
  /// whatever its parts are.
  public enum Kind: Sendable {
    case running
    case multisport
    case other
  }

  public let id: UUID
  public let kind: Kind
  public let start: Date
  public let end: Date
  public let distance: Distance?
  public let setting: WorkoutSetting
  /// How hard it felt, 1 to 10, when the runner or the watch said.
  public let effort: Double?
  public let startPoint: StartPoint?

  public init(
    id: UUID, kind: Kind, start: Date, end: Date, distance: Distance?,
    setting: WorkoutSetting, effort: Double?, startPoint: StartPoint?
  ) {
    self.id = id
    self.kind = kind
    self.start = start
    self.end = end
    self.distance = distance
    self.setting = setting
    self.effort = effort
    self.startPoint = startPoint
  }
}

/// Where a workout happened. Many apps do not say, and a missing route is
/// no sign of a treadmill, so `unknown` is never read as indoors.
public enum WorkoutSetting: Sendable {
  case indoors
  case outdoors
  case unknown
}

/// Where a run started, to two decimals (about a kilometre). It rounds as it
/// is made, so nothing past the adapter can hold the exact place.
public struct StartPoint: Equatable, Sendable {
  public let latitude: Double
  public let longitude: Double

  /// Nothing for a point that is not on the globe, which is how a location
  /// framework may mark one it could not read.
  public init?(latitude: Double, longitude: Double) {
    guard (-90 ... 90).contains(latitude), (-180 ... 180).contains(longitude) else {
      return nil
    }
    self.latitude = Double(Rounding.whole(latitude * 100)) / 100
    self.longitude = Double(Rounding.whole(longitude * 100)) / 100
  }
}
