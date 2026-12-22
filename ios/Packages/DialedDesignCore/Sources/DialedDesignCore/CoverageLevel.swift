/// How much is known about how a band feels.
public enum CoverageLevel: CaseIterable, Sendable {
  case covered
  case partial
  case unknown
}

/// The system's one hatch: stripes at 45 degrees, 2 points on and 3 off.
public enum Stripes {
  public static let width: Double = 2
  static let period: Double = 5

  /// How far along the top edge, and down the left one, each stripe's middle
  /// line crosses, until the block is covered.
  public static func reaches(across width: Double, down height: Double) -> [Double] {
    let diagonal = 2.0.squareRoot()
    return Array(stride(
      from: Self.width / 2 * diagonal, to: width + height + Self.width, by: period * diagonal
    ))
  }
}
