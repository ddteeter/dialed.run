/// The unit a runner reads temperatures in. The raw value is the API's.
public enum TempUnit: String, CaseIterable, Codable, Sendable {
  case fahrenheit = "f"
  case celsius = "c"
}

/// The unit a runner reads distances, paces and wind in. The raw value is
/// the API's, and the mark a screen draws.
public enum DistanceUnit: String, CaseIterable, Codable, Sendable {
  case miles = "mi"
  case kilometres = "km"

  var metres: Double {
    switch self {
    case .miles: 1609.34
    case .kilometres: 1000
    }
  }

  /// One of the unit, in words.
  var word: String {
    switch self {
    case .miles: "mile"
    case .kilometres: "kilometre"
    }
  }

  var speedMark: String {
    switch self {
    case .miles: "mph"
    case .kilometres: "km/h"
    }
  }

  /// A pace's unit alone: "/mi" shown, "per mile" said.
  public var per: Forms {
    Forms(shown: "/\(rawValue)", said: "per \(word)")
  }
}

/// The units a runner picked.
public struct Units: Codable, Equatable, Sendable {
  public let temperature: TempUnit
  public let distance: DistanceUnit

  public init(temperature: TempUnit, distance: DistanceUnit) {
    self.temperature = temperature
    self.distance = distance
  }
}
