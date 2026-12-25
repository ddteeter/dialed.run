/// A colour by what it is for, with its value on each theme.
public struct Role: Equatable, Sendable {
  /// The contract's name for it.
  public let name: String
  public let light: HexColor
  public let dark: HexColor

  /// The role with the contract's name, for a package that knows only names.
  public static func named(_ name: String) -> Role? {
    all.first { $0.name == name }
  }
}

/// An opaque sRGB colour.
public struct HexColor: Equatable, Sendable {
  /// `0xRRGGBB`.
  public let rgb: UInt32

  init(_ rgb: UInt32) {
    self.rgb = rgb
  }

  public var red: Double {
    part(at: 16)
  }

  public var green: Double {
    part(at: 8)
  }

  public var blue: Double {
    part(at: 0)
  }

  /// One part, from 0 to 1.
  private func part(at shift: UInt32) -> Double {
    Double(rgb >> shift & 0xFF) / 255
  }
}

/// The shadow under a surface that is lifted off the page.
public struct Shadow: Equatable, Sendable {
  public let offsetX: Double
  public let offsetY: Double
  public let blur: Double
  public let color: HexColor
  public let opacity: Double
}
