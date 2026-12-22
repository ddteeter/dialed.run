/// How the kit felt, coldest first. The raw value is the one stored.
public enum Verdict: Int, CaseIterable, Sendable {
  case wayCold = -2
  case bitCold
  case dialed
  case bitWarm
  case wayWarm

  public var token: String {
    switch self {
    case .wayCold: "way_cold"
    case .bitCold: "bit_cold"
    case .dialed: "dialed"
    case .bitWarm: "bit_warm"
    case .wayWarm: "way_warm"
    }
  }

  public var label: String {
    switch self {
    case .wayCold: "Way cold"
    case .bitCold: "A bit cold"
    case .dialed: "Dialed"
    case .bitWarm: "A bit warm"
    case .wayWarm: "Way warm"
    }
  }

  /// Three hues for five words: the word carries the degree.
  public var hue: VerdictHue {
    switch side {
    case .cold: VerdictHue(fill: "action", onFill: "accent-ink", text: "cold-text")
    case .dialed: VerdictHue(fill: "teal", onFill: "accent-ink", text: "dialed-text")
    case .warm: VerdictHue(fill: "quiet", onFill: "ground", text: "quiet")
    }
  }

  public var side: VerdictSide {
    switch self {
    case .wayCold, .bitCold: .cold
    case .dialed: .dialed
    case .bitWarm, .wayWarm: .warm
    }
  }
}

/// Which way a verdict leans, in the order the scale runs.
public enum VerdictSide: CaseIterable, Sendable {
  case cold
  case dialed
  case warm
}

/// The colour roles a verdict is drawn in, by their names in the design
/// contract: this package does not depend on the design system's.
public struct VerdictHue: Equatable, Sendable {
  public let fill: String
  /// Text and glyphs on `fill`.
  public let onFill: String
  /// The verdict's word on the page's own ground.
  public let text: String
}
