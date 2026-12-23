/// A temperature, held in Celsius and read in the runner's unit.
public struct Temperature: Equatable, Sendable {
  public let celsius: Double

  public init(celsius: Double) {
    self.celsius = celsius
  }

  /// A number a runner set in their own unit. Kept to a tenth of a degree
  /// Celsius, so every whole degree Fahrenheit comes back as itself.
  public init(_ value: Double, in unit: TempUnit) {
    let exact =
      switch unit {
      case .fahrenheit: (value - 32) * 5 / 9
      case .celsius: value
      }
    celsius = Double(Rounding.whole(exact * 10)) / 10
  }

  /// Whole degrees, as the runner sees them.
  public func whole(in unit: TempUnit) -> Int {
    switch unit {
    case .fahrenheit: Rounding.whole(celsius * 9 / 5 + 32)
    case .celsius: Rounding.whole(celsius)
    }
  }

  /// "41°", said as it is drawn.
  public func label(in unit: TempUnit) -> String {
    "\(Wording.drawn(whole(in: unit)))°"
  }
}

/// One of the 5 °C bands runs are compared in.
public struct Band: Equatable, Sendable {
  private static let width = 5

  public let floorC: Int

  /// The band a temperature falls in. A band a runner picked is stored as
  /// its middle, so this reads that back as the band too.
  public init(containing temperature: Temperature) {
    let width = Double(Self.width)
    floorC = Int((temperature.celsius / width).rounded(.down)) * Self.width
  }

  /// What a band the runner picked is stored as.
  public var middle: Temperature {
    Temperature(celsius: Double(floorC) + Double(Self.width) / 2)
  }

  /// "38–46°" drawn, "38 to 46 degrees" said.
  public func forms(in unit: TempUnit) -> Forms {
    let low = Temperature(celsius: Double(floorC)).whole(in: unit)
    let high = Temperature(celsius: Double(floorC + Self.width)).whole(in: unit)
    return Forms(
      shown: "\(Wording.drawn(low))–\(Wording.drawn(high))°",
      said: "\(Wording.signed(low)) to \(Wording.degrees(high))"
    )
  }
}

/// How much warmer or colder a runner runs, as a number of degrees. A
/// difference, so Fahrenheit adds no 32.
public struct ThermalOffset: Equatable, Sendable {
  private static let celsiusPerLevel = 2.2

  /// −2 to 2, as the runner's profile stores it.
  public let level: Int

  public init(level: Int) {
    self.level = level
  }

  /// "+8°", "0°" or "−8°" drawn; "plus 8 degrees", "no offset" or "minus 8
  /// degrees" said.
  public func forms(in unit: TempUnit) -> Forms {
    let value = whole(in: unit)
    let shown = "\(Wording.drawn(value))°"
    let said = Wording.degrees(value)
    return switch value.signum() {
    case 0: Forms(shown: shown, said: "no offset")
    case 1: Forms(shown: "+\(shown)", said: "plus \(said)")
    default: Forms(shown: shown, said: said)
    }
  }

  private func whole(in unit: TempUnit) -> Int {
    let celsius = Double(level) * Self.celsiusPerLevel
    return switch unit {
    case .fahrenheit: Rounding.whole(celsius * 1.8)
    case .celsius: Rounding.whole(celsius)
    }
  }
}
