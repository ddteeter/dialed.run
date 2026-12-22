/// The temperatures a piece works at. It has one end at least.
public struct WorksAt: Codable, Equatable, Sendable {
  private let lowC: Double?
  private let highC: Double?

  /// Nothing where neither end is known.
  public init?(lowC: Double?, highC: Double?) {
    if lowC == nil, highC == nil {
      return nil
    }
    self.lowC = lowC
    self.highC = highC
  }

  /// "38–46°", "40°+" or "under 58°" drawn; "38 to 46 degrees", "40 degrees
  /// and up" or "under 58 degrees" said.
  public func forms(in unit: TempUnit) -> Forms {
    let low = lowC.map { Temperature(celsius: $0).whole(in: unit) }
    let high = Temperature(celsius: highC ?? 0).whole(in: unit)
    guard let low else {
      return Forms(shown: "under \(Wording.drawn(high))°", said: "under \(Wording.degrees(high))")
    }
    if highC == nil {
      return Forms(shown: "\(Wording.drawn(low))°+", said: "\(Wording.degrees(low)) and up")
    }
    return Forms(
      shown: "\(Wording.drawn(low))–\(Wording.drawn(high))°",
      said: "\(Wording.signed(low)) to \(Wording.degrees(high))"
    )
  }
}
