/// A distance, held in metres and read in the runner's unit.
public struct Distance: Equatable, Sendable {
  public let metres: Double

  public init(metres: Double) {
    self.metres = metres
  }

  /// "6.2mi", for a line of measures set tight.
  public func label(in unit: DistanceUnit) -> String {
    "\(number(in: unit))\(unit.rawValue)"
  }

  /// "6.2 mi" drawn, "6.2 miles" said. A tenth stays plural: "1.0 miles".
  public func forms(in unit: DistanceUnit) -> Forms {
    let number = number(in: unit)
    return Forms(
      shown: "\(number) \(unit.rawValue)",
      said: "\(number) \(unit.word)s"
    )
  }

  /// "412 mi" drawn, "412 miles" said, for a total. A single one is "1 mile".
  public func wholeForms(in unit: DistanceUnit) -> Forms {
    let whole = Rounding.whole(metres / unit.metres)
    return Forms(shown: "\(whole) \(unit.rawValue)", said: Wording.counted(whole, unit.word))
  }

  private func number(in unit: DistanceUnit) -> String {
    Rounding.tenth(metres / unit.metres)
  }
}

/// The time a run took for each of the runner's units.
public struct Pace: Equatable, Sendable {
  private let duration: RunDuration
  private let distance: Distance

  /// Nothing without a distance: a run logged by time alone has no pace.
  public init?(_ duration: RunDuration, over distance: Distance) {
    guard distance.metres > 0 else { return nil }
    self.duration = duration
    self.distance = distance
  }

  /// "8:40 /mi" drawn, "8 minutes 40 seconds per mile" said.
  public func forms(in unit: DistanceUnit) -> Forms {
    let exact = Double(duration.seconds) * unit.metres / distance.metres
    let each = RunDuration(seconds: Rounding.whole(exact))
    return Forms(
      shown: "\(each.clock) \(unit.per.shown)",
      said: "\(each.spoken) \(unit.per.said)"
    )
  }
}

/// A wind speed, held in kilometres an hour.
public struct Wind: Equatable, Sendable {
  public let kph: Double

  public init(kph: Double) {
    self.kph = kph
  }

  /// "6mph" or "9km/h".
  public func label(in unit: DistanceUnit) -> String {
    let metresPerHour = kph * DistanceUnit.kilometres.metres
    return "\(Rounding.whole(metresPerHour / unit.metres))\(unit.speedMark)"
  }
}
